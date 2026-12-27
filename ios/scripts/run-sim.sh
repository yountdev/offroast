#!/bin/zsh
# Generates the project, builds for the simulator, and launches the app.
# Usage: scripts/run-sim.sh ["iPhone 17 Pro"]
set -euo pipefail
cd "${0:A:h}/.."
export DEVELOPER_DIR="${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}"
available=$(xcrun simctl list devices available)
device="${1:-${SIMULATOR_NAME:-}}"
if [[ -z "$device" ]]; then
  device=$(print -r -- "$available" | grep -m1 -oE 'iPhone [0-9]+ Pro \(' | sed 's/ ($//' || true)
fi
if [[ -z "$device" ]]; then
  device=$(print -r -- "$available" | grep -m1 -oE 'iPhone[^(]*\(' | sed 's/ ($//' || true)
fi
if [[ -z "$device" ]]; then
  print -u2 "No available iPhone simulator found. Pass a device name or set SIMULATOR_NAME."
  exit 1
fi

xcodegen generate --quiet
xcodebuild -project OffRoast.xcodeproj -scheme OffRoast -configuration Debug \
  -destination "platform=iOS Simulator,name=$device" -derivedDataPath build \
  -quiet build

udid=$(xcrun simctl list devices available | grep -m1 "$device (" | grep -oE '[0-9A-F-]{36}')
xcrun simctl boot "$udid" 2>/dev/null || true
# Xcode 27 replaced Simulator.app with Device Hub.
if [[ -d "$DEVELOPER_DIR/../Applications/DeviceHub.app" ]]; then
  open "$DEVELOPER_DIR/../Applications/DeviceHub.app"
  sleep 2
  open "devices://device/open?id=$udid" || true
else
  open "$DEVELOPER_DIR/Applications/Simulator.app" --args -CurrentDeviceUDID "$udid"
fi
xcrun simctl install "$udid" "build/Build/Products/Debug-iphonesimulator/Off Roast.app"
# Debug builds sign in with a local token from OFFROAST_DEV_TOKEN or ~/.offroast-dev-token, and keep it in the keychain.
token="${OFFROAST_DEV_TOKEN:-$(cat ~/.offroast-dev-token 2>/dev/null || true)}"
if [[ -n "$token" ]]; then
  xcrun simctl launch --terminate-running-process "$udid" app.offroast.ios -devToken "$token"
else
  xcrun simctl launch --terminate-running-process "$udid" app.offroast.ios
fi
echo "Launched on $device ($udid)"
