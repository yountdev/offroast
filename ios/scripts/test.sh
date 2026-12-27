#!/bin/zsh
# Runs the unit tests on a simulator. Usage: scripts/test.sh ["iPhone 18 Pro"]
set -euo pipefail
cd "${0:A:h}/.."
export DEVELOPER_DIR="${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}"
device="${1:-$(xcrun simctl list devices available | grep -m1 -oE 'iPhone [0-9]+ Pro \(' | sed 's/ ($//')}"
xcodegen generate --quiet
mkdir -p build
set +e
xcodebuild -project OffRoast.xcodeproj -scheme OffRoast -destination "platform=iOS Simulator,name=$device" \
  -derivedDataPath build CODE_SIGNING_ALLOWED=NO test > build/test.log 2>&1
test_status=$?
set -e
grep -E 'Test run|Suite .* (passed|failed)|Test .* failed|error:|\*\* TEST' build/test.log | grep -v IDERunDestination || true
exit $test_status
