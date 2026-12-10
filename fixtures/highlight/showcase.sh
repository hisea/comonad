#!/usr/bin/env bash
set -euo pipefail

name="${1:-world}"
count=3

greet() {
  local who="$1"
  printf 'Hello, %s!\n' "$who"
}

for ((i = 0; i < count; i++)); do
  greet "$name"
done

if [[ -f "notes.txt" ]]; then
  cat notes.txt | grep -i "todo" || echo "nothing to do"
fi
