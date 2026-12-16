# Decisions

Product and technical decisions made by the project owner, newest first. They are binding for
contributors and coding agents: follow them, and propose a change here before working against one.

## 2026-12-13

- **Annotation kinds follow the screen mocks.** A comment can be a plain comment, a question or a
  change request, chosen in its form; suggested deletions and insertions are unchanged. This widens
  "three kinds" (2026-12-09). A saved comment keeps `"kind": "comment"` and gains only an optional
  `intent` (`question` or `change`), so older annotations read as before: comments stay comments and
  suggestions stay suggestions. Exports and the MCP server name the kind. Sent annotations are listed
  apart, under "Sent to agent", with the time they were sent (`sentAt`; none for older ones).
- **The tree joins single folders, as the screen mocks show.** A folder below the top level that
  holds one folder only shares its row ("comonad-native/src"); what is done to the row is done to
  the deepest folder. Top-level folders keep a row each.
- **Vim's modes and editing are one state.** With vim on, a file still opens read-only, and normal
  mode reads it: motions, search, visual selection, yank, folds and `:` commands that leave the text
  alone. A command that changes the text or enters Insert or Replace (`:s`, `.` and undo included)
  turns editing on first, as the Edit key does, and then runs, so no keystroke is lost. Where
  editing is not allowed (a branch or commit, a diff, a file the user may not write) it changes
  nothing and the status line says why. Turning editing off cancels a command still running or waiting and puts
  vim back in Normal; `Escape` out of Insert leaves editing on. `:w`
  writes unsaved edits whether editing is on or off, as the Save key does. With vim off nothing
  changes.

## 2026-12-12

- **Replace stays in one file.** Find and replace works in the open file only, including
  Replace All within it, through the editor so it is unsaved until saved and undoable. Folder
  search finds and opens matches; there is no Replace All across files. This narrows "Editing is a
  full second use" (2026-12-11) to keep replace simple. The vim mode follows it: `:s` and `:%s`
  act on the current file only, with no `:cdo`, `:bufdo` or other multi-file substitute, and it has
  no macros (`q`, `@`).

## 2026-12-11

- **Editing is a full second use.** Reading stays first, but editing is no longer kept to small
  changes: it covers what VS Code and Zed offer for editing text, without language servers, plugins
  or auto-save. This replaces "Editing is kept for small changes" (2026-12-09) and the Obsidian
  entry's "Nothing here creates or edits a note" (Markdown notes can now be edited; the vault's
  index and links follow the edits). It covers: file operations in the tree (new, rename, move,
  duplicate, delete to the trash); find and replace in a file (search
  across the folder finds, it does not replace); the editor's
  full command set (multiple carets, line moves, comments, folding) with VS Code's keys; Markdown
  editing with a source and preview split; a vim mode about as complete as VS Code's Vim extension
  and Zed's vim mode; and keybindings the user can change, from a base keymap of either VS Code or
  Vim. Code structure comes from tree-sitter, parsed in `comonad-native` off the UI thread: an
  outline, go to symbol in the file and in the folder, go to definition and references by name
  across the folder, and syntax-aware selection and movement. No language servers. Unchanged: the
  disk is the source of truth, saving is by hand, the four file states, annotations never modify
  the file.

- **Annotations per branch.** One annotation set per repository and branch, identified by the repository's common git directory, so a branch has the same set in its own worktree and when browsed read-only from another. A detached HEAD keeps one set per commit; a folder outside a repository keeps one per folder. A checkout, seen when HEAD changes, switches the panel, the tree marks, the code view and "Copy for agent" to the new branch's set, and nothing is moved or deleted. A branch renamed outside Comonad offers its old set for the new name once; a deleted branch's set stays readable from the panel's scope menu until the user removes it. The panel's header names the scope, and "Copy for agent" names the branch and commit at the top. Existing per-folder store files are assigned, on first load, to the branch checked out then, with the old file kept as a backup; `comonad-mcp` resolves a folder's scope the same way, in `ext/comonad-native/src/scope.rs`, and sees only that branch's annotations.
- **Worktrees and branches.** Choosing a worktree switches the current window's folder in place,
  with Back returning to the previous one; Command+Enter in the picker opens it in a new window.
  Choosing a branch browses it read-only from git objects: no checkout, no change on disk, the tree
  from `git ls-tree`, files from `git cat-file --batch`, Quick Open and Search over the branch, and
  annotations that record the branch and commit. A separate, explicit Checkout command does a real
  `git checkout`; it refuses a dirty tree and never stashes or discards, and redirects to the
  worktree that already has the branch checked out. Two controls answer two questions: the
  location pill says where the reader is looking, and the Changes panel's base chooser says what
  the changes are compared with. Listing worktrees and branches, and loading a branch of 100,000
  files, run in `ext/comonad-native`, off the UI thread.
- **The last window quits.** Closing the last window quits the app, on macOS too. A window holds a
  folder, and with none the app can do nothing, so there is no windowless state to reopen from.
- **Backlinks.** The Backlinks panel lists the notes that link to the open Markdown note, by
  wikilink, embed or standard Markdown link, grouped by note and with the link's line. Its second
  section lists notes that mention the note's name or aliases as plain text, computed only when
  it is opened. The link index is built with the vault's name index in `comonad-native`, off the
  UI thread, uses that vault's one resolver, and follows each changed file so a note added,
  edited, renamed or removed on disk shows within a second. A vault of 20,000 notes and 200,000
  links indexes under two seconds, backlinks show under 50 ms and unlinked mentions answer under
  a second.
- **Obsidian vaults are read well, and only read.** A folder is a vault when it or an ancestor holds
  `.obsidian/`; the attachment folder is read from `.obsidian/app.json`. Wikilinks, embeds, callouts,
  inline syntax, properties and aliases render as Obsidian shows them, and names resolve as Obsidian
  resolves them (an explicit path first, else by name anywhere in the vault, case-insensitive, the
  same folder and the shortest path first). The name index is built in `comonad-native`, off the UI
  thread, and kept current; 20,000 notes index under a second and a link resolves under a millisecond.
  Nothing here creates or edits a note, and the files on disk are never changed.
- **Settings is a page.** cmd+, and the palette's "Open Settings" take the window's content area,
  as operad-desktop, VS Code and Zed do, rather than showing a small overlay: General, Appearance,
  Fonts, Code and About down the left, the chosen part's rows on the right. Each row has its name,
  a one-line description, its default when it differs, a control and "Reset to default"; every
  change is written to `settings.json` at once. A search field matches rows across every part,
  "Modified" keeps only the changed ones, and "Open settings.json" shows the file in the code
  view. Escape or Close puts the tree and the open file back unchanged. Font rows open a
  searchable list of the system's families, drawn in their own faces, with ordered fallbacks.

## 2026-12-10

- **Opening files from outside.** File types are declared in one place, `nsh.json`'s `fileTypes`: Markdown,
  the source-code extensions the code view highlights, plain text, JSON/YAML/TOML and the image formats the
  viewer shows. A file opens in a window for its git repository root (or its parent folder outside one), with
  the file open and selected in the tree; a window already showing that folder is reused, another folder gets
  a window of its own. The `comonad` command hands `path[:line[:column]]` to the running app through a
  `comonad://open` link (or starts it), so it works on every desktop; a later command-line launch uses
  nsh's `secondInstance` where the platform has it. The command can be installed from the palette into
  `~/.local/bin` or `/usr/local/bin`, whichever is writable and on `PATH`, asking before overwriting.
- **No tab bar.** Moving between files uses recent files (ctrl+tab), back / forward, and Quick Open.
  Each file keeps its own state while the folder is open: scroll position, selection, Markdown mode,
  find query, and unsaved edits.
- **No plugin system.** Extension points are data only: themes and, later, external commands
  configured in settings. If code extensions are ever needed, follow Zed's model: WebAssembly in a
  sandbox behind a small fixed interface, with no UI extension.
- **Syntax highlighting uses [giallo](https://crates.io/crates/giallo)**, which uses the same TextMate
  grammars and VS Code themes as VS Code. It is used unmodified: never patch or fork it. giallo is
  EUPL-1.2. Ship its license notice, its version and a link to its source with the app. If the app
  later becomes closed-source or paid, reconsider arborium (MIT / Apache-2.0) or another license from
  giallo's author. The comparison is in `docs/highlight-spike.md`.
- **Themes.** Paper, Instrument and Night ship as designed themes, each with a light and a dark
  variant so every theme works in both appearances. Paper is the default for light and Night for
  dark; Comonad, GitHub, Solarized, One and Nord ship too. Settings keeps a theme for light and a
  theme for dark separately, as VS Code's preferred light and dark themes do. Each variant defines
  every UI token and names its own shipped TextMate theme for giallo. Paper reads rendered Markdown
  in Newsreader (bundled, OFL-1.1) while the reading font is still the system default; the others
  keep the current reading face. File and folder icons are Comonad's own set by default (16 px grid,
  1.07 px strokes, category tints); Settings chooses Comonad, Material Icon Theme or None. VS Code and
  Zed theme files are supported, with code colors through giallo; Zed's syntax colors are mapped to
  TextMate scopes. Theme files live in a `themes` folder in the app's data directory ("Install theme
  from file…", "Open themes folder"); invalid files are listed in Settings with the reason.
- **giallo is the default highlighter.** `settings.json`'s `highlighter` is `giallo` (default) or `nsh`
  (nsh's built-in palette, also the fallback for text over 4 MiB). nsh 0.9.0's `DiffView` has no
  per-range styling API, so the diff view is Comonad's own: an `Editor` with giallo colors, its line
  diff computed in Rust (`ext/comonad-native`), and added/removed row tints from the theme's UI tokens.
- **Third-party notices.** `THIRDPARTYNOTICES.md` and the in-app licenses page list every bundled crate,
  grammar, theme and asset with its license; the page is reachable from Settings and About. The list is
  generated and `nsh test` fails when a new dependency has no entry.
- **Fonts.** Settings hold a code font (family, size, line height, ligatures), a reading font for
  rendered Markdown (family, size, line height, column width) and an interface size separate from
  the code size. They apply live, and the app-wide zoom scales on top of them. A family the system
  does not have falls back to the platform's default with a quiet note in Settings.
- **Performance.** The UI code runs in QuickJS, an interpreter without a JIT. Work that loops over
  files, lines or matches at a scale that can reach tens of thousands goes in the Rust module
  `ext/comonad-native`, off the UI thread. TSX handles the UI and orchestration. Each such feature has
  a timing test at realistic scale.
- **Layout.** Sources live under `src/<feature>/`. The repository root holds configuration only.

## 2026-12-09

- **Purpose.** A reading-first code browser for the age of coding agents, for four uses: reviewing an
  agent's changes, following an agent live, understanding unfamiliar code, and reading the Markdown
  agents write. Light means a simple UI, few features, no plugins, and fast startup and running.
- **Form.** A standalone native app, cross-platform. There is no workspace concept: open a folder or
  a file.
- **Stack.** nsh (Native Shell) 0.10.0; the choice was validated on 0.9.0 by the spike in
  `docs/nsh-spike-report.md`.
  Tauri was the fallback.
- **The disk is the source of truth.** Editing is kept for small changes. There is no auto-save; the
  user saves by hand. The app checks the disk often, and the file's state is always shown clearly and
  promptly as one of four states:
  1. in step with the disk;
  2. unsaved changes;
  3. changed on disk and reloaded (with the changed lines marked);
  4. conflict: unsaved changes while the disk changed, or the file was deleted or renamed. A bar
     stays until the conflict is resolved, the tree marks the file, and a system notification is
     sent when the app is in the background.
- **Annotations never modify the file.** There are three kinds: comment, suggested deletion and
  suggested insertion. They are stored outside the working tree, re-anchored by their quoted text
  and its context, and marked stale when the text is gone. Code and Markdown share one mechanism.
- **Delivering annotations to agents:** both a clipboard export and an MCP server. They share one
  data store and one text format.
- **Mermaid** diagrams in Markdown look like operad-desktop's: mermaid bundled with the app with no
  network, a theme that follows light and dark mode, a rounded card, the diagram scaled to fit,
  "show source" and "copy", and the source shown with the error when a diagram cannot be drawn.
- **Name:** Comonad, at comonad.app.
- **License:** MIT, the bundled syntax themes included; the repository is public.

## Open

- A terminal (TUI) version through nsh's terminal target: not decided.
