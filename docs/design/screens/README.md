# Screen mocks

Static HTML mocks of every screen and panel, exported from the design canvas "Comonad screens"
(2026-12-12). Each file is one 1280 x 800 macOS window (Panels.html is 1360 x 800 and shows the four
right-sidebar views side by side). Open them in a browser, or screenshot them for comparison.

| File | Screen | Theme |
| --- | --- | --- |
| Main.html | Reading code, tree, inline annotation | Paper light |
| NightCode.html | Reading code with the Changes sidebar | Night dark |
| Markdown.html | Rendered note with the Links sidebar | Paper light |
| Diff.html | Unified diff with Changes | Night dark |
| DiffSplit.html | Side-by-side diff while browsing a branch read-only | Paper light |
| Panels.html | Search, Annotations, Changes (compare menu open), Links | Night dark |
| QuickOpen.html | Quick Open and the command palette | Paper light |
| Picker.html | Branch and worktree picker | Night dark |
| Edit.html | Markdown split editing, find and replace, vim mode, link completion | Paper light |
| Settings.html | Settings, Appearance | Paper light |
| Empty.html | No folder open | Night dark |

Night dark's accent in these mocks is the softer #4cc5a4 (filled buttons #235a4c with #e6f2ef).
Rules the mocks follow: one 40 px toolbar that shares its row with the traffic lights; left tree
248 px and right sidebar 300 px meeting the editor at a single 1 px border; every sidebar view opens
with the same 36 px title row (name, quiet count, close); 16 px outline icons with tooltips, no text
buttons; change marks as coloured letters on the text baseline and a small dot for folders, never
coloured badges or coloured names; counts as quiet text, never pills.
