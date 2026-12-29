#!/bin/bash
# Inspect the built bundle without opening the system audio tap. Run every
# independent check so a single tool error does not hide the other results.
set -u
app=$1
cpu=$2
main="$app/Contents/MacOS/OneJelly"
framework="$app/Contents/Frameworks/Electron Framework.framework/Electron Framework"
helper="$app/Contents/Resources/audio/OneJellyAudio"
status=0

check() {
  if ! "$@"; then
    printf 'FAILED: %s\n' "$*" >&2
    status=1
  fi
}

check plutil -extract NSAudioCaptureUsageDescription raw "$app/Contents/Info.plist"
check file "$main" "$framework" "$helper"
check test -x "$main"
check test -x "$helper"
for binary in "$main" "$framework" "$helper"; do
  check lipo "$binary" -verify_arch "$cpu"
done
# One architecture per call also works with the Xcode 27 version of lipo.
check lipo "$helper" -verify_arch arm64
check lipo "$helper" -verify_arch x86_64
check codesign --verify --deep --strict "$app"
check codesign --verify --strict "$helper"
# No --listen argument: load the native executable and check its usage exit.
if [ "$cpu" = "$(uname -m)" ]; then
  result=0
  "$helper" || result=$?
  check test "$result" = 1
fi
exit "$status"
