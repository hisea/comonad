#!/bin/sh
# Builds Comonad and installs it in ~/Applications, then registers it with
# Launch Services so Finder and terminals can open files with it.
set -eu

root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"

out="$root/.nsh/out"
icon="$root/src/app/brand/app-icon-light.png"
if [ "${1:-}" = "--dark" ] || [ "${COMONAD_ICON:-}" = "dark" ]; then
  icon="$root/src/app/brand/app-icon-dark.png"
fi
nsh package --target macos --sign - --icon "$icon" --out "$out" "$root"

app="$out/Comonad.app"
dest="$HOME/Applications/Comonad.app"
mkdir -p "$HOME/Applications"
rm -rf "$dest"
cp -R "$app" "$dest"

# Launch Services finds the app by this registration; without it a freshly
# copied bundle may not show in Open With until the next login.
lsregister="/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"
if [ -x "$lsregister" ]; then
  "$lsregister" -f "$dest"
fi

echo "Installed $dest"
echo "Make it the default for Markdown and code files in Finder: right-click a file,"
echo "Open With > Comonad > Change All. For the terminal, install the command-line"
echo "tool from Comonad's command palette (\"Install command-line tool\")."
