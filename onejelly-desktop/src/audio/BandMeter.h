#pragma once

#include <CoreAudio/CoreAudio.h>
#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <cstdint>

using Levels = std::array<float, 4>;
static_assert(sizeof(Levels) == 16, "The Electron pipe expects four Float32 values");

// Same two Butterworth crossovers and per-channel powers as BandMeter.cs.
// The audio callback owns the filters and never waits on the pipe or a lock.
class BandMeter {
    struct Crossover {
        static constexpr double damping = 1.4142135623730951;
        double g, gain, s1 = 0, s2 = 0;

        Crossover(double rate, double frequency)
            : g(std::tan(3.141592653589793 * frequency / rate)),
              gain(1 / (1 + g * (damping + g))) {}

        double split(double x, double& high) {
            high = (x - (damping + g) * s1 - s2) * gain;
            const double band = g * high + s1;
            const double low = g * band + s2;
            s1 = 2 * band - s1;
            s2 = 2 * low - s2;
            return low;
        }
    };
    struct Power {
        double sums[4] = {};
        uint64_t count = 0;
    };
    Crossover bass[2], treble[2];
    Power pending, published;
    std::atomic_flag exchanging = ATOMIC_FLAG_INIT;

public:
    explicit BandMeter(double rate)
        : bass{{rate, 180}, {rate, 180}}, treble{{rate, 2600}, {rate, 2600}} {}

    // Core Audio can deliver stereo as one interleaved buffer or two planes.
    // A Bluetooth output can also become mono when switching profiles.
    void add(const AudioBuffer* buffers, unsigned count) {
        unsigned first = 0;
        for (unsigned i = 0; i < count && first < 2; ++i) {
            const auto& buffer = buffers[i];
            const unsigned channels = buffer.mNumberChannels;
            if (channels == 0 || channels > 2 - first) return;
            const auto* data = static_cast<const float*>(buffer.mData);
            const size_t frames = buffer.mDataByteSize / (sizeof(float) * channels);
            for (size_t j = 0; j < frames; ++j) {
                for (unsigned c = first; c < first + channels; ++c) {
                    const float sample = data ? *data++ : 0;
                    const double x = std::isfinite(sample) ? std::clamp(sample, -1.f, 1.f) : 0;
                    double rest, high;
                    const double low = bass[c].split(x, rest);
                    const double mid = treble[c].split(rest, high);
                    pending.sums[0] += low * low;
                    pending.sums[1] += mid * mid;
                    pending.sums[2] += high * high;
                    pending.sums[3] += x * x;
                }
            }
            pending.count += frames * channels;
            first += channels;
        }
        // If the consumer is reading, fold this packet into the next one.
        if (exchanging.test_and_set(std::memory_order_acquire)) return;
        for (unsigned i = 0; i < 4; ++i) published.sums[i] += pending.sums[i];
        published.count += pending.count;
        pending = {};
        exchanging.clear(std::memory_order_release);
    }

    Levels readAndReset() {
        while (exchanging.test_and_set(std::memory_order_acquire)) {}
        const Power snapshot = published;
        published = {};
        exchanging.clear(std::memory_order_release);
        Levels levels{};
        if (snapshot.count) {
            for (unsigned i = 0; i < levels.size(); ++i) {
                levels[i] = float(std::min(1.0, std::sqrt(snapshot.sums[i] / snapshot.count)));
            }
        }
        return levels;
    }
};
