#!/bin/sh
# Checks that scripts/check-package-fonts.swift rejects a package whose italic
# file holds the regular face, and accepts the real files:
#
#   sh scripts/check-package-fonts-test.sh
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
fonts="$tmp/Comonad.app/Contents/Resources/nsh/assets/src/app/reading-fonts"
mkdir -p "$fonts"
cp "$root/src/app/reading-fonts/Newsreader-Regular.woff2" "$fonts/"
cp "$root/src/app/reading-fonts/Newsreader-Regular.woff2" "$fonts/Newsreader-Italic.woff2"
if swift "$root/scripts/check-package-fonts.swift" "$tmp/Comonad.app"; then
  echo "FAIL: a package with the regular face as its italic file passed" >&2
  exit 1
fi
cp "$root/src/app/reading-fonts/Newsreader-Italic.woff2" "$fonts/"
swift "$root/scripts/check-package-fonts.swift" "$tmp/Comonad.app"
echo "PASS"
