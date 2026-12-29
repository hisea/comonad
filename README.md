# Comonad

A lightweight, reading-first code browser for the age of AI coding agents.

Agents write the code. You read it, annotate it, and send feedback back — without touching the files.

Website: [comonad.app](https://comonad.app)

> Status: in daily use on macOS; not released yet.

## Why

Much of the time we no longer write code; we read what an agent wrote. Traditional editors are built around writing and are heavy for this: complex UI, feature overload, plugins, slow startup.

## What it does

- **Browse**: file tree with file-type icons and change colors, instant code viewing with syntax highlighting and search. Search over the folder matches exactly and groups its matches by file; fuzzy matching is a toggle in the field, off until turned on and remembered per window (Quick Open stays fuzzy). The file tree, a single right sidebar and the text are the whole window; a focus mode (`cmd+k z`) hides them for reading. The sidebar shows Changes, Search, Links, Annotations or Outline, one at a time: the toolbar chooses the first four, and the file header or the palette opens the outline on its own. The one 40 px toolbar row is also the title bar. Changes are grouped by folder with their added and removed line counts; the tree and the sidebar resize by dragging their edges (180–480 and 220–560 px).
- **Start a window with no folder**: open a folder or an Obsidian vault, one of the four folders opened last (`cmd+1` to `cmd+4`; kept in the app's data directory, never in a folder), or drop one on the window.
- **Switch folders**: Switch Folder (`cmd+R`, `ctrl+shift+R` on Windows and Linux, or the palette) lists the twenty folders opened last, filtered by name and path. It switches the window in place, with Back returning, or opens a new window (`cmd+enter`); `cmd+backspace` drops a folder from the list.
- **Move between files**: fuzzy Quick Open (`cmd+P`), a recent-files switcher and back/forward through where you have been. There are no tabs: each file keeps its place, view mode, find query, unsaved edits and undo history while the folder is open.
- **Move between worktrees and branches**: the toolbar's location pill shows the current branch and the folder's name, with the full path, worktree and commit in its tooltip; the picker (`cmd+shift+B`) switches worktrees in place or opens one in a new window, and browses any branch read-only from git objects, with no checkout and nothing changed on disk. Worktrees that agent tools made (`.operad-worktrees`, `.claude/worktrees` and the like) are folded into one group, and a worktree with uncommitted work has a small dot. A separate, confirmed checkout command does a real `git checkout`.
- **Read Markdown**: a rendered preview for agent-generated plans, specs and reports, its source, or both side by side (`cmd+shift+V`, and `cmd+K V` for the split): the preview follows a keystroke within 150 ms, and the two panes scroll together. Find, headings and annotations work in every mode. Code and tables wider than the column scroll inside their own box; a code block can wrap its lines instead and be copied.
- **Read Obsidian vaults**: wikilinks, embeds, callouts, properties, tags and Obsidian's inline
  syntax render in the Markdown view, and links resolve across the vault. Notes are editable: on save
  the vault's name and link index follows (not on every keystroke), and the Links view shows the note's outline, the
  notes that link to the open note, with each link's line, and on request the notes that mention its
  name or aliases as plain text. Renaming a note offers to update the vault's links to it, with the
  count first. Typing `[[` completes notes by name and alias, recent first, `#` after `[[Note` its
  headings, `^` its block ids, `![[` attachments, `#` in the text existing tags, and a standard link's
  `](` the folder's paths.
- **Edit Markdown comfortably**: list and task items continue on Return (an empty item ends the
  list), Tab and Shift+Tab indent them, `cmd+B`/`I`/`E` and `cmd+shift+X` wrap the selection in
  bold, italic, code and strike, `cmd+K` makes a link, `cmd+enter` or a press on the preview's box
  ticks a task, a pasted address over a selection becomes a link, and Tab formats a table as it
  moves between cells. Every one is an unsaved edit, as typing is; the disk is still the source of
  truth and saving is by hand.
- **Read code by its structure**: an Outline panel, Go to Symbol in the file and in the folder, Go to Definition and Find References by name, syntax-aware selection, folding and a sticky header, from tree-sitter grammars. No language server is run: see [Code structure](#code-structure).
- **Review changes**: see what changed since the last commit, file by file. While reading a file, the gutter and the overview ruler mark the lines that differ from the Changes panel's base, unsaved edits included: a bar beside added and modified lines, a short line where lines were deleted. A mark's tooltip says what changed; a press opens the diff at that change, and Back returns to the line. An untracked file and one that cannot be diffed have no marks.
- **Follow along**: files reload as they change on disk, so you can watch an agent work.
- **Annotate without editing**: comment on a range, or suggest an addition or deletion, the way you would in a shared document. Annotations live outside the files, one set per repository and branch (per commit on a detached HEAD), so they never conflict with the agent's edits and worktrees and branches never mix. A comment can be marked as a question or a change request, and those already sent are listed apart, folded until opened, with when they were sent.
- **Send feedback to the agent**: copy all pending annotations as structured text, or let the agent fetch them over MCP.
- **Edit**: the editor's full command set with VS Code's keys — multiple carets, line moves, comments, folding, sort and transform, selection and subword moves — plus Go to Line (`ctrl+G`), auto-indent, auto-closing brackets, and keybindings the user can change in `keybindings.json`. Find and replace in the open file (`cmd+F`, replace with `cmd+alt+F` / `ctrl+H`): match case, whole word, Rust regex with `$1` and `${name}` groups, preserve case and find in selection; replace all is one undo step. Manual save only, with clear and timely status when the file on disk differs from what you see. Or choose the [Vim keymap](#vim-mode).
- **Work with files in the tree**: New File and New Folder (a nested name such as `a/b/c.ts` creates the folders), Rename, Duplicate, Delete to the system trash, Move by dragging onto a folder, Copy Path, Copy Relative Path and Reveal in Finder/Explorer, from the context menu and VS Code's explorer keys. A new file opens in edit mode; a renamed or moved file keeps its place, unsaved edits and history, and its annotations move with it. `mod+z` in the tree undoes the last operation, including a delete where the platform's trash can put it back.

## Principles

The decisions behind these principles are recorded in [docs/decisions.md](docs/decisions.md).

- No plugin system.
- The UI shows code by default; everything else appears on demand.
- Opens instantly; no workspace concept.
- The file on disk is the single source of truth.
- Cross-platform, native.

## Layout

Sources live under `src/`, by feature: `src/App.tsx` is the entry, `src/app/` holds folder
opening, settings, commands, the palette, zoom and navigation, `src/files/` the file tree, file
reading, disk sync and editing, `src/code/` the code view and find, `src/editor/` the editor's
commands and keymap, `src/keybindings/` keybindings.json and the Keyboard Shortcuts part, `src/vim/` Vim mode (with its search, substitute and sort in `ext/comonad-native/src/vim.rs`),
`src/structure/` the outline, symbol palettes, navigation and sticky header, `src/markdown/` rendered Markdown and diagrams, `src/notes/` the Links view, `src/diff/`
changes and diffs, `src/annotations/` the annotation model, store, export and MCP connect UI, and
`src/search/` Quick Open, the fuzzy matcher and search. The file icon set's table is
`src/files/comonadIconData.ts`, its SVG sources are in `src/files/comonad-icons/` (written by
`scripts/comonad-icons.ts`), and `src/files/FileIcon.tsx` draws them tinted; Material Icon Theme
stays as the alternative set. `src/app/reading-fonts/` holds the bundled Newsreader files and
their license.
Shared test helpers are in `src/testing/`; tests sit next to the code they test. `fixtures/`,
`docs/`, `vendor/` and `ext/comonad-native/` stay where they are. `src/open/` resolves files the
system, a `comonad://` link or the command line asks for and the windows that show them.

The window's shared chrome lives in `src/app/`: `icons/` (the Lucide SVGs that are bundled) with
`Icon.tsx` and `icons.generated.ts`, `IconButton.tsx` (icon, tooltip with the key, accessibility
label, count badge, pressed state) and `sidebar.ts` (the one registry of sidebar views, their
icons, keys and commands). `SidebarFrame.tsx` draws the sidebar's frame, `SidebarTitle.tsx` the
title row every view shares, `ResizeHandle.tsx` the draggable edges, and `layout.ts` the
per-window widths, tree and sidebar state and focus mode and the per-folder sidebar view. Later
work — find and replace, the Outline view, the Markdown split, the vim status — uses these rather
than new toolbars or columns.

## Writing tests

`nsh test` runs the test files in parallel, and two full runs often share one machine, so a test
must not depend on how fast it goes. Import `test` and `open` from `src/testing/testing.ts`, not
from `nsh/test`: they give each test three minutes and each wait thirty seconds, and `press` and
`rightClick` wait for their target to show.

Wait for the condition, not for a time: `app.waitFor`, `app.waitUntil`, `waitFor(condition)` for
a file or anything else outside the app, and `refreshUntil` for the vault's watcher. A short
timeout is not a timing assertion. To show that something does *not* happen, use
`expectStays(condition, { app })`; where real time is itself the input (a new mtime, a slow
fake), `elapse(ms)`.

`src/testing/lint.test.ts` fails a test file that sleeps, reads a clock or compares a time by
itself, or adds an `app.wait`. In Rust, time and
wait with the helpers of `ext/comonad-native/src/testing.rs`; a timed test takes `alone()` first.

Headless `app.scroll` drags 10 points a display frame, so a long one is slow: drag no further
than the test needs, or open the window tall enough not to scroll. A list keeps some rows it has
scrolled past: ask `app.layout(selector).clipped`, not `app.shows`, whether a row is in view.

A timing budget is a product requirement, stated for a quiet machine. Time only the code under
test, with fixtures built outside it, and assert with `expectWithinBudget(label, ms, budgetMs)`:

- `bestOf(run, { reset })` warms up, then takes the fastest of five runs; `reset` puts things
  back before each run and is not timed.
- `median(samples)` is for a cost paid on every keystroke, after a few untimed keystrokes.
- A budget that other work can push past the limit keeps sampling for up to a minute, until a
  batch is under it: `bestOf(run, { within: budgetMs })`, in Rust `least_within`.
- `timed(run)` is for what can only be measured once; `stopwatch()` for laps inside one run.

The limit is twice the budget by default. On a quiet machine, hold the code to the budgets
themselves:

```sh
COMONAD_PERF_STRICT=1 nsh test
```

Two runs of the suite may share `/tmp/comonad-tests` at the same time. Give
every folder and file a test creates a name of its own run (`copyFixture` and
`tempData` do), and lock a fixture that runs share while building it.

The headless runner has no application menu, so what goes through it on a Mac (Cmd+C and the
rest) is checked on the real host, by hand: the test uses the system clipboard, and a small
probe chooses the menu items. What no test can check, the alert sound among it, is listed in
[docs/copy-paste-macos.md](docs/copy-paste-macos.md).

```sh
clang -dynamiclib -framework AppKit -o /tmp/comonad-menu-probe.dylib scripts/macos-menu-probe.m
DYLD_INSERT_LIBRARIES=/tmp/comonad-menu-probe.dylib COMONAD_MACOS=1 \
  nsh test src/keybindings/CopyMacos.test.tsx --target macos --headless
```

## Opening files from the system and the terminal

Comonad opens Markdown, the source-code files the code view highlights, plain text, JSON/YAML/TOML and the image formats the image viewer shows. The list lives in one place, `nsh.json`'s `fileTypes`; macOS shows Comonad in Finder's Open With for those types, and double-clicking one opens it. A file opens in a window for its git repository root (or its parent folder outside a repository), with the file open and selected in the tree. A window already showing that folder is reused and brought to the front; another folder opens another window. A path that does not exist shows a quiet notice and changes nothing.

Build and install the app for daily use (needs the `nsh` CLI 0.11.1, the version of `nsh-core` in
`ext/comonad-native/Cargo.toml`; the script checks it):

```sh
scripts/install-macos.sh
```

To upgrade an older CLI, run `brew update && brew upgrade longbridge/tap/nsh` if Homebrew installed
it, or `nsh upgrade` otherwise. Both take the latest release; check it with `nsh --version`.

This builds the release app and copies it to `~/Applications/Comonad.app`, then registers it with Launch Services. Make it the default for Markdown and code files in Finder: right-click one, choose **Open With > Comonad**, then **Change All**. The `duti` tool does the same for the declared extensions:

```sh
duti -s app.comonad .md all
duti -s app.comonad .rs all
duti -s app.comonad .ts all
```

Repeat for the other extensions in `nsh.json` (`duti -s app.comonad .py all`, and so on). Terminals open a file link with the default app for that file's type, so with the types set, a path printed by Claude Code, pi or another agent opens in Comonad.

For the terminal, install the `comonad` command and its short alias `como` from the command palette: **Install command-line tool**. It writes the same small shell script under both names into `/usr/local/bin` or `~/.local/bin`, the first that is writable and on `PATH`. It asks before it replaces a `comonad`, or a `como` that Comonad did not write; keeping your own `como` still installs `comonad`. Then:

```sh
comonad path/to/file.rs:12:3   # open at line 12, column 3 (both 1-based)
comonad path/to/repo           # open a folder
como .                         # the same command, shorter
```

The command hands the path to the running app through the `comonad://` link (or starts it), so it also works for links from other programs. A later command-line launch uses the app's second-instance channel where the platform has one.


Appearance is System (the default), Light or Dark; System follows the system's own changes
live. Three designed themes ship, each with a light and a dark variant: Paper (serif reading,
warm paper), Instrument (flat, cool and precise) and Night (layered dark tones with one teal
accent). Comonad, GitHub, Solarized, One and Nord ship too. The theme for the light appearance
and the theme for the dark one are settings of their own, as VS Code's preferred light and dark
themes are; Paper is the light default and Night the dark one. Screenshots of the six
variants are in `docs/screenshots/`. The palette's "Color theme"
command previews the themes for the appearance now shown as the selection moves (Escape puts
the previous one back), "Toggle light/dark" switches appearance, and Settings (cmd+,) has a popup of the
themes for each, each with its light and dark ground.

File icons are Comonad's own set by default: one 16 px grid, a thin line, a folded-corner file silhouette with a
small mark per type, a tabbed folder and a calm category palette tinted by the active theme. Settings' "File
icons" row chooses Comonad, Material Icon Theme or None, and the same icons appear in the tree,
Changes, Quick Open and the panels' rows.

Settings is a page of its own (cmd+,), as in VS Code and Zed: General, Appearance, Fonts, Code,
Keyboard Shortcuts and About down the left, the chosen part's rows on the right. Each setting is
one row with its name, a word about it, its default when it differs, a control, and "Reset to
default". A search field matches rows across every part, "Modified" shows only the rows that
differ from their defaults, and "Open settings.json" shows the file in the code view. Escape or
Close puts the folder, its tree and its open file back as they were.

Settings live in one `settings.json` in the app's data directory: `themeLight` and `themeDark`,
`appearance`, `fileIcons` (`comonad`, `material` or `none`), `highlighter`, `fonts` (the code,
reading and interface fonts), `autoIndent`, `autoClose`, `keymap` (the base keymap, `vscode` or
`vim`), `vimClipboard` (Vim's unnamed register is the system clipboard) and `confirmDelete` (whether deleting a file in the tree asks first). An older file's
`theme` still loads as both preferences until the next change writes them. Each change is
written at once. An unreadable or invalid file falls back to the defaults with a quiet notice
and is left untouched until the user changes a setting; editing the file by hand reloads the
page, and a file that no longer parses shows the notice until a setting is changed.

## Code structure

Files are parsed with [tree-sitter](https://tree-sitter.github.io/) in
`ext/comonad-native/src/structure/`, off the UI thread and incrementally as the text is edited.
Rust, TypeScript and TSX, JavaScript and JSX, Python, Go, Java, C, C++, C#, Ruby, Swift, Kotlin,
PHP, Lua, JSON, YAML, TOML, Markdown, HTML, CSS and shell scripts have grammars; the language is
detected as the highlighter detects it. A file of another language, or over 4 MiB, has no
structure features.

- **Outline**: in the Links view, or on its own ("Show Outline" in the palette, or the file header's list button) of the file's symbols as
  a tree, or of a Markdown file's headings. It follows the caret and has a filter; a press goes
  there.
- **Go to Symbol in File** (`cmd+shift+O` / `ctrl+shift+O`) and **in Folder** (`cmd+T` /
  `ctrl+T`), matched fuzzily. The folder's index is built in the background, follows files as they
  change, respects `.gitignore`, and leaves out files over 1 MiB and `node_modules`. While a
  branch is browsed it is read from the branch's git objects.
- **Go to Definition** (`F12`, or Mod-click) and **Find References** (`shift+F12`) are **by name**,
  not by type: local names resolve within their scopes first, then the folder's symbols, ranking
  the same file, imported files and the same folder first. One result is jumped to; several are
  listed. A name shared by unrelated definitions lists them all. They work in read-only views.
- **Selection**: Expand and Shrink Selection go by syntax node. "Go to Parent / Next Sibling /
  Previous Sibling / First Child Node" and "Select Enclosing Function / Class" are in the palette,
  without default keys. Folding ranges come from the tree too.
- **Sticky header**: the first lines of the enclosing scopes stay at the top of the code view; a
  press goes there. On by default, with a switch in Settings' Code part.

On Linux and Windows `ctrl+T` is Go to Symbol in Folder, so Transpose Characters has its default
key on macOS only.

## Editing and shortcuts

The code view's editor is nsh's Editor, and its whole command set that applies to text is an app
command: the palette's "Edit" and "Selection" categories, the Edit menu where the platform has
one, and Settings' Keyboard Shortcuts part all share one registry. The defaults are VS Code's keys
per platform: multiple carets (`cmd+alt+up` / `ctrl+alt+up` and down), Add Selection to Next Find
Match (`cmd+D` / `ctrl+D`), Select All Occurrences (`cmd+shift+L` / `ctrl+shift+L`), line moves and
copies (`alt+up`/`down`, `shift+alt+up`/`down`), line and block comments (`cmd+/` or `ctrl+/`, and
`shift+alt+A`), indent and outdent (`cmd+[` / `]` or `ctrl+[` / `]`), expand and shrink selection,
folding, sort, transform and trim, subword and paragraph moves, and find next and previous.
Comment tokens come from the language the highlighter detected, so a Rust file comments with
`//` and a shell file with `#`. Auto-indent and auto-closing brackets and quotes are on; Settings'
Code part has a switch for each. Editing commands are disabled in read-only views; caret and
selection commands still work there.

Go to Line is `ctrl+G` on every platform: type a line, or `line:column` (both 1-based), in the
palette's place. Go to Matching Bracket is in the palette and on `cmd+shift+\` / `ctrl+shift+\`.

Find and replace keeps the file on disk as the source of truth. In the open file, the find bar's
replace row (`cmd+alt+F` on macOS, `ctrl+H` elsewhere) offers replace and replace all with match
case, whole word, Rust regex (`$1` and `${name}` groups), preserve case and find in selection;
replace all is one edit, one undo step. Folder search stays find-only: it opens a hit at its line
and folder replace is not offered.

`keybindings.json` sits beside `settings.json` in the app's data directory. It is VS Code's format:
an array of `{ "key", "command", "when"? }`; the last entry for a command wins, and an entry whose
command is `-command` removes a default key. A `when` naming `vim.mode` makes the entry a
[Vim mapping](#vim-mode); any other `when` is kept, for context expressions a later version may
evaluate. The file reloads when edited, and invalid JSON falls back to the
default keys with a quiet notice until the next change. Settings' Keyboard Shortcuts part lists
every command on one line, grouped by category, with its id and key. It searches titles, ids and
keys, records a new key by pressing it (double-click a row, press Enter on it, or use its Record
button), shows conflicts, resets a row to its default, filters the changed rows, and opens the
file.

`keymap` is `vscode` (the default) or `vim`: see [Vim mode](#vim-mode). App commands keep their keys
in either mode.

Fonts are chosen in Settings' Fonts part and from the palette ("Code font size", "Reading font",
"Interface font size", ...). Each font row opens a searchable list of the system's families,
drawn in their own faces, with the monospaced families first for code. A font keeps an ordered
list of fallbacks: add one from the same list, remove one, or move it up and down. The code font
— family, size, line height and ligatures — applies to the code view, the diff view, code in
Markdown and the find and search fields that show code; the reading font and its line height and
column width apply to rendered Markdown, and its code blocks use the code font; the interface
size applies to the tree, panels and palette. While the reading font is still the system
default, Paper reads in Newsreader (bundled under the SIL Open Font License) and the other
themes keep the system's reading face; choosing a family overrides both. All sizes apply live
and scale with the app-wide
zoom (cmd+= / cmd+-). A family the system does not have falls back to the platform's default, is
kept in the list and says so quietly in Settings. The system's installed monospaced families are
listed in `ext/comonad-native/src/fonts.rs`; when that list is not available the code font offers
SF Mono, Menlo, JetBrains Mono, Fira Code, Cascadia Code and Consolas.

Code colors come from [giallo](https://crates.io/crates/giallo) and its TextMate grammars and
VS Code themes. It is used unmodified, under EUPL-1.2, off the UI thread in
`ext/comonad-native`. `highlighter` is `giallo` (the default) or `nsh`, nsh's built-in palette,
which is also the fallback for text over 4 MiB. The code view, rendered Markdown code
blocks and the diff view take giallo's colors through `EditorDecoration`s and `renderCodeBlock`;
a long Markdown fence asks only for its visible rows. The diff view is Comonad's own, built on
the `Editor`: its line diff is computed in Rust (`Diffs.compute`, imara-diff), added and removed
rows use the theme's `diff-added` and `diff-removed` tokens, and switching the theme recolors an
open diff. nsh's `DiffView` is not used.

VS Code and Zed theme files can be installed: put them in the `themes` folder in the app's data
directory, or use "Install theme from file…" and "Open themes folder" in Settings. VS Code
themes are read as JSONC, with `include`; Zed themes have their `syntax` captures mapped to
TextMate scopes (`ext/comonad-native/src/themes.rs`), and both formats have their UI colors
mapped to the built-in themes' tokens (`src/app/themeImport.ts`). Invalid files are listed in
Settings with the reason. The built-in themes keep their UI token sets and name a bundled
or giallo-built-in VS Code theme for code: Paper, Instrument and Night name Comonad's own
syntax themes (one per variant); Dark+/Light+ for Comonad, and GitHub, Solarized, One and Nord's
own.

nsh supplies the widget theming: `setTheme` takes shadcn/ui design tokens for both appearances
and `setColorScheme` selects the appearance, so the tree, panels, palette, Markdown and nsh's
own components follow without per-component restyling. `src/app/theme.ts` holds the built-in
token sets and the giallo syntax theme each names.

## Vim mode

Set the base keymap to Vim in Settings' Code part. The code view, a Markdown file's source, diffs,
the compare view and branch browsing then take Vim's keys while they have the focus, with the mode,
the pending keys and the command line in a status line under the text. A file opens read-only and
normal mode reads it; a command that changes the text or enters Insert or Replace turns editing on
by itself, and turning editing off returns to Normal. A diff or a branch stays read-only and says
why. Save with `:w` or `cmd+S`: nothing else writes the disk.

- **Modes**: normal, insert, replace, visual (by character, line and block, the block with a caret on
  each row), operator-pending and command line.
- **Motions**: `h j k l`, `w b e ge W B E gE`, `0 ^ $ g_`, `gg G {count}G`, `f F t T ; ,`, `%`,
  `{ } ( )`, `H M L`, `* #`, `/ ? n N` (with Rust regex, taking over the find bar's query when it is
  open), `gd`, marks `m{a-z}` with `'` and `` ` ``, and `ctrl+o` / `ctrl+i`, which are the app's
  back and forward.
- **Operators**: `d c y > < = gu gU g~ gq gc` with every motion and text object, counts and doubled
  forms; `x X s S r J p P`, `.`, `u`, `ctrl+r`, `ctrl+a`, `ctrl+x`. `gq` wraps at 79 columns.
- **Text objects**: words, sentences, paragraphs, quotes, brackets and tags, and from tree-sitter
  `if`/`af` (function), `ic`/`ac` (class) and `ia`/`aa` (argument).
- **Registers**: unnamed, `a`-`z` (`A`-`Z` append), `0`-`9`, `-`, `"+` and `"*` (the system
  clipboard) and `"_`. The unnamed register is the clipboard too, unless "Vim uses the system
  clipboard" is off.
- **Command line**: `:w`, `:q`, `:q!`, `:wq`, `:x`, `:e file`, `:e!`, `:{line}`, `:s` and `:%s`
  with the flags `g c i I n` (a pattern that writes `\n` matches across lines), `:noh`, `:set` (`number`, `relativenumber`, `ignorecase`,
  `smartcase`, `wrap`; for this run of the app), `:sort[!] [i n u]`, `:g/pattern/cmd` and `:v` with
  `d` or `normal`, `:normal`, `:d`, `:y`, `:j`, `:>` and `:<`, with line ranges. `:q` refuses to
  drop unsaved edits.
- **Also**: surround (`ys cs ds`, visual `S`), commentary (`gc`, `gcc`), more cursors as in Zed
  (`gl` adds the next match of the word, `gL` the previous), block `I` and `A`, and `zz zt zb zo zc
  za zR zM`.
- **Insert mode** is the editor's own typing, with its auto-indent, auto-closing and completion.
  `Escape`, `ctrl+[` or `ctrl+c` leave it, and `ctrl+w`, `ctrl+u`, `ctrl+r` and `ctrl+o` are
  Vim's; app shortcuts keep working. In normal mode, `Escape` with nothing to cancel closes the
  find bar. Where `mod` is Control, `ctrl+c`, `ctrl+w` and `ctrl+o` stay
  copy, close and open while typing; in normal mode Vim's control keys take the place of the app's.

Macros (`q`, `@`) and every replace across files are left out: `:s` changes the current file only.

Remap keys in `keybindings.json` with a `when` that names `vim.mode` (`normal`, `insert`, `visual`,
`replace`; `==`, `!=`, `||`, `&&`). The key may be a chord, and the command is `vim.escape`,
`vim.remap` with the keys to type in `args.keys`, or any command's id:

```json
[
  { "key": "j k", "command": "vim.escape", "when": "vim.mode == insert" },
  { "key": "shift+h", "command": "vim.remap", "args": { "keys": "^" }, "when": "vim.mode == normal" },
  { "key": "space w", "command": "file.save", "when": "vim.mode == normal" }
]
```

With relative numbers, a wrapped line shows one number. The keys of a focused editor are bindings,
so a key that nsh's `keymap` cannot name (a character outside the US layout) is not a Vim key.

Vim's own work for a normal-mode keystroke is under 2 ms on a 26,000-line file; search, substitute, `:sort` and
`:g` over such a file run in Rust (`src/vim/timing.test.ts`).

## Third-party licenses

"Third-party licenses", in Settings' About part and in the About window, lists every bundled crate,
grammar, theme and asset with its license. `THIRDPARTYNOTICES.md` and `src/app/licenses.json` are
generated by `cargo run --bin licenses` in `ext/comonad-native`; `nsh test` fails when a new
dependency has no entry. giallo is listed as used unmodified under EUPL-1.2, with version 0.6.0
and the link to its source. The toolbar's icons are Lucide's (ISC, 1.90.0), bundled as SVGs by
`bun scripts/lucide-icons.ts`; only the icons the app uses are shipped, tinted by the theme.
Comonad's file and folder icons are its own drawings, generated as SVGs by
`bun scripts/comonad-icons.ts` and tinted by the theme's category tokens. Newsreader (OFL-1.1) is
bundled for Paper's reading face, with its license in `src/app/reading-fonts/OFL.txt`.
The files' family name is changed from "Newsreader 16pt 16pt" (the 16 pt optical size as
downloaded) to "Newsreader", which is the name nsh registers and the app asks for; a replacement
file needs the same (`src/app/readingFonts.test.ts` checks it). The license reserves no font name.

A headless test reads the font files from the source folder, so check a macOS package by hand after
changing them or upgrading nsh:

```sh
nsh package --target macos --sign -
swift scripts/check-package-fonts.swift .nsh/out/Comonad.app
```

The script checks that the app holds both files and that CoreText resolves "Newsreader" regular and italic from them, each from its own file. `sh scripts/check-package-fonts-test.sh` checks the script itself.
Then open the app, open a Markdown file under Paper with the reading font on System, and check that
it reads in the serif and that `logs/app.log` in the data directory has no new `font failed` or
`Newsreader` warning.

## Annotations over MCP

`comonad-mcp` is an MCP server, on stdio, that lets a coding agent fetch your annotations and mark them handled. It reads and writes the same annotation store as the app, whether the app is running or not. It never touches the annotated files.

Build and install it (needs Rust):

```sh
cargo install --locked --path ext/comonad-native --bin comonad-mcp
```

This puts `comonad-mcp` in `~/.cargo/bin`. It is a separate program, not part of the app, because an nsh app's TSX cannot read standard input and the app's host is a GUI.

**Claude Code:**

```sh
claude mcp add --scope user comonad -- comonad-mcp
```

**Codex**, in `~/.codex/config.toml`:

```toml
[mcp_servers.comonad]
command = "comonad-mcp"
```

Tools (paths are relative to the folder; `folder` is the absolute path of the folder you opened in Comonad). A folder resolves to the annotation set of the branch checked out there (or of the commit, on a detached HEAD); the tools never return another branch's annotations.

- `list_folders`: the folders that have annotations, with the branch and commit each set belongs to, and pending and handled counts.
- `list_annotations(folder, file?, status?)`: the current branch's annotations; `pending` (default), `handled` or `all`. Each annotation has its id, kind, file, current lines, quote, comment or suggestion, and a `stale` flag (its quoted code is gone). A comment made on removed lines in the diff has `removed` set: its quote is the removed code, and its lines are where that code was. One made in the diff also has the `base` the changes were measured against. The result also has the same Markdown text that "Copy for agent" gives, naming the branch and commit at the top. Pending annotations listed here show as sent in the app.
- `get_annotation(folder, id)`.
- `mark_handled(folder, id, reply)`: the annotation shows as handled in the app, muted, with the reply under it; it can be reopened or deleted there. The Annotations panel filters pending, handled or all annotations.
- `reopen(folder, id)`.

The store is in the app's data directory (`~/Library/Application Support/app.comonad` on macOS, `~/.local/share/app.comonad` on Linux, `%APPDATA%\app.comonad` on Windows), and only there: the app has no option for another place. It holds one file per scope, naming the repository's common git directory, the branch or commit, and the worktrees it was seen in. `comonad-mcp` reads it there by default; its `--data-dir DIR` option is for tests, and must otherwise point at that same directory, or the server does not see the app's annotations. Configure agents without it. The app and the server take a lock on the store for each change and merge what the other one wrote, and the app picks up the server's changes within a second.

"Connect an agent", in the app's Annotations panel, shows a `.mcp.json` for the open folder, with a button that copies it; the app never writes it. It starts `comonad-mcp` with no `--data-dir`. "Copy for agent" keeps an icon and its short label rather than becoming icon-only: it is the panel's primary action, and the words say what is copied.

## Name

A monad models computations that produce effects. A comonad is its dual: a value read from a focus within a context. Agents write; Comonad reads.

## License

MIT. See [LICENSE](LICENSE); bundled third-party work keeps its own license, listed in
[THIRDPARTYNOTICES.md](THIRDPARTYNOTICES.md).
