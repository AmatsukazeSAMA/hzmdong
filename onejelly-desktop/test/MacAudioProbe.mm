// Feed the same AudioBuffer layouts as the tap, without creating a system
// device or requesting permission. Emit the production four-float packets.
#include "../src/audio/BandMeter.h"
#include <cassert>
#include <cstdio>
#include <limits>
#include <vector>

int main() {
    for (int rate : {44100, 48000, 96000}) {
        for (int frequency : {60, 800, 9000}) {
            const int frames = rate / 10;
            std::vector<float> left(frames), right(frames), stereo(2 * frames);
            for (int i = 0; i < frames; ++i) {
                left[i] = stereo[2 * i] = float(.5 * std::sin(6.283185307179586 * frequency * i / rate));
                right[i] = stereo[2 * i + 1] = -left[i];
            }

            BandMeter interleaved(rate), planar(rate), mono(rate);
            for (int start = 0; start < frames; start += 512) {
                const auto bytes = unsigned(std::min(512, frames - start) * sizeof(float));
                AudioBuffer packed{2, 2 * bytes, stereo.data() + 2 * start};
                AudioBuffer planes[] = {{1, bytes, left.data() + start}, {1, bytes, right.data() + start}};
                interleaved.add(&packed, 1);
                planar.add(planes, 2);
                mono.add(planes, 1);
            }

            const auto levels = interleaved.readAndReset();
            assert(planar.readAndReset() == levels);
            assert(mono.readAndReset() == levels);
            assert(interleaved.readAndReset() == Levels{});
            if (std::fwrite(levels.data(), sizeof(levels), 1, stdout) != 1) return 1;
        }
    }
    BandMeter meter(48000);
    AudioBuffer silence{2, 4096, nullptr};
    meter.add(&silence, 1);
    assert(meter.readAndReset() == Levels{});
    float samples[] = {std::numeric_limits<float>::quiet_NaN(), 2.f, -2.f, 0.f};
    AudioBuffer clipped{2, sizeof(samples), samples};
    meter.add(&clipped, 1);
    const auto result = meter.readAndReset();
    assert(std::abs(result[3] - std::sqrt(.5)) < .0001);
    for (auto level : result) assert(level >= 0 && level <= 1);
    return 0;
}
