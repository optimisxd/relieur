#!/bin/bash
# Compile Récure (Intel + Apple Silicon) dans build/.
set -euo pipefail
cd "$(dirname "$0")"
APP=build/Recure.app
rm -rf build && mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
xcrun clang -Wall -Wno-deprecated-declarations -O2 -fobjc-arc -arch arm64 -arch x86_64 -mmacosx-version-min=12.0 \
  src/main.m src/Engine.m src/walk.c -framework Cocoa -framework WebKit -o "$APP/Contents/MacOS/Recure"
cp src/Info.plist "$APP/Contents/"
cp src/ui.html src/Recure.icns "$APP/Contents/Resources/"
xattr -cr "$APP"
codesign --force -s - "$APP"
codesign --verify --deep --strict "$APP"
ditto -c -k --keepParent "$APP" build/Recure.zip
