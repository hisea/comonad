# Where the app still differs from the screen mocks

The pairs beside this file were retaken after T-0087 (`scripts/mock-compare/`).

## nsh cannot do it

See `docs/nsh-issues/editor-gutter.md`.

- Fold chevrons stay visible (the gutter has no hover).
- An added line's number is not coloured (no per-line number style).

## Kept on purpose

- Toolbar: the changed-file count on the Changes button, asked for after the
  mocks were drawn.
- Code view: the gutter bars and overview ruler marks of changed lines, and of
  annotations. Changed rows are tinted only while the Changes sidebar is open:
  NightCode shows the tint, Main (sidebar closed) does not.
- Picker: work in progress is a dot, not "3 changed"; Search has a fuzzy `~`
  toggle. Both are newer than the mocks.
- Vault tree: file names keep `.md`; only the header and breadcrumbs drop it.
- Branch view: the file tree stays below "Changed against main".
- Unlinked mentions are counted only once shown (`docs/decisions.md`).

## Not done

- Links for a code file (Panels): the "References to …" and "Mentioned in
  notes" sections, and the outline's `fn` / `T` / `c` letters.
- Tree: single-child folders are not compacted (`comonad-native/src`).
- Diff: the header path has no spaces around its slashes, and keeps the change
  letter, change count and file stepper; the sidebar says "binary" for the
  mock's "image"; the comment card says "line 13" for "new line 13".
- DiffSplit: rows of the file list are sorted by name, not as the mock orders
  them.
- Edit: the header's "Unsaved", vim mode and position, and the open completion
  list are not staged by the screenshot test; the source does not wrap; the
  preview does not tint the current block.
- Annotations (Panels): the screenshot has nothing sent, so the "Sent to
  agent" section is not shown in the pair; the filter says "Handled" for
  "Done".

## Not checked by a screenshot

- The unified and split diff scrolled sideways: the number column is now opaque
  over the code, but no test or shot scrolls it.

## Fixture only

Line counts, commit hashes, dates and folder names differ because the fixtures
are small stand-ins.
