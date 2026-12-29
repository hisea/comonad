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
| Token colors after a key | 26,000 lines, a 240-line window | cleared, then a new parse | 2.1 (TSX, the last parse's runs moved with the edit) | under 5 |
| Decoration list after a vim cursor motion | 26,000 lines, 2,000 token colors | the whole list, as made | 3.4 (TSX, matched to the places of the last) | under 5 |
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
| Worktree switch | 6 worktrees, 3,000 files each | 0.45–0.54 s of `git status` per folder view and per picker open, 20–31 ms turns | click handler 1.2 ms, `overview` 25–36 ms, no task over 11 ms | handler under 16, no task over 50 |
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

## Worktree switching

The owner reported a stutter on the location picker: clicking a worktree froze
the window for a moment. The click closed the picker and then waited, in this
order: a `stat` of the target, the target folder's recent files and history
pruned with a `stat` per entry (up to 120 one after another), and a new folder
view that read `git status` in every worktree of the repository before the
toolbar knew where it was. Two native calls on the way out also waited on the
locks their own work held: `Tree.finish` behind a running tree poll (which
stats up to 2,000 files) and `Picker.finish` behind a query filling in dirty
counts with a `git status` per worktree; `Vault.close` could wait behind a
vault rescan. Those waits are the freeze: they run on the engine thread, and
nothing is drawn while they last.

What changed:

- `switchToFolder` sets the folder as soon as the unsaved-changes answer is
  in; the path is the one git just listed, so no `stat` stands in between.
  `setOpenFolder` does the same once its own `stat` came back, and the recent
  files and history load in the background, kept in memory for the next visit.
- The folder view shows the tree, the changes and the worktree list it had the
  last time that folder was open (an in-memory cache of eight folders), then
  refreshes them from the disk. A revisit needs no directory read to show its
  tree.
- `GitRepo.overview` no longer runs `git status` in every worktree: the
  Changes panel reads the current worktree's changes, and the picker's rows
  come back with the counts already read while the missing ones are handed
  over by `Picker.dirty` as they arrive. Two workers per picker read them,
  and each query replaces their queue with the rows on screen, so a worktree
  that scrolled away never starts a `git status`; closing the picker drops
  the queue and kills the statuses still running. The worktree list and the
  refs are reused for two seconds under the repository's common git
  directory, so opening the picker in one worktree and switching to another
  read them once. A checkout drops that entry in the blocking pool, matching
  the paths stored with it: no git, and no path resolved per cached worktree.
- Tree watchers and pickers keep each session behind its own lock, so
  `Tree.finish` and `Picker.finish` take only the map (two Rust unit tests
  hold them to it); `Vault.close` runs off the engine thread.
- The picker's rows are kept by key and read their row from the `Each` item, so
  a keystroke, a cursor move or a dirty count that arrives later updates its
  row instead of making every row again.

Measured on `nsh test --target macos`, on the fixture `GitRepo.fixtureSwitch`
builds: a main worktree, two linked worktrees and three under
`.operad-worktrees`, 3,000 files and an Obsidian vault of 400 notes in each,
with 50 uncommitted changes in every one of them. Before: an instrumented
build of the same steps (probes in `switchWorktree`, `setOpenFolder`, the
folder view and the picker). After: `src/git/Switch.test.tsx`, whose own
`switchTiming` numbers the app logs.

| | Before | After |
|---|---|---|
| Location picker: click to rows | 0.30–0.38 s | 0.23–0.31 s, the counts a moment later |
| "Agent worktrees": collapse and expand | 0.30 + 0.21 s, 490–549 mount items each | 0.36 s for both, 85–130 mount items each, rows back in 0.7 ms |
| Click a worktree: the step, to the new folder's tree | 0.48–0.52 s | 0.43–0.49 s (the settle included) |
| What the click waited for before the folder was set | a `stat`, the unsaved answer, then the folder's recent files with up to 120 stats | the unsaved answer alone: 1.2–1.4 ms |
| Worktree list and refs (`overview`) | 0.45–0.54 s (`git status` × 6) | 25–36 ms cold, 17 ms reused |
| Longest main-thread task during the switch | 20–31 ms | 2–10 ms |
| A query's rows while a dirty count takes 500 ms | waited for every shown worktree's `git status` | 0.3–0.7 ms; the counts arrive later |
| `GitRepo.forget` after a checkout | ran `rev-parse` on the engine thread | no git on the engine thread (held by a test) |
| `overview` of a repository without branches | a second `for-each-ref` on every call | one, then the cached empty list |
| Worst turn in the whole host run | 31 ms | 12–14 ms |

The switch's budgets are tests: the app holds the click handler to 16 ms and
every main-thread task to 50 ms when a test asks for it (`host.params`
`switchBudgetMs`, so a person's window and a package measure nothing), and
throws with the numbers when one is missed; `src/git/Switch.test.tsx` runs
that against the fixture and also checks that a worktree shown before shows
its tree at once and refreshes it after. The fixture is built once by a
headless run (the native module runs there) and reused by the `--target macos`
run, whose test file cannot reach the module.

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

## Typing: colors in every frame

No visible row may be drawn without its colors after a key, not for one frame.
`nsh test` reads the app's state after a step, not what reached the screen, so
this is checked on the packaged app:

```sh
bun scripts/typing-frames/run.ts                     # package, type, check every picture
bun scripts/typing-frames/run.ts --app <Comonad.app> # another build, to compare
```

It types ten characters, 0.9 s or more apart so that each is parsed again, into
a 260-line Markdown note (source view) and a 26,000-line `.ts` file. The window,
as the window server composites it, is captured after every turn of the main run
loop (the thread held), every 30 ms, and by a thread that captures back to back.
In every picture that differs from the one before, each of the 31 editor rows is
compared with the first: under 80% of its colored pixels is color lost. It needs
an unlocked screen with the window in front, and exits 2 when the run says
nothing. As for the scroll bench, macOS may ask for Screen Recording permission
for the pictures.

Measured 2026-12-13 on a Mac mini M4 (macOS 27.0.1, a 5K display at 120 Hz),
load average 10 to 20:

| Build | File | Captures | Different pictures | With rows missing color |
|---|---|---|---|---|
| `main` before (52e8d51) | note, 260 lines | 2,460 | 55 | 11, all 31 rows |
| `main` before (52e8d51) | `.ts`, 26,000 lines | 2,323 | 51 | 14, all 31 rows |
| This fix | note, 260 lines | 2,222 | 69 | 0 |
| This fix | `.ts`, 26,000 lines | 2,206 | 65 | 0 |

It does not type new lines, switch themes, scroll or use vim mode.

## Scrolling

The target is 120 Hz: a p95 frame gap of at most 8.6 ms and at most 1% of
frames late, in every scrolled view.

### How to measure

```sh
bun scripts/scroll-bench/run.ts --check            # package, measure all views in both themes, fail over budget
bun scripts/scroll-bench/run.ts --views ts,tree --themes dark --runs 1
bun scripts/scroll-bench/run.ts --app <Comonad.app> # measure another build, to compare
```

It needs macOS and a display (it exits with "skipped" elsewhere, so headless runs
are not affected). It is a script rather than an `nsh test`, because a test can
neither send trackpad events nor read the packaged app's frames. Results,
screenshots from the window server and, with `--sample`, a `sample` profile of
each scroll go to `--out`.

- `run.ts` packages the release app, generates the fixtures at scale
  (`fixtures.ts`) and launches the app once per view and theme with its own
  `HOME`, so your settings and history are neither read nor written.
- `probe.m` is injected with `DYLD_INSERT_LIBRARIES` (the package is ad-hoc
  signed, so no Accessibility permission is involved). It posts CGEvent scroll
  events to the app: four flicks, each a finger gesture and then momentum, at
  120 events a second. Events need a real timestamp, or nsh sees no release
  velocity and never coasts. nsh coasts with its own physics and ignores the
  system's momentum events.
- Each view runs three times (`--runs`) and the run with the median p95 turn is
  reported. A run waits until the 1-minute load average is under 4, and after 30
  minutes of waiting in all (`--max-wait`) the bench refuses with exit status 2.
  `--max-load` raises the limit to profile on a busy machine; do not record
  those numbers.
- Every turn over 16 ms is listed with its CPU time. A long turn with little CPU
  time was waiting (preempted or blocked), not working.
- A frame gap is the time between `CADisplayLink` callbacks on the main thread;
  a gap over one refresh interval (plus 0.1 ms of timestamp jitter) is late. "Turn" is one main run loop turn, and "main
  CPU" is the main thread's CPU time over the whole scroll, which a busy machine
  stretches far less than wall-clock times.
- `control.m`, a plain empty scroll view, is the known-smooth case. `--check`
  always measures it first and holds it to the same frame budget.
- A run is refused as inconclusive (exit status 2) when the screen is locked,
  the window is not key and visible before and after a scroll, or the control
  did not scroll or misses its budget. Leave the machine alone while it runs.
- A view fails when one more flick after the measured ones does not change the
  picture under the pointer, or when the clicks and keys that lead to it did not
  change the picture there. The window needs Screen Recording permission for
  these pictures. The click positions are fixed points: if the toolbar changes,
  these checks fail until `run.ts` follows.
- Budgets are in `budgets.json`, with their headroom. With other builds running
  (load average 16 and up) the same build measured anywhere from 0% to 78% late.

### What these numbers do and do not cover

**There is no valid foreground measurement yet, so 120 Hz is not verified.** The
numbers below were measured 2026-12-12 on a Mac mini M4, a 120 Hz display at 2x,
load average about 3, one run per view, **with the screen locked** and by an
earlier probe that told the app it was in front. Nothing was composited on
glass: a frame lost in the window server or the GPU does not show. They also
counted a frame as late only over 1.5 refreshes, not one. They are good for
comparing before and after the fixes, and nothing more. The current script
refuses to run like that; run `--check` on an unlocked screen to replace them.
1x was not measured: there is no 1x display on this machine.

Scrolled: 26,000-line TypeScript and Rust files (giallo and folding on), the
TypeScript file with 50 annotations and their blocks, a 5,000-line Markdown note
rendered and in the source and preview split, unified and side-by-side diffs of
a 5,000-line file with 200 hunks, a tree of 20,000 files in one folder, Quick
Open over 100,000 paths (it lists the top 50) and the Changes sidebar with 500
files.

### Results

Measured on 2026-12-13 with T-0076's fixes: `run.ts --check`, 120 Hz, 2x, screen
unlocked and the window in front, load average under 4. Each row is the median
of three runs (the run whose p95 work per turn is the median). Gaps between
frames in ms; late is the share of frame gaps over one refresh interval; the
longest turn is the median run's slowest main-thread turn. The diff and Changes
rows were measured again after merging the redesigned Changes panel (load
average 3.2); the others predate that merge.

| View | Theme | Gap p50 / p95 / max | Late | Longest turn | Main CPU ms |
| --- | --- | --- | --- | --- | --- |
| control | none | 8.3 / 8.3 / 16.7 | 0.18% | 7.8 | 229 |
| ts | Paper light | 8.3 / 8.3 / 18.7 | 0.35% | 13.4 | 740 |
| ts | Night dark | 8.3 / 8.3 / 21.8 | 0.53% | 14.9 | 756 |
| rust | Paper light | 8.3 / 8.3 / 20.4 | 0.53% | 13.6 | 737 |
| rust | Night dark | 8.3 / 8.3 / 17.5 | 0.53% | 12.1 | 728 |
| annotated | Paper light | 8.3 / 8.3 / 19.4 | 1.24% | 13.0 | 793 |
| annotated | Night dark | 8.3 / 8.3 / 18.5 | 0.71% | 12.9 | 706 |
| markdown | Paper light | 8.3 / 8.3 / 16.7 | 0.35% | 9.3 | 603 |
| markdown | Night dark | 8.3 / 8.3 / 17.0 | 0.18% | 10.9 | 604 |
| markdown-split | Paper light | 8.3 / 8.3 / 22.0 | 1.60% | 16.0 | 824 |
| markdown-split | Night dark | 8.3 / 8.3 / 22.5 | 2.33% | 16.7 | 859 |
| diff-unified | Paper light | 8.3 / 8.3 / 8.4 | 0.00% | 5.1 | 567 |
| diff-unified | Night dark | 8.3 / 8.3 / 19.8 | 0.35% | 19.2 | 644 |
| diff-side-by-side | Paper light | 8.3 / 8.3 / 8.4 | 0.00% | 7.4 | 814 |
| diff-side-by-side | Night dark | 8.3 / 8.3 / 8.4 | 0.00% | 7.7 | 715 |
| tree | Paper light | 8.3 / 8.3 / 8.3 | 0.00% | 9.5 | 1331 |
| tree | Night dark | 8.3 / 8.3 / 8.3 | 0.00% | 7.9 | 1265 |
| quick-open | Paper light | 8.3 / 8.3 / 16.7 | 0.17% | 9.5 | 718 |
| quick-open | Night dark | 8.3 / 8.3 / 8.3 | 0.00% | 6.3 | 665 |
| changes | Paper light | 8.3 / 8.3 / 8.4 | 0.00% | 3.6 | 224 |
| changes | Night dark | 8.3 / 8.3 / 8.4 | 0.00% | 5.4 | 297 |

Over the budget of 1% late frames: the annotated view in Paper light (1.24%) and
the source and preview split (1.60% and 2.33%). The dark unified diff's median
run had one 19.2 ms turn.

Against the run before these fixes (load average 19), the annotated view's
longest turn fell from 123 ms to 13 ms and its late frames from 6.25% to 1.24%;
rendered Markdown fell from 24 ms to 11 ms, and the dark Rust file from 21.5 ms
to 12 ms. The source and preview split's longest turns still reach 16.7 ms
(16-26 ms turns in single runs).

### nsh 0.11.1: no valid measurement yet

The table above was measured before the move to nsh 0.11.1 and has not been
replaced. On 2026-12-28 the screen was locked whenever the machine was quiet,
and the one `--check` attempt with it unlocked was refused because the bench
window was not in front.

The figures below are **not reliable and are not budget numbers**. They come
from a local copy of the bench with its locked-screen and foreground checks
removed (nsh 0.11.1, the same Mac mini M4, three runs, each started with a load
average under 4, 4.2 at the end). Nothing was shown on the display.

| View | Theme | Late, the three runs | Late, median run by turn p95 |
| --- | --- | --- | --- |
| control | none | 0.00–0.00% | 0.00% |
| ts | Paper light | 0.00–0.17% | 0.17% |
| ts | Night dark | 0.00–0.17% | 0.00% |
| rust | Paper light | 0.00–0.35% | 0.35% |
| rust | Night dark | 0.17–1.42% | 0.17% |
| annotated | Paper light | 0.00–0.53% | 0.35% |
| annotated | Night dark | 0.00–0.53% | 0.53% |
| markdown | Paper light | 0.00–0.00% | 0.00% |
| markdown | Night dark | 0.00–0.00% | 0.00% |
| markdown-split | Paper light | 1.06–1.95% | 1.06% |
| markdown-split | Night dark | 0.53–0.70% | 0.53% |
| diff-unified | Paper light | 0.00–0.35% | 0.00% |
| diff-unified | Night dark | 0.17–0.35% | 0.17% |
| diff-side-by-side | Paper light | 0.17–0.53% | 0.52% |
| diff-side-by-side | Night dark | 0.17–1.06% | 1.06% |
| tree | Paper light | 0.00–0.17% | 0.00% |
| tree | Night dark | 0.00–0.00% | 0.00% |
| quick-open | Paper light | 0.00–0.00% | 0.00% |
| quick-open | Night dark | 0.00–0.00% | 0.00% |
| changes | Paper light | 0.00–0.00% | 0.00% |
| changes | Night dark | 0.00–0.00% | 0.00% |

They suggest, without showing it, that the annotated view is now within the
budget and that the split in Paper light may not be. The side-by-side diff in
Night dark, at 0.00% in the table above, also read over 1% here (1.06%), so it
needs checking in the valid run.

One valid run exists for part of the views (2026-12-28 19:52, nsh 0.11.1, 120 Hz,
2x, window in front, load average 3.3). The control: 0.00% late, 403 ms main CPU.
The split: 2.33% late and 1,030 ms in Paper light, 1.24% and 929 ms in Night dark,
so **the split is over budget**. The annotated view in Paper light was within it
(0.17%, 642 ms).

To replace the figures above, leave the screen unlocked and untouched and run
`bun scripts/scroll-bench/run.ts --check`.

### Why the split is over budget

Found 2026-12-29 on nsh 0.11.1, not fixed: **the preview's mounted views are
walked on every frame the source scrolls**, and nsh decides how many are mounted
and how they are walked (`docs/nsh-issues/mounted-views-scroll-cost.md`).

A throwaway copy of the bench measured it with the screen locked, so nothing was
composited and these are **not budget numbers**. It counted the main thread's CPU
instructions over a scroll, which vary far less with load and clock speed than
CPU time does. Paper light, medians of six interleaved runs of the split:

| Split | `NSView`s | Instructions | Late |
| --- | --- | --- | --- |
| as it is | 1,385 | 2,120 M | 0.97% |
| preview never following the source | 1,405 | 1,800 M (1,506–2,702) | 1.69% |
| preview pane with no rows | 770 | 1,413 M (1,399–1,470) | 0.00% |

- The preview's list keeps a screen of rows mounted above and below the view (up
  to 1,000 pt each side), about 620 views in all. A preview that does not move
  costs about as much as one that follows, so the sync is not the cause. Neither
  is Markdown splitting or highlighting: no such work showed in the main thread's
  slow turns.
- Sampled stacks, split against empty preview: the extra time is in walks that
  visit mounted views. The largest are nsh's pass over views that are not drawn
  yet because they are out of sight (`Mounter::revisit`, run after anything
  moves) and AppKit's `_buildLayerTree`; then layout, tracking areas and layer
  draws.
- The layer draws are not a sign of it: the plain TypeScript view made about as
  many (483 to 581) as the split (about 500 to 550). The control makes none
  because it is a bare `NSScrollView`.
- Removing the code blocks' buttons and the preview's own scroll bars, as an
  experiment, took away 44 views and changed nothing measurable (six runs each,
  1,995 M before, 1,960 M after).

#### Emptying off-screen preview rows: tried, not kept

A throwaway build let a preview row far from the block at the top keep only its
measured height, and built it again as it came near. Same bench copy, screen
locked, Paper light, medians of eight interleaved runs:

| Split | `NSView`s | Instructions | CPU | Late |
| --- | --- | --- | --- | --- |
| as it is | 1,388 | 1,922 M | 595 ms | 0.97% |
| rows kept from 3 blocks above to 12 below | 1,098 | 1,808 M | 487 ms | 1.06% |
| rows kept from 1 block above to 8 below | 1,034 | 1,658 M | 488 ms | 1.51% |
| every row empty (the bound, not usable) | 905 | 1,526 M | 477 ms | 0.53% |
| preview pane with no rows | 767 | 1,437 M | 395 ms | 0.09% |

The narrower range saved 14% of the instructions and had more late frames than
the unchanged split, in these runs. A row built again also starts over: a code
block is uncolored until it is highlighted again, its own scroll offsets are
lost, and text selected in it is gone. That changes what the reader sees for no
shown gain in late frames, so the app keeps its rows.

### What was wrong

- **Diff gutter.** Its line numbers were new objects every four lines of scroll,
  and `Each` keeps rows by identity, so all visible numbers were made again.
  Keyed by line, only the numbers that come into view are made: main-thread CPU
  for a unified diff's scroll fell by a fifth to a half.
- **Side-by-side diff.** A late report from the following pane could be taken as
  the reader's, pulling the leading pane back, which moved the follower again:
  the panes then swapped two offsets for good, with nobody scrolling. The pane
  the reader scrolls now keeps the lead for 150 ms (`src/diff/scrollEcho.ts`).

- **Colors during a flick.** The code view and the diff asked which lines were
  in view 40 ms after the last scroll event, so a flick past the 40 colored
  lines on each side showed plain text until it stopped. The range is now asked
  every 8 lines of a scroll, and a new window (80 lines on each side) is taken
  when the view comes within 40 lines of an end of the colored one
  (`src/code/highlightWindow.ts`).
- **Annotated file.** Each new window of colors compared every run with every
  suggested deletion and allocated for each pair: 22.9 ms for 4,000 runs and 17
  deletions in `nsh test`. Runs on lines no deletion touches now pass through:
  2.1 ms for 4,000 runs and 100 deletions (`src/code/annotatedStyles.test.ts`,
  budget 16 ms).
- **Changes sidebar.** Its 500 rows were all children of one scroll view. It is
  now nsh's virtualized `List`.

A frame-time fault has not been traced to nsh itself. Naming where a turn's time
goes inside the runner is not possible with nsh 0.9.0 or 0.10.0: see
`docs/nsh-issues/release-runner-symbols.md`.

### Turns over 16 ms seen on a busy machine

2026-12-12, unlocked, load average 16 to 40, so these are not budget numbers:

- Annotated, markdown, Rust, TypeScript and Quick Open: the runs made at load
  15 to 20 had no turn over 16 ms (worst 14.2 ms, the dark annotated view). The
  123 ms turn once seen in the annotated view did not come back; its cause is not
  known. nsh renders an annotation's block only as it comes into view, so the
  blocks are not built all at once.
- Changes (before it was virtualized): turns up to 397 ms of wall time used at
  most 35 ms of CPU.
- Side-by-side diff: the one view with many turns over 16 ms of CPU (up to 73 ms
  in a light run while the load rose), and the most main-thread CPU (1.3 to 1.6 s
  a scroll). Not fixed. Moving the gutters and separators by `translate` instead
  of `top` was tried and dropped: two gutter and find tests in
  `src/diff/Diff.test.tsx` then failed. On the quiet machine above, its longest
  turn is under 8 ms.

The 20-25 fps reading of the diff's `nsh test --fps` run above is not comparable:
the test agent drove that scroll, at its own pace and not as a trackpad does (see
`docs/nsh-spike-report.md`). The same view driven by trackpad events is in the
table.
