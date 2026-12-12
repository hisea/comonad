# Performance

This page records what was slow at scale, what moved to Rust, and the numbers
before and after. The budgets in the timing tests are the regression checks.

## Method

The hot-path numbers are from `nsh test` (headless) on the macOS workstation the
app is developed on. UI times were taken with `nsh test` and `nsh test --target
macos` (a real AppKit window). Each UI run opened the app, waited for the file
tree, opened a few files, switched between two of them five times and scrolled a
26,000-line Rust file. The first app of a `--target macos` run also starts the
development host; that app is warmed up and left out of the numbers.

Three folders were used:

- **this repository** — the app's own checkout.
- **large synthetic** — 5,000 directories and 100,000 files, plus a
  26,000-line Rust file and a 5,000-line Markdown file, in a git repository.
- **2,000 changes** — 2,500 tracked files, 2,000 of them modified against HEAD.

Times are milliseconds. They vary by a few percent to a few tens of percent
between runs, especially the window and scroll numbers; the point of the tables
is the order of magnitude and the absence of a regression.

## Hot paths

Each moved path has a timing test next to its feature tests. The budgets are in
that test; a slower machine is expected to fail it loudly rather than hide a
regression.

| Path | Scale | Before (TSX) | After (Rust) | Budget |
|---|---|---|---|---|
| Quick Open ranking | 100,000 paths, one query | 85.3 (full `rankPaths`); chunked search 85.8 total, 4.4 for the slowest chunk | 9.2 for the slowest of five queries (9.2/5.7/0.6/1.2/1.3) | under 30 per keystroke |
| Changed lines on reload | 26,000 lines | 16.3 | 8.8 | under 100 |
| Annotation re-anchoring | 100 annotations in 26,000 lines | 313.3 | 43.1 | under 100 |
| Git status + `ls-files` parsing | 2,000 changes + 100,000 paths | 54.2 (3.5 + 50.7) | 34.8 combined | under 100 |
| Tree listing and poll | 12,000 entries in one directory | 67.8 to arrange 20,000 entries; every poll also listed and stat'ed in TSX | 25.6 to list and sort 12,000; 4.0 for an idle poll | under 200 first, under 50 idle |
| Markdown splitting | 5,000 lines | 22.6 | not moved | under the 1,500 open budget |
| Markdown source map | 5,000 lines, 1,293 blocks | 97.6 | not moved | under the 1,500 open budget |
| Giallo parse | 32,001 lines of Rust | 354 in the headless build (debug) | 147.7 release | text first; colors off the UI thread |
| Giallo visible slice | 80 lines, 1,000 scroll windows | — | 0.1 total (release) | under 1,000 for 200 windows in `nsh test` |
| File diff | 26,000 lines, 52 changes | nsh's `DiffView` | 163.5 native release, 239 to open headless | under 5,000 to open |
| Diff gutter scroll | 5,000 lines, 200 hunks, about 3,600 handler calls | one range measure per scroll event | prefix-sum table; one translating container | under 2 per handler call |
| Markdown fence window | 2,001-line fence | — | only its viewport in QuickJS | fewer than 100 rows rendered |
| File icon lookup | 10,000 names | — | 15.5 | under 100 |
| Files tree with icons | 10,000 entries in one folder | — | first rows around 0.5 s; 1,000 pt scroll around 1.3 s | under 1,500 first, under 2,000 scrolled |

Icons stay in TSX: the generated Material Icon Theme tables make a row's icon two or three map
reads (exact name, then the longest extension, then language, then the default), never a regex,
and every SVG the tables use is imported once and reused.

The Rust crate is built with `opt-level = 0` by `nsh test` (nsh's own development
profile), so the Rust numbers above are deliberately the pessimistic ones.

Highlighting is native too: `Highlight.begin` parses a whole text in Rust and keeps its runs
there; the UI asks for the visible lines through `Highlight.slice`. The headless test opens a
32,001-line Rust file in 119 ms to the text (within the 0.1–0.2 s headless budget), and 200
80-line slices take 11.5 ms even in the debug build. A 2,001-line Markdown fence parses once,
but only its viewport's rows cross into QuickJS; scrolling asks for the next window.

Diffs are native too: `Diffs.compute` (imara-diff) returns the line hunks and the changed words,
and the app's own `Editor`-based view draws them. A 26,000-line file with 52 scattered changes
took 163.5 ms in the release bench and opened in 239 ms in `nsh test`, with no diff loop over
lines in QuickJS. The word marks are left out past 5,000 paired changed lines, so a whole
rewritten file stays row tints.

The diff gutter keeps its rows in one prefix-sum table (`src/diff/diffLayout.ts`), built when the
diff, layout or font changes. A scroll moves one container's top and later the virtualized
window of made numbers; it never measures a row or repositions a visible number. The number
window itself is rebuilt in a microtask after the event, so making newly visible numbers never
rides the handler. The 5,000-line, 200-hunk timing test scrolls the real `DiffText` through the
harness and reads the actual `onScroll` work: its harness wraps the editor's and wrapper's real
measurement methods (`rangeBounds`, `caretBounds`, `scrollOffset`, `measure`), then takes one
untimed warm-up pass and one timed pass. Every timed handler call must stay under 2 ms (budget)
and every measurement count must stay zero. The timed pass's worst call was 0.02–0.06 ms
headless and 0.07–0.14 ms on the real macOS host. The real macOS host's `--fps` run of that test
reported one-second readings of 20–25 fps (median 22) with its window foreground, and 13–17 fps
(median 15) with the window in the background, where macOS throttles it; the handler itself
stayed under 0.14 ms and the same run passed. The screenshot run and its images are in
`docs/screenshots/diff/`.

## UI times

Headless, median of a run after the build was warm:

| | Startup + open folder | Open file | Open 26,000 lines | Switch file | Scroll 4,000 pt |
|---|---|---|---|---|---|
| This repository, before | 152 | 116 | — | 109 | — |
| This repository, after | 142 | 110 | — | 111 | — |
| Large synthetic, before | 122 | 111 | 125 | 113 | 219 |
| Large synthetic, after | 116 | 112 | 122 | 109 | 153 |
| 2,000 changes, before | 216 | 107 | 127 | 112 | 150 |
| 2,000 changes, after | 216 | 113 | 123 | 105 | 197 |

On the real macOS host (`nsh test --target macos`):

| | Startup + open folder | Open file | Open 26,000 lines | Switch file | Scroll 4,000 pt |
|---|---|---|---|---|---|
| This repository, before | 387 | 252 | — | 203 | — |
| This repository, after | 386 | 247 | — | 212 | — |
| Large synthetic, before | 400 | 228 | 263 | 201 | 2,420 |
| Large synthetic, after | 387 | 227 | 284 | 184 | 2,381 |
| 2,000 changes, before | 389 | 233 | 282 | 201 | 2,390 |
| 2,000 changes, after | 393 | 234 | 276 | 198 | 2,403 |

Opening a file stays around 0.1 s headless and 0.25 s through the macOS test
input, which is the old time. The 26,000-line file stays under 0.3 s on the
host. Startup and file switching do not regress at any of the three sizes.

`app.scroll` is the test agent's input over the real widget, not a frame-rate
measurement (see `docs/nsh-spike-report.md`); it is included to show that the
new Rust work did not make scrolling slower.

## What moved, and what did not

- **Quick Open.** `src/search/pathRank.ts` keeps the file list in Rust and
  ranks it with `nucleo-matcher`; `QuickOpen.tsx` receives only the top 50 and
  draws them. Scoring is split across the machine's cores, and only the best
  `limit` paths are ordered, so a one-letter query that matches everything does
  not sort 100,000 entries.
- **Changed lines.** `src/diff/diff.ts` calls `ChangedLines` (imara-diff) for
  the marks shown after a reload. `openFile` awaits it; the old TS Myers diff
  is gone.
- **Annotation anchoring.** `anchorAll` calls `Anchors`, the same algorithm the
  MCP server uses, over the UTF-8 text. The single-annotation `anchor` remains
  in TSX for drafts, where it is not a loop over the file.
- **Git output.** `parseStatus`, `parseNameStatus`, `parseUntracked` and
  `parseGitFiles` call `GitParse`. `folderChanges` also remembers the last raw
  git output, so an unchanged idle poll returns the last result without parsing
  thousands of paths again.
- **Tree.** `Tree.list` sorts a directory in Rust. `FileTree`'s disk poll uses
  `Tree.refresh`, a watcher that keeps the previous listings, reads only
  directories whose mtime changed, computes the recently changed files with
  `stat` in Rust, and returns only the listings that changed. An idle tree
  crosses back with no entries and no files. The old TS array sort/compare and
  the per-poll `fs.stat` loop are no longer on the UI thread.
- **Content search.** T-0026 already scores and parses in
  `ext/comonad-native/src/search.rs`; no JS scoring remained to move.
- **Markdown splitting and source map.** Measured at 22.6 ms and 97.6 ms on a
  5,000-line file, once per file and well inside the 1,500 ms open test. Moving
  them would mean carrying nsh's `TextViewDocument` tree across the Rust
  boundary, so they stay in TSX; the large-file cost is not on an idle path.

The idle polls that remain are small: one `stat` per open file four times a
second, one store `stat` a second while a folder is open, and one git read a
second (with no parse when its output did not change). The tree's directory
reads, sorting, comparisons and recent-file stats run in Rust and are not
repeated when nothing changed.

## Reading-first chrome

The single right sidebar, icon buttons, breadcrumbs and focus mode are UI
state only: they add no loop over files or lines. `src/app/ReadingFirst.test.tsx`
opens the window and waits for the file tree, with a 700 ms budget on this
machine (about 175 ms headless). It also holds the sidebar and tree widths and
the folder's sidebar view, and checks that focus mode hides the chrome without
re-reading anything.
