# Overflow

A paragraph before the block, to show the width of the text column.

```sh
cd spike
nsh package --target macos --sign 'Developer ID Application: Example' --define KEY_0=value-0 --define KEY_1=value-1 --define KEY_2=value-2 --define KEY_3=value-3 --define KEY_4=value-4 --define KEY_5=value-5 --define KEY_6=value-6 --define KEY_7=value-7 --define KEY_8=value-8 --define KEY_9=value-9 
	indented with a tab
    indented with spaces
```

## Table

| # | Point | Result | Evidence | Caveats | Where |
|---|---|---|---|---|---|
| 1 | Code, comment | **Works** | `src/App.test.tsx`; `shots/1-2-code-annotations.png`; the test checks that the file's bytes and modification time did not change after the comment was saved | None worth naming for a viewer that only reads | `src/annotations/store/anchors/reanchor.test.tsx` |
| 2 | Code, suggestions | **Works**, with caveats on insertions | the same test and screenshot, plus a second run at another zoom level to check the labels | Multi-line insertions are drawn as a block under the anchor line, not as selectable code | `shots/2-suggestions.png` |
| 3 | Anchoring | **Works** (the app does it) | `src/files/Sync.test.tsx`; `shots/3-before.png`, `3-after.png`; a real shell edit: `shots/3-shell-edit.png` | A quote that is gone becomes stale | `src/files/Sync.test.tsx` |

```mermaid
graph TD
  A[A diagram whose source line is very long so that it cannot possibly fit inside the reading column of the page without scrolling sideways or wrapping somewhere] --> B
```

A paragraph after.
