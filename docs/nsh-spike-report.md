# Spike report: can nsh carry Comonad's annotation layer?

> Copied from branch `spike/nsh` (`spike/REPORT.md`). The spike's code and screenshots are on that branch only: read a file with `git show spike/nsh:spike/<file>`. It is throwaway code, a reference and not a base to build on.

**Answer: yes.** Each of the eight points was seen working in a real macOS window. Code, diff, anchoring, disk sync and
speed work with nsh's own APIs. Markdown works only with a workaround: the app splits the source into blocks itself.
Mermaid also needs a workaround: it is drawn in a WebView. **Recommendation: nsh** (see the end).

- nsh 0.9.0 (24aaed6), TSX template, macOS on a Mac mini with a 120 Hz display.
- Evidence comes from `nsh test` (headless) and `nsh test --target macos` (real AppKit windows, real input from the test
  agent, screenshots in `shots/`). Both runs ended **7 tests: 7 passed, 0 failed**. Headless runs draw nothing, so
  screenshots come only from the macOS runs.
- Fixtures: `fixtures/anyhow_lib.rs` (a real 728-line Rust file from the anyhow crate) and `fixtures/doc.md` (a
  heading, a paragraph, a table, a code block, a list and a Mermaid block). `fixtures/make-repo.sh` builds a git repo
  with uncommitted changes. `fixtures/make-big.sh` copies a real 26,453-line Rust file (x11rb `xproto.rs`).

To reproduce:

```sh
cd spike
./fixtures/make-repo.sh && ./fixtures/make-big.sh && cp fixtures/anyhow_lib.rs fixtures/doc.md fixtures/work/
nsh test                                                       # headless
SPIKE_CODE=$PWD/fixtures/work/big.rs nsh test --target macos   # real windows, writes shots/
```

The test files use absolute paths under `/Users/hai/Code/comonad-spike/spike`, and so does the `fs.write` grant in
`nsh.json`. On another checkout, change those paths first.

## Results

| # | Point | Result | Evidence |
|---|---|---|---|
| 1 | Code, comment | **Works** | `src/App.test.tsx`; `shots/1-2-code-annotations.png`; the test checks that the file's bytes and mtime did not change |
| 2 | Code, suggestions | **Works**, with caveats on insertions | same test and screenshot |
| 3 | Anchoring | **Works** (the app does it) | `src/files/Sync.test.tsx`; `shots/3-before.png`, `3-after.png`; a real shell edit: `shots/3-shell-edit.png` |
| 4 | Diff | **Works** | `src/diff/Diff.test.tsx`; `shots/4-diff-patch.png`, `4-diff-texts.png` |
| 5 | Markdown | **Works with a workaround** | `Md.test.tsx` (4 of 4 selections mapped correctly); `shots/5-md.png`, `5-md-after-edit.png`; `SelProbe.test.tsx`, `shots/5-selprobe.png` |
| 6 | Disk sync | **Works** (polling `stat`) | `src/files/Sync.test.tsx`: reload 63–288 ms after the write; `sed` from a shell: about 216 ms |
| 7 | Feel | **Fast** | packaged app, start to code on screen: median 142 ms (728 lines) and 158 ms (26k lines); 26k-line scroll: 120 fps, 0% dropped frames |
| 8 | Mermaid / git in the sandbox | **Mermaid works with a workaround**; **git works** | `Md.test.tsx` mermaid test, `shots/8-mermaid.png`; `src/diff/Diff.test.tsx` logs `ls refused with ERR_ACCESS_DENIED` |

### 1. Code, comment: works

- **API used:** `<Editor value readOnly decorations blocks renderBlock onSelectionChange>` in `CodePane.tsx`.
- **The highlight** is a decoration with `class: "bg-yellow-300/50"`.
- **The gutter mark** is the decoration's `gutter: { class: "bg-yellow-500" }`. The decoration also gets an
  `overviewRuler` mark, which nobody asked for but which shows where comments sit in a long file.
- **The comment box** is a block (`blocks` + `renderBlock`) under the last line of the range. The comment draft is a
  block too, holding an `Input` and Save / Cancel buttons. Presses inside a block go to the block's own content, so the
  form works inside the editor.
- **The file on disk does not change:** the test compares the file's bytes and its `mtimeMs` before and after.
- **How a comment starts:** the test selects text with `editor.setSelections` (through a small "l:c-l:c" input),
  because a drag cannot aim at exact characters (see the rough edges). `onSelectionChange` then reports the selection
  the way a mouse selection would.
- **Not tried:** an `Overlay` anchored to `rangeBounds()`. Blocks were enough, and they scroll with the text, which an
  overlay does not do by itself.

### 2. Code, suggestions: works, with caveats on insertions

- **Suggested deletion:** a decoration with `class: "line-through text-red-600 bg-red-500/15"` and a red gutter mark.
- **Suggested insertion, one line:** a `label` decoration on the last character of the anchor. The label shows that
  character followed by the inserted text, on a green chip. The inserted text is not part of the document: copy,
  search and undo ignore it. Caveats:
  - A label needs a non-empty range on one line, so an insertion at the start of an empty line needs a block instead.
  - While the editor has focus and the caret touches the range, the label goes away and the real text shows. This is
    built in, and for a read-only viewer it is probably acceptable.
- **Suggested insertion, several lines:** a green block under the anchor line (`renderBlock`), drawn by the app. It is
  not selectable code.
- No API for "ghost text in the middle of a line" was found besides `label` and inline completions. Inline
  completions follow the caret, so they do not fit.

### 3. Anchoring: works (the app does it)

- **What nsh gives:** the Editor moves decorations and blocks along with edits typed in the editor. A reload is
  different: it replaces the whole `value`. So the app re-anchors annotations itself (`src/annotations/anchor.ts` → `reanchor`).
- **How `reanchor` works:**
  1. Each annotation keeps its quoted text plus up to 32 characters of context on each side.
  2. On reload, every occurrence of the quote in the new text is a candidate.
  3. The candidate whose context matches best wins; ties go to the one nearest the old place.
  4. If the quote no longer appears, the annotation is stale. It moves to a "STALE" bar above the editor instead of
     being drawn in the text.
- **Verified in `src/files/Sync.test.tsx`, headless and on macOS:**
  - Five lines inserted at the top and `mod error;` removed: the comment moves from line 253 to 258, the insertion
    from 258 to 262, and the deletion becomes stale.
  - A second copy of the quoted lines added near the top of the file: the comment stays on the original place, chosen
    by its context.
- **Verified with a real shell edit:** `nsh run src/App.tsx`, annotations added through `nsh test --attach`, then
  `sed -i` on the file. The comment moved from line 253 to 255 and the deletion became stale
  (`shots/3-shell-edit.png`).

### 4. Diff: works

- **Getting the diff:** `process.run("git", ["-C", repo, "diff"])` takes 44–63 ms, and its output goes into
  `<DiffView patch>`.
- **Comments:** `annotations` + `renderAnnotation` draw a comment card under a line. `renderAddAnnotation` is the "+"
  control next to the hovered line. The macOS test hovers a line, presses "+", types and saves, and the card appears
  (`shots/4-diff-patch.png`).
- **Line numbering in patch mode:** a `DiffAnnotation.line` is the line's index in the **patch's** text for that side,
  not its line number in the file. The file's line number is available only as `number` in `onLineNumberPress`. To
  store comments by file line, the app has to map through the hunks itself.
- **Two-text mode avoids that:** `git show HEAD:path` as `oldValue` and the working file as `newValue`. There, the index
  equals the file line, so this mode fits "what changed since the last commit" better.
- **Hidden comments:** an annotation on an unchanged line that sits in a collapsed run is hidden until the run is
  expanded. `4-diff-texts.png` shows two-text mode with the comment on line 10 hidden. The app would need to call
  `expand` for lines that carry comments.

### 5. Markdown: works with a workaround

**What `TextView` gives on its own**

- A `selectable` TextView reports `{ text, start }`. `start` counts UTF-16 units in the view's whole text.
- It gives no link from rendered text back to the Markdown source, and nothing to highlight a range.
- `start` does not match the offsets of `TextView.plainText(...)`. It was 2 units off in `doc.md` and 10 units off
  in the probe document. Mapping a selection by offset alone is therefore fragile. Searching for the selected text near
  `start` fixes the offset, but only down to the block level.

**The workaround that was built, and the least bad of those tried (`MdPane.tsx`)**

1. Split the source into top-level blocks in the app (`splitMarkdown` in `anchor.ts`): fenced code, tables, lists,
   headings, paragraphs. Each block gets the key `L<startLine>`.
2. Show each block as a row of a `List`, rendered by its own `TextView`, all inside one `<View selectable>`. Selection
   still runs across blocks as one.
3. The selection event then gives `anchor` and `focus` as `{ key, offset }`, so the exact source block of each end is
   known. Inside a block, the line is found by:
   - code blocks and tables: counting line breaks in the rendered text, which is exact;
   - prose: finding the rendered words in the source lines.
4. Result: 4 of 4 test selections mapped to the right source lines. The four were a paragraph into a table, a table
   cell, a code block into a list, and a list item. For example, `"100ms" anchor=L7+52 → source line 11`.

**Showing annotations in the rendered view**

- Each block's `document` is rebuilt with an inline `highlight` node around the quoted text. This works in a heading,
  a table cell and a list item.
- A comment card is a separate view under the block, inside the List row.
- **Cost:** to highlight inside a code block you must set its `content`, and that turns off the block's syntax
  highlighting. Compare `shots/5-md.png` with `shots/8-mermaid.png`.
- A quote that crosses inline nodes (for example, part bold and part plain) gets its card but no highlight.

**Re-anchoring after a source edit:** by the quoted text, as in point 3. With three lines added at the top, every note
moved down by three lines (`shots/5-md-after-edit.png`).

**Not tried: the better Rust route.** A Rust `MarkdownPlugin` receives markdown-rs syntax-tree nodes with offsets into
the source (`ParseContext::source`). It could put source positions on every node, which would replace the hand-written
splitter. The cost is the mixed TSX + Rust template and Rust build times.

**Selection in the test agent (affects how this point was verified)**

- Mouse drags from the test agent selected text only sometimes, and inside a `Scroll` they never selected anything.
- A click followed by `shift+alt+right` worked every time, inside a `Scroll` and inside a `List` too
  (`SelProbe.test.tsx`). The Markdown test uses that.
- So **selecting with a real mouse inside a scrolled Markdown view was not seen working.** It could not be checked by
  hand because `cliclick` has no Accessibility permission here. **Please check it by hand: about one minute in
  `nsh run`.**

### 6. Disk sync: works (polling `stat`)

- `watchFile` in `CodePane.tsx` calls `fs.stat` every 250 ms and reloads when the mtime or the size changes.
- Measured time from a write to the reload on screen: 63–288 ms across test runs, and about 216 ms for a `sed` from
  a shell.
- The TSX modules have no file-watch API.
- **A Rust-side watcher looks practical from the docs, but it was not built:**
  - The design would be a `#[native_module]` function `on(path, Callback<String>) -> Stop` that runs the `notify`
    crate on a thread and `post`s each change to the callback. TSX receives a function that stops the watch.
  - The cost is switching to the mixed template and building a custom host. The macOS release runner took **3 min 34 s
    (550 s of CPU)** to build here. Dev-host rebuild times were not measured.
  - For a handful of open files, polling is good enough. A watcher matters for the file tree.

### 7. Feel: fast

**Cold start**

- Measured on the packaged app (`nsh package --target macos`, 27 MB `.app`): time from starting the process to the
  editor's first layout (its first `onScroll`), 7 runs each.
  - 728-line file: 110–171 ms, median **142 ms**.
  - 26,453-line file: 148–169 ms, median **158 ms**.
- The disk cache was warm; a run with an empty cache needs `sudo purge` and was not done.
- In the dev host, `nsh test --target macos`'s `open()` until the app is quiet took about 530 ms.

**Scrolling the 26,453-line file**

- Method: `editor.setScrollOffset` called from JS on every animation frame, 600 pt per frame (about 30 lines), for
  3 seconds. This drives the scroll through JS every frame, which is harder than a native trackpad scroll.
- Result: 357 frames at **120 Hz**. Frame gaps: p50 8.3 ms, p95 8.6 ms, max 16.9 ms. The perf monitor reported
  **0% dropped frames**.
- Memory: about **210 MB** for that file.
- Syntax highlighting was intact at line 11,000 (`shots/7-big.png`).

### 8. Mermaid and git under the sandbox

**Mermaid: works with a workaround**

- `extensions: [{ name: "mermaid", language: "mermaid" }]` turns ` ```mermaid ` blocks into custom nodes.
  `renderCustom` draws each one as a `WebView` whose `html` loads mermaid.js and posts its height back.
- The diagram renders (`shots/8-mermaid.png`). It needs the `"webview": { "hosts": [] }` capability.
- mermaid.js comes from jsDelivr, so this needs the network. Offline, the app would have to inline about 3 MB of
  mermaid into the HTML.
- The WebView's height comes from a message the page posts after rendering; that sizing was not tuned.

**git under the sandbox: works**

- With `"process": { "execute": ["git"] }`, git runs.
- A command that is not granted is refused: `ls` → `ERR_ACCESS_DENIED`.
- The working directory of a child process must be inside an `fs.write` root, or the app's data directory. Headless
  runs have no data directory, so there `cwd` must be given. Running git with `-C` and a `cwd` somewhere else means the
  repository itself does not need a write grant.

## Surprises, bugs and rough edges in nsh 0.9.0

1. **Capabilities do not behave as documented.**
   - With no `"capabilities"` in `nsh.json`, headless tests refused `fs` calls with `ERR_ACCESS_DENIED`. The docs say
     such an app may do everything.
   - Once capabilities are declared, `<Window>` also needs a `windows` grant.
   - A relative `fs.write` root (`"fixtures/work"`) granted nothing in tests, though the docs say relative roots are
     resolved from the app's directory. An absolute root worked, and `nsh check` warns that it grants nothing on
     Windows.
   - For Comonad, expect to grant `read: ["/"]` or `${homeDir}`.
2. **Tests run in parallel and share the app's grants.** Test files run at the same time, so two of them editing one
   fixture file raced; each test now uses its own copy. The test engine has the app's `fs` grants but cannot start
   processes (`ERR_FEATURE_UNAVAILABLE_ON_PLATFORM`).
3. **Selecting text in tests is unreliable.**
   - Selectors match a whole `Text`, so a drag cannot aim at a word.
   - Mouse drags from the test agent seldom selected anything, and never inside a `Scroll`.
   - The macOS agent rejects `drag`'s `hold` option.
   - Keyboard selection (`shift+alt+right`) is the reliable way.
4. **`TextViewSelectionEvent.start` does not match `TextView.plainText` offsets**: 2 units off in one document, 10 in
   another.
5. **Setting a code block's `content` drops its syntax highlighting.** Highlighting annotated code inside Markdown
   would need `renderCodeBlock` with the app's own highlighter, or a Rust `CodeHighlighter`.
6. **`DiffView` annotation lines are indexes into the patch, not file lines**, and annotations on collapsed lines are
   hidden until the lines are expanded.
7. **`nsh package` compiled Rust.** `nsh package --target macos` compiled the release runner from source with cargo,
   taking 3 min 34 s. Its help says it packages "from the prebuilt runtime (no Rust needed)". Plan on CI having Rust.
8. **Text can be invisible in dark mode.** Plain `<Text>` inside `<Button>` drew dark on a dark background
   (`shots/1-2-code-annotations.png`, top bar). Set `text-foreground` explicitly.
9. **After a reload, the editor's selection keeps its old line and column** instead of following the text. The
   decorations are right only because the app recomputes them.
10. **`app.scroll` is not a performance measurement.** It moves 10 pt per frame: 20,000 pt took 9.6 s. The
    scrolling numbers above come from the `setScrollOffset` bench instead.

## Recommendation: nsh

**Why nsh**

- The two hardest parts, decorations and blocks in a read-only code view and comments in a diff, are built into
  `Editor` and `DiffView` and worked on the first try.
- Startup (about 150 ms to code on screen) and scrolling (120 fps on 26k lines) suit an app that should "open
  instantly".
- Every point in the spike ended up working, seen in a real window. No point needed a fork of nsh or a native rewrite.

**What choosing nsh costs**

- **Markdown annotation is the app's own work.** It needs a block splitter, or a Rust `MarkdownPlugin` for exact
  source positions. It also needs a document rewrite for highlights, and its own code highlighting where a code block
  is annotated. Rough estimate: a few days for a solid version, longer if it goes through Rust.
- **Rust in the build.** A Rust-side file watcher, the Markdown plugin and release packaging all bring Rust into the
  build, with builds of minutes.
- **Testing text selection.** Tests have to drive selection with the keyboard, and mouse selection needs manual QA.
- **Platform 0.9.0.** This spike found several places where behavior and docs disagree (items 1, 4 and 7 above).
  Expect API changes and some time reading nsh's source.
- **Unverified here:** Windows and Linux; mouse selection in a `Scroll`; start time with an empty disk cache; whether
  about 210 MB for a 26k-line file is acceptable.

**What Tauri would change (not measured in this spike)**

- In Tauri the whole UI is a DOM, so Markdown annotations would use DOM ranges and a Markdown parser that keeps source
  positions (remark or markdown-it). That is easier than the List workaround.
- Code and diff views would come from libraries such as CodeMirror 6, with decorations, widgets and a merge view.
- In exchange, Comonad would give up nsh's native views and the startup and scrolling numbers above. The equivalent
  Tauri numbers were not measured, so this report draws no conclusion about Tauri's speed.

**Before committing, test two things not seen working yet**

1. Real mouse selection in a scrolled Markdown view.
2. One Windows or Linux run of these tests.
