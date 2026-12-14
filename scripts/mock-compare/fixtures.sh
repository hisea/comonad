#!/bin/sh
# Builds the folders the screen mocks show (docs/design/screens/), for
# src/app/MockScreenshots.test.tsx. Everything goes under
# /tmp/comonad-tests/mock-compare, which is removed and made again.
set -eu

here=$(cd "$(dirname "$0")" && pwd)
root=/tmp/comonad-tests/mock-compare
rm -rf "$root"
mkdir -p "$root"

export GIT_AUTHOR_NAME=Reader GIT_AUTHOR_EMAIL=reader@example.com
export GIT_COMMITTER_NAME=Reader GIT_COMMITTER_EMAIL=reader@example.com
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1

commit() { git -C "$1" add -A && git -C "$1" commit -qm "$2"; }
new_repo() { mkdir -p "$1" && git -C "$1" init -q -b main; }

# Lines "a0".."aN", for files that only need a size.
numbered() { i=0; while [ "$i" -lt "$2" ]; do echo "$1 $i"; i=$((i + 1)); done; }

path_rank() {
  cat <<'EOF'
import { fuzzyScore } from "./fuzzy";

/** Ranks paths for Quick Open: name hits first, then shorter paths. */
export function rankPaths(query: string, paths: string[]): Ranked[] {
  const q = query.toLowerCase();
  const out: Ranked[] = [];
  for (const path of paths) {
    const name = path.slice(path.lastIndexOf("/") + 1);
    const score = fuzzyScore(q, name) * 2 + fuzzyScore(q, path);
    if (score > 0) out.push({ path, score });
  }
  return out.sort((a, b) => b.score - a.score || a.path.length - b.path.length);
}

export interface Ranked {
  path: string;
  score: number;
}

// The cut-off keeps the list short enough to draw in one frame.
export const MAX_RESULTS = 200;
EOF
}

# Main.html: reading code, a modified and an untracked file.
main="$root/main/comonad"
new_repo "$main"
mkdir -p "$main/docs" "$main/ext" "$main/src/app" "$main/src/diff" "$main/src/search" "$main/src/notes"
printf '# Decisions\n\n## Quick Open ranking\n\n`rankPaths` is pure: it reads no disk.\n' > "$main/docs/decisions.md"
echo "x" > "$main/ext/lib.rs"
# The third result of QuickOpen.html's "prank".
mkdir -p "$main/ext/comonad-native/src"
echo "pub fn picker_rank() {}" > "$main/ext/comonad-native/src/pickerRank.rs"
for d in app diff notes; do echo "export {};" > "$main/src/$d/index.ts"; done
path_rank | sed 's/MAX_RESULTS = 200/MAX_RESULTS = 100/' > "$main/src/search/pathRank.ts"
echo "export function fuzzyScore(q: string, s: string) { return s.includes(q) ? 1 : 0; }" > "$main/src/search/fuzzy.ts"
# Panels.html: the files the Links view's references name.
printf 'export function SearchPanel(q: string, paths: string[]) {\n  return rankPaths(q, paths).slice(0, 50);\n}\n' > "$main/src/search/SearchPanel.tsx"
printf 'export function QuickOpen(query: string, files: string[]) {\n  const hits = rankPaths(query, files);\n  return hits;\n}\n' > "$main/src/app/QuickOpen.tsx"
echo "export {};" > "$main/src/App.tsx"
echo "# Comonad" > "$main/README.md"
echo '{ "name": "Comonad" }' > "$main/nsh.json"
commit "$main" "Start"
path_rank > "$main/src/search/pathRank.ts"
echo 'import { rankPaths } from "./search/pathRank";' > "$main/src/App.tsx"
{
  echo 'test("ranks", () => {'
  for q in a b c; do echo "  rankPaths(\"$q\", []);"; done
  echo '});'
  for i in $(seq 1 12); do echo "test(\"case $i\", () => {});"; done
} > "$main/src/search/pathRank.test.ts"

# NightCode.html: a linked worktree three commits ahead of main.
base="$root/night/comonad"
work="$root/night/t-0062-worktree-switch-lag"
new_repo "$base"
mkdir -p "$base/ext/comonad-native/src" "$base/src/app" "$base/src/git"
{ numbered "// line" 174; echo; cat <<'EOF'
/// Drops every cached entry for this worktree. No git, no disk:
/// keys were resolved when the entry was stored.
pub fn forget(&self, path: &str) {
    cache.retain(|_, e| e.worktree != key && e.common_dir != key);
}

fn normalize(path: &str) -> String {
    path.trim_end_matches('/').to_owned()
}

pub fn overview(&self, dir: &Path) -> Result<Overview> {
    if let Some(hit) = self.cached(dir) {
        return Ok(hit);
    }
    let refs = self.branches(dir)?; // ran twice on an unborn repo
    Ok(Overview::from(refs))
}
EOF
} > "$base/ext/comonad-native/src/git.rs"
numbered "// picker" 120 > "$base/ext/comonad-native/src/picker.rs"
echo "// scope" > "$base/ext/comonad-native/src/scope.rs"
numbered "// app" 80 > "$base/src/App.tsx"
numbered "// trail" 20 > "$base/src/app/folderTrail.ts"
numbered "// cache" 66 > "$base/src/git/oldCache.ts"
numbered "// readme" 10 > "$base/README.md"
commit "$base" "Start"
git -C "$base" worktree add -q -b work/T-0062 "$work"
numbered "note" 1 >> "$work/README.md"; commit "$work" "Note the lag"
numbered "// more" 3 >> "$work/README.md"; commit "$work" "Say more"
echo "// one" >> "$work/src/app/folderTrail.ts"; commit "$work" "Trail"
python3 -I "$here/edit_night.py" "$work"

# Diff.html: two modified files and an untracked image.
diff="$root/diff/comonad"
new_repo "$diff"
mkdir -p "$diff/src/search" "$diff/docs"
echo "# notes" > "$diff/docs/decisions.md"
python3 -I "$here/diff_tests.py" old > "$diff/src/search/pathRank.test.ts"
path_rank > "$diff/src/search/pathRank.ts"
commit "$diff" "Start"
python3 -I "$here/diff_tests.py" new > "$diff/src/search/pathRank.test.ts"
path_rank | sed 's/MAX_RESULTS = 200/MAX_RESULTS = 100/' > "$diff/src/search/pathRank.ts"
printf '\211PNG\r\n\032\n\0\0\0' > "$diff/docs/ranking.png"

# DiffSplit.html: a branch three commits ahead of main, browsed read-only.
split="$root/split/comonad"
new_repo "$split"
mkdir -p "$split/src/search"
cat > "$split/src/search/pathRank.ts" <<'EOF'
import { fuzzyScore } from "./fuzzy";

export function rankPaths(query, paths) {
  const q = query.toLowerCase();
  const out = [];
  for (const path of paths) {
    const name = baseName(path);
    const s = fuzzyScore(q, name) * 2;
    if (s > 0) out.push({ path, s });
  }
  return out.sort(byScore);
}
EOF
numbered "// fuzzy" 30 > "$split/src/search/fuzz.ts"
commit "$split" "Start"
git -C "$split" switch -q -c feature/rank-cache
cat > "$split/src/search/pathRank.ts" <<'EOF'
import { fuzzyScore } from "./fuzzy";
import { RankCache } from "./rankCache";

export function rankPaths(query, paths) {
  const q = query.toLowerCase();
  // Narrow from the last query's survivors.
  const pool = RankCache.from(q) ?? paths;

  const out = [];
  for (const path of pool) {
    const name = baseName(path);
    const s = fuzzyScore(q, name) * 2;
    if (s > 0) out.push({ path, s });
  }
  return RankCache.keep(q, out.sort(byScoreThenLength));
}
EOF
commit "$split" "Cache the ranking"
echo "export class RankCache {}" > "$split/src/search/rankCache.ts"; commit "$split" "Add the cache"
echo 'test("cache", () => {});' > "$split/src/search/rankCache.test.ts"
git -C "$split" mv src/search/fuzz.ts src/search/fuzzy.ts
commit "$split" "Test the cache"
git -C "$split" switch -q main

# Markdown.html and Edit.html: an Obsidian vault.
vault="$root/vault/Research"
mkdir -p "$vault/.obsidian" "$vault/Reading" "$vault/Daily" "$vault/Attachments"
echo '{}' > "$vault/.obsidian/app.json"
cat > "$vault/Reading/Comonads for readers.md" <<'EOF'
---
tags: [category-theory, reading]
---
# Comonads for readers

A monad builds a value inside a context; a comonad starts from a value already *in* a context and asks what can be read from it. The cursor in a file is the plainest example: a position, with the whole file around it.

## Extract and extend

`extract` reads the focus. `extend` runs a reader at every position at once, which is how a blur, a cellular automaton or a [[Zippers|zipper]] walk works.

> [!note]
> See [[Store and Env]] for the two comonads you will meet first, and how extend differs in each.

## Store, Env and Traced

## Further reading

- [x] Read Uustalu and Vene
- [ ] Draw the Store diagram
EOF
printf '# Zippers\n\n...a zipper is the comonad behind [[Comonads for readers]]...\n' > "$vault/Reading/Zippers.md"
printf '# Store and Env\n\nBack to [[Comonads for readers]].\n' > "$vault/Reading/Store and Env.md"
printf 'Finish [[Comonads for readers]] before the talk.\n' > "$vault/Daily/2026-12-09.md"
printf 'Storage notes\n' > "$vault/Daily/Storage notes.md"
new_repo "$vault"
commit "$vault" "Start"
echo "more" >> "$vault/Reading/Store and Env.md"
rm -rf "$vault/.git"

# Picker.html: a repository with a linked worktree, six agent worktrees,
# branches ahead and behind their upstream, a remote branch and a recent fetch.
picker="$root/picker/comonad"
new_repo "$picker"
ago() { date -v"-$1" '+%Y-%m-%dT%H:%M:%S'; }
at() { GIT_AUTHOR_DATE=$(ago "$1") GIT_COMMITTER_DATE=$(ago "$1") git -C "$2" commit -qm "$3" --allow-empty; }
echo "# Comonad" > "$picker/README.md"
git -C "$picker" add -A
at 5d "$picker" "Start"
at 2H "$picker" "Keep replace to the open file"
git -C "$picker" switch -q -c notes/vault-links
at 3d "$picker" "Link the vault notes"
git -C "$picker" switch -q -c feature/rank-cache main~1
at 1d "$picker" "Cache the ranking"
at 1d "$picker" "Add the cache"
at 1d "$picker" "Test the cache"
git -C "$picker" switch -q main
git -C "$picker" branch -q --set-upstream-to=main feature/rank-cache
git -C "$picker" branch -q --set-upstream-to=main notes/vault-links
git -C "$picker" update-ref refs/remotes/origin/release-0.3 main~1
linked="$picker/worktrees/T-0067-file-open-and-gap"
git -C "$picker" worktree add -q -b work/T-0067 "$linked"
at 6M "$linked" "Reproduce the tree press in the real host"
for f in a b c; do echo "$f" > "$linked/$f"; done
echo "worktrees/" >> "$picker/.git/info/exclude"
echo ".operad-worktrees/" >> "$picker/.git/info/exclude"
i=0
while [ "$i" -lt 6 ]; do
  git -C "$picker" worktree add -q --detach "$picker/.operad-worktrees/agent-$i"
  i=$((i + 1))
done
: > "$picker/.git/FETCH_HEAD"
touch -A -000400 "$picker/.git/FETCH_HEAD"

# Empty.html: the fourth recent folder.
operad="$root/recent/operad"
new_repo "$operad"
echo "# operad" > "$operad/README.md"
commit "$operad" "Start"

echo "$root"
