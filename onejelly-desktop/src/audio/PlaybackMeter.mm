#import <Foundation/Foundation.h>
#import <CoreAudio/AudioHardwareTapping.h>
#import <CoreAudio/CATapDescription.h>
#include "BandMeter.h"
#include <cerrno>
#include <csignal>
#include <cstring>
#include <memory>
#include <poll.h>
#include <unistd.h>

namespace {
// Electron writes no input. The pipe closing is also the shutdown signal if
// the parent crashes. Wait on it even when no playback device is available.
bool connected(int milliseconds) {
    pollfd parent{STDIN_FILENO, POLLIN, 0};
    int result;
    do {
        result = poll(&parent, 1, milliseconds);
    } while (result < 0 && errno == EINTR);
    return result == 0;
}

bool sendLevels(const Levels& levels) {
    return write(STDOUT_FILENO, levels.data(), sizeof(levels)) == sizeof(levels);
}

template <typename T>
bool readProperty(AudioObjectID object, AudioObjectPropertySelector key, T& value) {
    const AudioObjectPropertyAddress property{key, kAudioObjectPropertyScopeGlobal,
                                              kAudioObjectPropertyElementMain};
    UInt32 size = sizeof(value);
    return AudioObjectGetPropertyData(object, &property, 0, nullptr, &size, &value) == noErr;
}

AudioDeviceID defaultOutput() {
    AudioDeviceID output = kAudioObjectUnknown;
    readProperty(kAudioObjectSystemObject, kAudioHardwarePropertyDefaultOutputDevice, output);
    return output;
}

double sampleRate(AudioDeviceID device) {
    Float64 rate = 0;
    readProperty(device, kAudioDevicePropertyNominalSampleRate, rate);
    return rate;
}

enum class Result { stopped, reconnect, unavailable };

struct Capture {
    AudioDeviceID output = defaultOutput();
    AudioObjectID tap = kAudioObjectUnknown;
    AudioDeviceID aggregate = kAudioObjectUnknown;
    AudioDeviceIOProcID callback = nullptr;

    ~Capture() {
        if (callback) {
            AudioDeviceStop(aggregate, callback);
            AudioDeviceDestroyIOProcID(aggregate, callback);
        }
        if (aggregate) AudioHardwareDestroyAggregateDevice(aggregate);
        if (tap) AudioHardwareDestroyProcessTap(tap);
    }

    Result listen() {
        if (!output) return Result::reconnect;
        CFStringRef uid = nullptr;
        if (!readProperty(output, kAudioDevicePropertyDeviceUID, uid) || !uid)
            return Result::reconnect;
        NSString* deviceUID = CFBridgingRelease(uid);
        const double outputRate = sampleRate(output);

        // Tap just the default playback stream. The aggregate contains only
        // this tap, never a physical input, microphone or display capture.
        CATapDescription* description =
            [[CATapDescription alloc] initStereoGlobalTapButExcludeProcesses:@[]];
        description.name = @"OneJelly";
        description.deviceUID = deviceUID;
        description.stream = @0;
        description.muteBehavior = CATapUnmuted;
        [description setPrivate:YES];
        if (!description || AudioHardwareCreateProcessTap(description, &tap) != noErr || !tap)
            return Result::unavailable;

        NSDictionary* device = @{
            @kAudioAggregateDeviceNameKey: @"OneJelly",
            @kAudioAggregateDeviceUIDKey: [NSUUID UUID].UUIDString,
            @kAudioAggregateDeviceIsPrivateKey: @YES,
            @kAudioAggregateDeviceTapAutoStartKey: @NO,
            @kAudioAggregateDeviceTapListKey: @[@{
                @kAudioSubTapUIDKey: [description UUID].UUIDString,
                @kAudioSubTapDriftCompensationKey: @YES
            }]
        };
        if (AudioHardwareCreateAggregateDevice((__bridge CFDictionaryRef)device,
                                               &aggregate) != noErr || !aggregate)
            return Result::unavailable;
        const double rate = sampleRate(aggregate);
        if (!(rate >= 8000)) return Result::unavailable;

        // The block retains the meter if the device disconnects during a
        // callback. All work with the pipe happens on the main thread.
        auto meter = std::make_shared<BandMeter>(rate);
        AudioDeviceIOBlock callbackBlock = ^(const AudioTimeStamp*, const AudioBufferList* input,
            const AudioTimeStamp*, AudioBufferList*, const AudioTimeStamp*) {
            if (input) meter->add(input->mBuffers, input->mNumberBuffers);
        };
        if (AudioDeviceCreateIOProcIDWithBlock(&callback, aggregate, nullptr, callbackBlock) != noErr)
            return Result::unavailable;

        // macOS can supply silence after a permission denial. Reapplying the
        // same tap description verifies access without reading any samples.
        const AudioObjectPropertyAddress property{kAudioTapPropertyDescription,
            kAudioObjectPropertyScopeGlobal, kAudioObjectPropertyElementMain};
        if (AudioObjectSetPropertyData(tap, &property, 0, nullptr, sizeof(description),
                                       &description) != noErr)
            return Result::unavailable;
        if (!connected(0)) return Result::stopped;
        if (AudioDeviceStart(aggregate, callback) != noErr) return Result::unavailable;

        unsigned polls = 0;
        while (connected(30)) {
            if (++polls == 33) {
                polls = 0;
                UInt32 alive = 0;
                if (output != defaultOutput() || sampleRate(output) != outputRate ||
                    sampleRate(aggregate) != rate ||
                    !readProperty(aggregate, kAudioDevicePropertyDeviceIsAlive, alive) || !alive)
                    return Result::reconnect;
            }
            if (!sendLevels(meter->readAndReset())) break;
        }
        return Result::stopped;
    }
};
}

int main(int argc, char** argv) {
    if (argc != 2 || std::strcmp(argv[1], "--listen") || isatty(STDIN_FILENO) ||
        isatty(STDOUT_FILENO)) return 1;
    std::signal(SIGPIPE, SIG_IGN);
    while (connected(0)) {
        @autoreleasepool {
            const Result result = Capture().listen();
            if (result == Result::stopped || !sendLevels({0, 0, 0, -1})) break;
            // Do not repeatedly request authorization. R can start a new
            // session after the user changes their system settings.
            if (result != Result::reconnect || !connected(1000)) break;
        }
    }
    return 0;
}
