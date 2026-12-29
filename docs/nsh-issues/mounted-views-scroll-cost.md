# Scrolling one view costs as much as every mounted view in the window

nsh 0.11.1 (9b9260c), macOS 27.0.1, Mac mini M4.

## What happens

The app shows a Markdown file's source in an `Editor` beside its preview, a
`List` of `TextView` rows. Scrolling the editor gets more expensive with every
view the list keeps mounted, including when the list does not move and its rows
are out of sight.

| Window | `NSView`s | Main-thread instructions, one scroll |
| --- | --- | --- |
| editor beside an empty list | 770 | 1,413 M |
| editor beside the list's rows | 1,385 | 2,120 M |

In a valid run of the app (`docs/performance.md`) the second window misses a
120 Hz budget: 2.33% of frames late, 1,030 ms of main-thread CPU.

Sampled stacks of the two differ in work that visits mounted views:

- `nsh_platform_macos::mount::Mounter::revisit` (from `Surface::revisit`), which
  asks `Sights::shows` for every view put off by `draw_when_shown`. The list's
  overscan rows stay in that set, and every movement anywhere runs the pass.
- AppKit's `-[NSView _buildLayerTree]`, `layoutSubtreeIfNeeded`,
  `_findAnySubviewNeedingAutoLayoutEngine` and tracking area updates.

## Why the app cannot avoid it

The list keeps up to 1,000 pt of rows mounted on each side
(`MAX_OVERSCAN`), less only when 512 views do not fill that, and `List` has no
prop for it. A row here is a few dozen views, so about 620 stay mounted.
Emptying far rows from the app was tried (`docs/performance.md`): building them
again costs most of what it saves, and they lose their scroll offsets, colors
for a moment and selection.

## What would help

- `revisit` passing over only the views a movement can have brought into sight
  (for example, skipping the subtree of a scroll view that did not move), not
  every put-off view.
- Out-of-sight rows of a list hidden or out of the view tree, so AppKit does not
  walk them.
- A prop on `List` for the overscan.

## Reproducing

```sh
bun scripts/scroll-bench/run.ts --views markdown-split --themes light
```

Count the views and sample the main thread of the packaged app while it scrolls.
A package keeps its symbols with `CARGO_PROFILE_RUNNER_STRIP=false` set for
`nsh package`.
