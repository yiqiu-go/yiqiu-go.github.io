#!/usr/bin/env bash
set -euo pipefail

app=$1
dmg=$2
work=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/echogo-dmg.XXXXXX")
mount="$work/volume"
mkdir "$mount"
cleanup() {
  hdiutil detach "$mount" >/dev/null 2>&1 || true
  rmdir "$mount" 2>/dev/null || true
  rm -f "$work/writable.dmg"
  rmdir "$work" 2>/dev/null || true
}
trap cleanup EXIT

size=$(( $(du -sm "$app" | cut -f1) + 96 ))
hdiutil create -size "${size}m" -fs HFS+ -volname EchoGo -type UDIF -layout SPUD "$work/writable.dmg"
hdiutil attach -nobrowse -mountpoint "$mount" "$work/writable.dmg"
ditto "$app" "$mount/EchoGo.app"
ln -s /Applications "$mount/Applications"
hdiutil detach "$mount"

hdiutil convert -format UDZO "$work/writable.dmg" -o "$dmg"
hdiutil verify "$dmg"
hdiutil attach -readonly -nobrowse -mountpoint "$mount" "$dmg"
test "$(readlink "$mount/Applications")" = /Applications
test -x "$mount/EchoGo.app/Contents/MacOS/echogo"
codesign --verify --deep --strict "$mount/EchoGo.app"
hdiutil detach "$mount"
