# Where the app still differs from the screen mocks

The pairs beside this file were retaken after T-0087 (`scripts/mock-compare/`); those that show
the Changes count were retaken after T-0088, with the screen locked, so their app shots are drawn
in process and lack the traffic lights. The Diff and
DiffSplit pairs have a second app shot, scrolled sideways, which shows the number columns staying
over the code.

## nsh cannot do it

See `docs/nsh-issues/editor-gutter.md` and `editor-completion.md`.

- Fold chevrons stay visible (the gutter has no hover).
- An added line's number is not coloured (no per-line number style).
- DiffSplit: the shade of a blank filler row stops at the number column (a block's gutter is
  empty).
- Edit: link completion has no "Create “Sto”" row (no row can be kept last). The list is nsh's
  own, so its order among equal matches and its narrow folder column ("Readi…") are too.

## Kept on purpose

- Toolbar: the changed-file count on the Changes button, asked for after the mocks were drawn;
  Back, Forward and "Go to file" also show on screens whose mock leaves them out.
- Code view: the gutter bars and overview ruler marks of changed lines and of annotations. Changed
  rows are tinted only while the Changes sidebar is open: NightCode shows the tint, Main (sidebar
  closed) does not.
- Diff header: the change count, the file stepper and "Open in the code view", which the mocks
  leave out. They are how one walks a review, and the tests use them.
- Unsaved files: a toolbar button and a row naming them while anything is unsaved (Edit).
- Sent annotations keep "Set back to pending" and "Mark handled"; the panel keeps its MCP button.
- Links: references in the open file's folder come first, and the other lists are in path order;
  the mocks' orders follow no rule.
- Picker: work in progress is a dot, not "3 changed"; Search has a fuzzy `~` toggle. Both are
  newer than the mocks.
- Vault tree: file names keep `.md`; only the header and breadcrumbs drop it, as was asked.
- Branch view: the file tree stays below "Changed against main".
- Unlinked mentions are counted only once shown (`docs/decisions.md`).

## Edit: states the mock combines

The mock shows vim's NORMAL mode, the caret in the second section and the completion list at the
end of the note at once. A list is open only while typing, so the shot is in INSERT with the caret
at the typed link: the preview tints that block, and the find bar counts "3 matches" rather than
"2 of 3".

## Not a reading screen

Settings.html is a different design from the app's Settings page (theme cards, a live preview, other
sections). T-0087 covers the reading screens and did not change that page.

## Fixture only

Line counts, commit hashes, dates, times, folder names and full paths (the picker's `/private/tmp`
for `~/`) differ because the fixtures are small stand-ins. The same holds for the extra entries in
Links and Search, and for the tree's dots on files written a moment before the shot.
