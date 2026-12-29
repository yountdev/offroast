#!/bin/zsh
# Builds a Release build (production server) and installs it on a connected iPhone.
# Usage: scripts/run-device.sh [device name or UDID]
set -euo pipefail
cd "${0:A:h}/.."
export DEVELOPER_DIR="${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}"
device="${1:-$(xcrun devicectl list devices 2>/dev/null | awk '/iPhone/ && !/simulated/ && /(available|connected)/ {for (i=1;i<=NF;i++) if ($i ~ /^[0-9A-F]{8}-[0-9A-F]{16}$/) {print $i; exit}}')}"
if [[ -z "$device" ]]; then
  print -u2 "No connected iPhone found. Connect one, unlock it and tap Trust."
  exit 1
fi

xcodegen generate --quiet
xcodebuild -project OffRoast.xcodeproj -scheme OffRoast -configuration Release \
  -destination "id=$device" -derivedDataPath build -allowProvisioningUpdates \
  -quiet build
xcrun devicectl device install app --device "$device" "build/Build/Products/Release-iphoneos/Off Roast.app"
xcrun devicectl device process launch --device "$device" app.offroast.ios || print -u2 "Installed. Open it on the iPhone (trust the developer first if asked)."
