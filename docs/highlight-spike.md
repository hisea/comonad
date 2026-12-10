# Spike: a theme-following highlighter

**Answer: giallo is the better fit for Comonad; arborium is a credible second, but its bundle and
memory cost are much higher and its Zed mapping is less exact. Patching nsh-base would remove the
extra dependency, but it is a fork-sized decision and does not fit "keep it light" as well as a
native highlighter that the app calls.** Code is behind `experimental.highlighter` (`nsh` default,
`giallo`, `arborium`) in `src/app/settings.ts`; main keeps nsh's colors.

- nsh 0.9.0, `nsh check` / `nsh test` (headless) and `nsh test --target macos` on an Apple-silicon Mac.
- Code: `ext/comonad-native/src/highlight.rs` (native API), `src/code/highlight.ts` (runs to
  `EditorDecoration`s), `src/code/CodeView.tsx` (code view), `src/markdown/HighlightedCodeBlock.tsx` and
  `src/markdown/MarkdownView.tsx` (rendered Markdown code blocks), `src/app/settings.ts`.
- Tests: `src/code/Highlight.test.tsx`, plus native unit tests in `highlight.rs`.
- Fixtures: `fixtures/highlight/showcase.*` for the nine languages below.

## What was built

The native module parses off the engine thread:

```text
Highlight.begin(session, engine, path, text) -> { language, lines, parseMs, styles, runCount, ... }
Highlight.slice(session, startLine, endLine)  -> { runs: [{ line, start, end, style }] }
Highlight.finish(session)
```

A run is line-local and uses **UTF-16 columns**, so it maps directly to `EditorDecoration.range`.
`styles` holds both appearances at once: `{ light, dark, bold, italic, underline, strikethrough }`.
The app asks for the visible lines plus 40 and turns each run into

```ts
{ range: { start: { line, column: start }, end: { line, column: end } },
  style: { color: dark ? style.dark : style.light, fontStyle, fontWeight, textDecorationLine } }
```

Only visible ranges cross into QuickJS; the Rust session keeps the whole parse. `CodeView` still
passes `language={basename}` for editing, but sets `highlighting={highlighter() === "nsh"}`. In
`nsh` mode nothing changes at all. On a 26,000-line file the text still appears at today's time
because the parse is on a blocking thread and the first frame is plain; colors arrive when
`Highlight.begin` resolves. Scrolls ask for new slices; edits start a new parse after an 80 ms
debounce.

## 1. Quality on real files

Screenshots are in `docs/shots/highlight/`. Each image is a three-panel comparison: nsh, giallo,
arborium, with light and dark versions for each language.

| Language | Light | Dark |
|---|---|---|
| TSX | `docs/shots/highlight/tsx-light.png` | `docs/shots/highlight/tsx-dark.png` |
| TypeScript | `docs/shots/highlight/typescript-light.png` | `docs/shots/highlight/typescript-dark.png` |
| Rust | `docs/shots/highlight/rust-light.png` | `docs/shots/highlight/rust-dark.png` |
| Python | `docs/shots/highlight/python-light.png` | `docs/shots/highlight/python-dark.png` |
| Go | `docs/shots/highlight/go-light.png` | `docs/shots/highlight/go-dark.png` |
| JSON | `docs/shots/highlight/json-light.png` | `docs/shots/highlight/json-dark.png` |
| YAML | `docs/shots/highlight/yaml-light.png` | `docs/shots/highlight/yaml-dark.png` |
| Markdown (source) | `docs/shots/highlight/markdown-light.png` | `docs/shots/highlight/markdown-dark.png` |
| Shell | `docs/shots/highlight/shell-light.png` | `docs/shots/highlight/shell-dark.png` |

What the comparison shows:

- **Giallo** is the only one of the three that looks like a real editor theme. It separates
  keywords, types, functions, methods, properties, strings, escapes, numbers, constants, tags,
  attributes and comments the way VS Code does. The Rust fixture shows `pub`, `struct`, `impl`,
  `fn`, types, lifetimes, attributes and doc comments distinctly; TSX shows tags, attributes,
  component names and JSX text; YAML and JSON show keys, strings, numbers and booleans.
- **Arborium** is noticeably coarser than giallo on the same files. It is still much better than
  nsh: tree-sitter highlights functions, types, properties and parameters in TSX, Rust and Go,
  comments and strings in shell and Python. Its output is closer to Zed than to VS Code, and the
  theme captures it uses (`title`, `emphasis.strong`, `link_uri`, ...) are Zed's vocabulary.
- **nsh** is the 8-kind palette (`comment`, `keyword`, `string`, `number`, `title`, `attr`,
  `built`, `deletion`). It is readable, but it cannot express a theme and many token distinctions
  collapse. The dark screenshots make the difference clearest: giallo/arborium keep their theme
  foreground and token colors; nsh keeps its fixed palette.

Known quality gaps:

- Giallo's built-in grammar set is shiki's (`textmate-grammars-themes`), not VS Code's exact
  extension set. It is close but not always byte-identical to a specific VS Code extension.
- Giallo logs warnings while linking some built-in grammars whose external grammars are absent
  (`source.vue`, `source.js.regexp`, ...). They do not stop highlighting; they are noise in `nsh
test -v` and should be silenced or the grammar set trimmed in the real task.
- Arborium has no bracket/punctuation coloring for some languages where Zed does; its
  `capture_to_slot`-style collapsing is avoided in this prototype (raw captures are looked up in
  the Zed theme by exact name and then by parent), but tree-sitter queries still differ from Zed's.
- Rendered Markdown code blocks are colored by a `renderCodeBlock` prototype
  (`rendered-markdown-giallo-*.png`, `rendered-markdown-arborium-*.png`). Its
  `TextViewCodeBlock.content` (annotations' inline marks) is rendered instead of
  the token colors, so an annotation inside a rendered code block stays visible;
  the source view and the default nsh path are unaffected.

## 2. Speed, memory, size, build time

### First highlight and re-highlight

Fixture: the Rust sample repeated to **32,001 lines**, in a release build of the crate:

```sh
cd ext/comonad-native
HIGHLIGHT_ENGINE=giallo cargo test --release --lib highlight::tests::bench_26k -- --ignored --nocapture
HIGHLIGHT_ENGINE=arborium cargo test --release --lib highlight::tests::bench_26k -- --ignored --nocapture
```

| | Runs | Styles | First highlight | After a one-line edit | RSS after parse |
|---|---:|---:|---:|---:|---:|
| giallo | 99,200 | 6 | **155–178 ms** (median ≈ 170 ms) | **125–214 ms** (full reparse) | **≈ 94 MB** |
| arborium | 196,800 | 10 | **200–235 ms** (median ≈ 215 ms) | **210–300 ms** (full reparse) | **≈ 91 MB** |

Both numbers are for the whole file. Neither re-highlights incrementally: giallo's public API
tokenizes the whole text each call, and the arborium highlighter wrapper starts a new tree-sitter
parse. A one-line edit therefore costs about the same as the first parse. That is acceptable for
the spike because it is off the UI thread, but the real task should cache parser state or parse
from the edit line if it matters.

In the app's dev build (`nsh test`), the same test reports giallo ~200 ms first / ~170 ms edit and
arborium ~650 ms first / ~630 ms edit. The release numbers above are the meaningful ones; the app
ships optimized.

### Opening a file

`src/code/Highlight.test.tsx` opens the real app with each setting and times press → editor text:

| File | nsh | giallo | arborium |
|---|---:|---:|---:|
| `showcase.rs` (20 lines) | 118–145 ms | 112–116 ms | 117–137 ms |
| `big.rs` (32,001 lines) | 142 ms | 133 ms | 133 ms |

The text appears within today's 0.1–0.2 s. Its colors arrive later, off the UI thread; for a
26,000-line file that is the ~170/~215 ms parse above, and for a small file it is a few
milliseconds. Scrolling only calls `Highlight.slice` for the new visible window (a small array of
runs), not `Highlight.begin`; the session and its runs stay in Rust.

### Memory

`ps -o rss=` before/after the 32,001-line parse, from the bench test:

| | Baseline | After parse |
|---|---:|---:|
| giallo | 3,792 KiB | 94,096 KiB |
| arborium | 3,792 KiB | 91,200 KiB |

That is the highlighter's grammar data plus text, runs and styles. The app today reports about
210 MB for the 26k-line spike fixture; both are within that order. The native store is hard capped
at 64 sessions: when full, the oldest is evicted whether it has sliced or not. A fence evicted
before its slice renders plain until it is next mounted. A Markdown fence finishes as soon as it
has copied its runs; the code view keeps its one session until the file changes or closes.

### Binary size added

Measured in a minimal release binary with the same feature set (`/tmp`, not the app):

| | Unstripped | Stripped | Added (stripped) |
|---|---:|---:|---:|
| baseline | 431,616 B | 342,160 B | — |
| + giallo `dump` | 4,882,192 B | 4,157,872 B | **3.64 MiB** |
| + arborium (13 languages) | 10,682,064 B | 10,119,968 B | **9.32 MiB** |

Giallo's `builtin.zst` carries 220+ grammars and 60+ themes (~1.14 MiB compressed); arborium's
selected tree-sitter grammars are larger. Unselected languages are not in either binary.

### Build time added

Fresh release target dirs for the same minimal binary:

| | Clean release build |
|---|---:|
| baseline | 1.1 s |
| + giallo | **19.8 s** |
| + arborium (13 languages) | **11.3 s** |

These are the added compile times on this machine, after the crates are downloaded. In the app
crate, adding both deps took the first `cargo check --lib` to ~25 s; a release build of
`comonad-native` with both took ~1 min 13 s including `nsh-core` and its dependencies.

## 3. Theming, and the other format

### What was loaded

- **Giallo** loaded two real VS Code themes from JSON:
  `vendor/themes/vscode-dark-plus.json` and `vscode-light-plus.json` (official Dark+ and Light+,
  with VS Code's `include` resolved into one file). It uses them as a dual theme, so one parse
  yields both appearances. Giallo's own `builtin()` already includes Dark+ under another name,
  so this verifies loading a theme file as well as using the built-in set.
- **Arborium** loaded `vendor/themes/zed-one.json` (Zed's One Dark and One Light) and reads the
  `syntax` object directly. It is a real Zed theme, not a hand-made palette. `arborium-theme`'s
  built-in themes are Helix-TOML, not Zed JSON; this prototype parses Zed JSON itself.

### Giallo: VS Code theme

A VS Code theme is exactly what giallo compiles (`tokenColors` with TextMate selectors,
`colors.editor.foreground/background`, `fontStyle`). The app's mapping is the theme's own: the
range gets the `foreground` and font style giallo resolved for its scope stack. There is no
Comonad token table in between.

Caveats:

- `RawTheme` does **not** follow `include`; VS Code's own Dark+ includes `dark_vs.json`. The
  vendored files resolve that at fetch time. A theme a user chooses may use `include`, so the real
  task needs a small resolver.
- Giallo's built-in grammar set is shiki's, not the user's installed VS Code extensions. A theme
  can only style scopes the grammar emits.
- Giallo adds backgrounds only if we ask; the prototype uses foreground + font style and leaves
  backgrounds to Comonad's own editor. That is usually what a reading app wants.

### Arborium: Zed theme

Zed's `style.syntax` keys are close to tree-sitter capture names, so the prototype resolves a raw
capture by exact key, then by parent, then by a few Markdown aliases, then the theme's `text`
color:

| Arborium capture (from tree-sitter) | Zed key used | Notes |
|---|---|---|
| `keyword`, `keyword.*` | `keyword`, then `keyword.modifier` / `keyword.preproc` | exact where Zed has it |
| `function`, `function.*`, `method` | `function`, `function.call`, `function.method` | exact / parent |
| `string`, `string.*`, `escape` | `string`, `string.escape`, `string.regex` | exact / parent |
| `comment`, `comment.documentation` | `comment`, `comment.doc` | exact / parent |
| `type`, `type.*` | `type`, `type.builtin`, `type.class`, ... | exact / parent |
| `variable`, `variable.*`, `parameter` | `variable`, `variable.parameter`, `variable.builtin` | exact / parent |
| `constant`, `boolean`, `number` | `constant`, `boolean`, `number` | exact |
| `operator`, `punctuation.*` | `operator`, `punctuation.*` | exact / parent |
| `property`, `attribute` | `property`, `attribute` | exact |
| `tag`, `tag.*` | `tag`, `tag.attribute`, `tag.delimiter` | exact / parent |
| `namespace`, `module`, `constructor`, `label`, `macro` | same-named Zed keys | exact / parent |
| `markup.heading*`, `text.title` | `title` | alias |
| `markup.bold`, `text.strong` | `emphasis.strong` | alias |
| `markup.italic`, `text.emphasis` | `emphasis` | alias |
| `markup.link*`, `text.uri` | `link_uri` | alias |
| `markup.raw*`, `text.literal` | `text.literal` | alias |
| anything else | `text` | fallback |

The result is faithful for the common keys (keyword, function, string, comment, type, variable,
number, constant, property, tag) and approximate for nested captures and markup. It also drops
styles that Zed can express but this prototype does not read (`font_weight` is turned into bold,
`font_style` into italic/underline/strikethrough; nothing else). The default text color is the
theme's `syntax.text`, else `style.editor.foreground`, else `style.text`: One Dark/Light have no
`syntax.text`, so unstyled identifiers and punctuation use the editor foreground (`#acb2be` /
`#242529`), not a hard-coded black or white.

### Using the other format with each

| Direction | What it takes | How faithful |
|---|---|---|
| VS Code theme → arborium | Parse `tokenColors` selectors, compile them into TextMate-scope rules, and map each tree-sitter capture to a representative scope. A selector matcher (including `>` descendants, `-` exclusions and specificity) has to be written or taken from giallo/syntect. | Approximate. Many scopes have no capture equivalent, and grammar scope names differ. |
| Zed theme → giallo | Translate Zed `syntax` keys into TextMate selectors (`keyword.control` → `keyword.control`, `title` → `markup.heading`, ...), generate `tokenColors`, and choose foreground/background from Zed's `style`. | Approximate. Zed's keys are capture categories, not TextMate scopes; aliases and parent selectors leak both ways. |

This is the main theming trade-off: each engine is faithful to its own ecosystem, and neither
reads the other's format without a translator.

## 4. Code view integration

The prototype is in `src/code/CodeView.tsx`:

- The highlighter setting is read from `Storage` (`src/app/settings.ts`). It is defaulted to `nsh`; if the
  setting is absent, the editor is exactly as before.
- In `nsh` mode `highlighting` is left on and no native session is made.
- In giallo/arborium modes the editor keeps its `language` for comments, brackets and
  indentation, but `highlighting={false}` so nsh does not also color.
- A native session is made per file/setting. The visible line range plus 40 lines is decorated;
  `onScroll` updates it after the existing 40 ms debounce. Edits re-parse after 80 ms.
- Above **4 MiB** of UTF-8 text the experimental highlighter does not start: nsh's own colors stay
  on, so a 64 MiB text file cannot trigger a full native parse or retain all its runs. TSX makes a
  cheap UTF-16 pre-check; Rust `begin` checks the exact UTF-8 byte length, so non-ASCII text cannot
  bypass the budget. The 32,001-line spike file is about 1.3 MB and stays under it. Rendered
  Markdown fences use the same budget (the native guard still applies when a fence is non-ASCII).
- Highlight decorations are first in the decoration list, then the app's change decorations, then
  annotation decorations, so annotations still win.
- The editor's `styles.content.color` is set to the theme's text color for the current
  appearance; when there is no parse yet, nsh's own text color stays.
- The default nsh path and all existing tests are untouched.

`src/code/Highlight.test.tsx` checks that the code view's `pub` keyword takes each highlighter's color and
that opening small and 32,001-line files stays under 500 ms. Scrolling was not instrumented for
frame rate in this spike; the work per scroll is one `slice` call over the new window and building
decorations for that window only, and the native parse is never in the scroll path.

## 5. Diff view and rendered Markdown

### Diff view: not prototypeable through the public API

`DiffView` takes `oldValue`/`newValue` (or a patch), `language`, `classes` and `styles`, but no
per-range text decorations. `DiffAnnotation` is only `{ id, side, line }`; it adds a card under a
line, not token styling. Its built-in highlighting is made in
`nsh-base/src/diff/controller.rs` (`Highlighter`, `tokens()`, `make_highlighters()`) from the same
syntect token palette; `diff/view.rs` applies `Token::style()`.

What is missing, and the small patch that would fix it:

1. Add to `DiffView` either a `decorations` prop (side, line, start/end byte or UTF-16 column,
   `Style`) or a `provide_context` highlighter like `TextView`'s Rust `CodeHighlighter`.
2. In `diff/controller.rs`, let `Side::tokens(line)` call that provider instead of
   `Highlighter::tokens`; the view already turns tokens into spans in `diff/view.rs`.
3. Add `highlighting: bool` (or make `language: null` already enough) to turn the built-in one off.
4. For two-text mode the app has the full old/new texts, so the same run model used by the code
   view can be sliced per line and handed in. Patch mode needs the same per-file language handling
   that `diff/files.rs` already does.

This is a small nsh-base change (one prop/context, a branch in `tokens()`), but it is still an
nsh-base change: Comonad cannot do it from TSX today.

### Rendered Markdown: prototyped through `renderCodeBlock`

`TextView` has `renderCodeBlock` for TSX apps (and a Rust-only `CodeHighlighter` context). The
prototype `src/markdown/HighlightedCodeBlock.tsx` calls the same native session, splits each line into
runs and renders each run as a styled `Text`. Runs are grouped by line in one pass, not filtered for
every source line. A fence of more than 2,000 lines, or over the byte budget, renders plain rather
than sending every run to QuickJS. It is wired only when the setting is not `nsh`.
Rendered Markdown screenshots: `rendered-markdown-giallo-light.png`, `...-dark.png`,
`rendered-markdown-arborium-light.png`, `...-dark.png`. A test checks that `fn` in a fenced Rust
block takes giallo's `#0000ff` and arborium's `#a449ab`; unstyled identifiers and punctuation take
the theme's editor foreground, and an over-budget fence is left unparsed.

Limits of the rendered Markdown prototype:

- It replaces `TextView`'s code block frame with a simple bordered view; the app's copy action
  and horizontal scrolling are not carried over.
- An annotated code block has `TextViewCodeBlock.content`; the prototype renders those inline
  marks, so the annotation survives, but it does not also color the unmarked code in that block.
  Selection inside the custom block is separate from `TextView`'s selection.

## 6. Licenses

| Component | License |
|---|---|
| `giallo` crate | **EUPL-1.2** (copyleft; check distribution obligations before shipping) |
| Giallo's built-in grammars/themes (`builtin.zst`) | from `shikijs/textmate-grammars-themes`, MIT |
| `arborium`, `arborium-highlight`, `arborium-theme`, `arborium-tree-sitter`, `arborium-sysroot` | MIT OR Apache-2.0 |
| `arborium-bash`, `-css`, `-go`, `-html`, `-javascript`, `-jsdoc`, `-json`, `-markdown`, `-python`, `-rust`, `-toml`, `-tsx`, `-typescript`, `-yaml` | MIT |
| tree-sitter | MIT |
| Vendored VS Code Dark+/Light+ themes | MIT (`vendor/themes/LICENSE.vscode.txt`) |
| Vendored Zed One theme | Apache-2.0 / GPL-3.0 dual (`vendor/themes/LICENSE.zed-*`); a spike fixture only |

The EUPL-1.2 issue is worth a deliberate decision: giallo is the better highlighter, but it is
copyleft. The alternative is an nsh-base patch with syntect themes, or accepting the license
question. Arborium's MIT/Apache-2.0 terms are simpler; its grammar crates are MIT.

## Prototype limits

The real task (T-0034) replaces this prototype. What it must do properly:

- **Visible-range slicing for Markdown fences.** The prototype parses a whole fence and sends all
  its runs once, up to 2,000 lines; it does not follow the visible rows of a long fence. The real
  task needs a line window per fence (the native session already supports line slices) so a large
  in-budget block never moves all its runs into QuickJS at once.
- **Session lifecycle.** The prototype has a hard-capped, process-wide store (64 sessions, oldest
  evicted whether sliced or not; an evicted fence renders plain until remounted) and finishes
  Markdown sessions right after copying. The real task should give the code view one explicit
  session per open file, finish it on close or replacement, and avoid global eviction as the
  ownership model.
- **DiffView.** It has no per-range token style API today, so it cannot take these colors. The
  real task needs the small nsh-base patch described above (a `decorations` prop or a context
  highlighter used by `diff/controller.rs`).
- **Annotated Markdown fences.** The prototype renders `content` marks correctly and gives their
  unmarked text the theme foreground, but it replaces the code block frame and selection. The Rust
  `CodeHighlighter` route (or a small nsh-base bridge for it) is the cleaner shape.

## Recommendation

**Use giallo**, with arborium as a fallback only if the EUPL-1.2 obligation is unacceptable.

Why giallo:

- It is the only option that gives VS Code-quality output and real VS Code themes without writing
  a theme engine. The screenshots show the difference in every fixture.
- Its parse is fast enough (median ~170 ms for 32k lines in a release build) and its binary cost is
  reasonable (~3.6 MiB stripped; ~20 s clean build).
- Its API has a stable place to map into `EditorDecoration`; the whole integration is one module
  and a few lines in `src/code/CodeView`.
- It does not need a tree-sitter grammar per language at build time.

Why not arborium first:

- ~9.3 MiB and ~25% slower first parse, with a bigger memory footprint, for coarser output.
- Its Zed mapping is approximate outside the common captures.
- It does fit Zed's ecosystem well; if following the user's Zed theme becomes the primary goal, it
  is the right engine.

Why not patch nsh-base instead:

- It would remove the JS/native app highlighter boundary and keep the whole app in one system, but
  it is a fork of the runtime, a much larger maintenance and release burden than the README's
  "light" principle suggests. The code view already gives `EditorDecoration` a clean path.
- A tiny per-app patch for `DiffView` may still be worth it: the diff view cannot take app colors
  otherwise. That is much smaller than replacing nsh's highlighter globally.

## Plan for the real task

1. **Ship giallo behind the setting for code and Markdown source.** Keep `nsh` default until a
   deliberate default change. Read the theme from a real VS Code theme on disk, resolve
   `include`, and cache the compiled registry. Trim or silence the built-in grammar warnings.
2. **Make the setting discoverable** (a small settings surface or a `mod+` shortcut that cycles and
   confirms in the UI). Reuse `src/app/settings.ts`; no new workspace concept.
3. **Keep the visible-window model.** Parse once per text, slice per scroll, re-parse on edit. Add
   the test thresholds from this spike to CI (text appears <500 ms; native parse <1 s for 26k lines
   in release; decoration count only for visible lines).
4. **Finish Markdown**: use the native runs through `renderCodeBlock`, but preserve
   `TextViewCodeBlock.content` for annotations, or add a small nsh-base bridge for the Rust
   `CodeHighlighter` context so the built-in frame and selection survive.
5. **Diff view**: prototype the small nsh-base patch described above (per-line `decorations` or a
   context highlighter), then wire the same session/slice model. Without it, leave diff on nsh's
   colors and say so.
6. **Licenses**: decide on EUPL-1.2 for giallo; if it cannot ship, evaluate syntect + VS Code theme
   conversion or arborium with Zed themes.
7. **Delete the spike paths not chosen.** `HighlightedCodeBlock` and setting names live only in this
   branch until the decision.

## Reproduce

```sh
nsh check
nsh test src/code/Highlight.test.tsx                 # native quality/speed, integration, Markdown
nsh test --target macos src/code/Highlight.test.tsx --filter screenshots  # raw shots in /tmp
cd ext/comonad-native
cargo test --release --lib highlight::tests::bench_26k -- --ignored --nocapture
```

The screenshot test writes raw shots to `/tmp/comonad-tests/highlight-shots/`; the committed
`docs/shots/highlight/*.png` are 3-panel comparisons stitched from them.
