# Theme screenshots

The six variants of the three designed themes, taken from the macOS host with
`nsh test --target macos src/app/ThemeScreenshots.test.tsx`:

| Theme | Light | Dark |
| --- | --- | --- |
| Paper | `paper-light.png` | `paper-dark.png` |
| Instrument | `instrument-light.png` | `instrument-dark.png` |
| Night | `night-light.png` | `night-dark.png` |

Paper reads a note in Newsreader; Instrument and Night read code with the
Search in Files panel open. The window is 1200 × 820 points at 2×.

## Surfaces of every theme

`themes/<theme>-<light|dark>.png` shows each built-in theme with the tree, a
code file and the Changes sidebar, to compare the toolbar, tree, editor and
sidebar. The repository is built by a headless run and reused on the host:

    nsh test src/app/ChromeScreenshots.test.tsx
    nsh test --target macos src/app/ChromeScreenshots.test.tsx

`themes/window-one-dark.png` and `themes/window-empty-solarized-light.png` are
captures of the whole macOS window, taken with `screencapture` from `nsh run`:
the test host's screenshots leave out the title bar and the traffic lights.

## Change marks

`gutter-marks/paper-light.png` and `gutter-marks/night-dark.png` show a
modified file's marks in the gutter and on the overview ruler. The repository is
built by a headless run and reused on the host:

    nsh test src/code/GutterMarksScreenshots.test.tsx
    nsh test --target macos src/code/GutterMarksScreenshots.test.tsx
