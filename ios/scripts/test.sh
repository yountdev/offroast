#!/bin/zsh
# Runs the unit tests on a simulator. Usage: scripts/test.sh ["iPhone 18 Pro"]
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
# UI tests drive a local server and sign in with OFFROAST_DEV_TOKEN or ~/.offroast-dev-token. Without one they're skipped.
token="${OFFROAST_DEV_TOKEN:-$(cat ~/.offroast-dev-token 2>/dev/null || true)}"
extra=()
if [[ -n "$token" ]]; then
  export TEST_RUNNER_OFFROAST_DEV_TOKEN="$token"
else
  extra=(-skip-testing:OffRoastUITests)
fi
mkdir -p build
rm -rf build/test.xcresult
set +e
xcodebuild -project OffRoast.xcodeproj -scheme OffRoast -destination "platform=iOS Simulator,name=$device" \
  -derivedDataPath build -resultBundlePath build/test.xcresult "${extra[@]}" test > build/test.log 2>&1
test_status=$?
set -e
grep -E 'Test run|Suite .* (passed|failed)|Test .* failed|Test Case .* (passed|failed)|error:|\*\* TEST' build/test.log | grep -v IDERunDestination || true
exit $test_status
