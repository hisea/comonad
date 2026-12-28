# Copy and paste on macOS: what was checked, and how

The headless test runner has no application menu and makes no sound, so part of
copy and paste is checked on a Mac. macOS 27.0, nsh 0.11.1, 2026-12-28.

- **auto**: `src/keybindings/CopyMacos.test.tsx` (its header says how to run it):
  real keys, and Edit menu items chosen as a click chooses them.
- **headless**: `src/keybindings/Copy.test.tsx`.
- **by hand**: nothing has checked it yet. A person has to.

## The alert sound

No row has been heard. The cause of the reported bell (no Edit items in the
application menu) was found by reading nsh and by listing the menu on a Mac.
Please try each row below with the sound on and write `quiet` or `bell`.

| Place | Do | Should happen | Text checked by | Sound |
|---|---|---|---|---|
| Quick Open field | Cmd+A, Cmd+X, Cmd+V | cut and pasted back | auto | not heard |
| Quick Open field | Edit > Select All, Cut, Paste | the same | auto | not heard |
| Search panel, find bar, settings, annotation form | Cmd+A, C, X, V | as in any Mac field | by hand (tried with a probe before this list; not in the test) | not heard |
| Code view, editing | Cmd+A, Cmd+X, Cmd+V, Cmd+Z | the file's text out and back | auto | not heard |
| Code view, editing | Edit > Select All, Cut, Paste | the same | auto | not heard |
| Code view, read-only | Cmd+C; Cmd+X, Cmd+V | copies; the others do nothing | headless (copy) | not heard |
| Code view, Vim | visual Cmd+C, `y`, `p` | the selection | headless | not heard |
| Markdown preview | Edit > Select All, Edit > Copy | the whole file | auto | not heard |
| Markdown preview | Cmd+A, Cmd+C | the whole file | auto | not heard |
| Markdown preview | right-click > Select All, then Copy | **may copy only what is drawn** (see below) | by hand | not heard |
| Markdown preview, diff | Cmd+X, Cmd+V with a selection | nothing: read-only; a bell is right | by hand | not heard |
| Unified diff | Cmd+A, Cmd+C | the new file | headless (a probe tried it on a Mac before) | not heard |
| Side by side diff | Cmd+A, Cmd+C on either side | that side | headless | not heard |

## Known gaps

- The menu a right click shows on selected text is nsh's own and takes the
  drawn blocks only; the app cannot replace it
  ([docs/nsh-issues/selection-virtualized.md](nsh-issues/selection-virtualized.md)).
- The Edit menu's items are the app's once something was selected in the preview,
  or Cmd+A pressed there. Before that they are the system's.
