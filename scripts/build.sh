#!/bin/bash
# Builds build/Homebody.app from the source in this folder.
set -euo pipefail
cd "$(dirname "$0")/.."

# Put the app together outside this folder: iCloud adds file tags in Documents that break code signing.
stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT
app="$stage/Homebody.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources/web"

compile() {
  echo "Building with $(basename "$1")"
  xcrun swiftc -O -swift-version 5 -module-name Homebody -target arm64-apple-macos14.0 -sdk "$1" mac/*.swift -o "$app/Contents/MacOS/Homebody"
}
sdk="$(xcrun --sdk macosx --show-sdk-path)"
if ! compile "$sdk"; then
  # A brand-new SDK can be ahead of the compiler. Try the newest older one.
  older="$(ls -d "$(dirname "$sdk")"/MacOSX[0-9]*.sdk 2>/dev/null | sort -V | while read -r s; do [ "$s" -ef "$sdk" ] || echo "$s"; done | tail -1)"
  [ -n "$older" ] || exit 1
  compile "$older"
fi

cp Support/Info.plist "$app/Contents/Info.plist"
cp Support/Homebody.icns "$app/Contents/Resources/Homebody.icns"
cp web/* "$app/Contents/Resources/web/"
xattr -cr "$app"
codesign --force --sign "${SIGN_AS:--}" "$app"

mkdir -p build
rm -rf build/Homebody.app
ditto "$app" build/Homebody.app
echo "Built build/Homebody.app"
