#!/usr/bin/env bash
set -u
dir="$(cd "$(dirname "$0")/.." && pwd)/apps/mobile/maestro"

if ! command -v maestro >/dev/null 2>&1; then
  echo "Maestro not run: maestro CLI not found on PATH"
  exit 0
fi
ios_booted() {
  command -v xcrun >/dev/null 2>&1 && xcrun simctl list devices booted 2>/dev/null | grep -q "(Booted)"
}
android_booted() {
  command -v adb >/dev/null 2>&1 && adb devices 2>/dev/null | awk 'NR>1 && $2=="device"' | grep -q .
}
if ! ios_booted && ! android_booted; then
  echo "Maestro not run: no booted iOS simulator or Android emulator"
  exit 0
fi
maestro test "$dir"
