// Where a line of a diff is in the `DiffView`'s rows, to scroll a match of
// find to it. nsh 0.9.0's `DiffView` has no search and cannot scroll to a
// line: it gives where each change's rows are (`hunkBounds`), and its rows are
// one line tall. A line between two changes is found from the nearer one; one
// in a run of collapsed lines asks for that run (a gap) to be expanded first.

import type { DiffHunk, DiffHunkBounds, DiffLayout, DiffSide } from "nsh/base";

/** The `DiffView`'s defaults, which the diff pane keeps: a row's height, and the unchanged lines shown around a change. */
export const DIFF_LINE_HEIGHT = 20;
export const DIFF_CONTEXT_LINES = 3;

/** Where `line` of `side` is: `{ y }`, the top of its row; or `{ expand }`, the gap to expand before it has one. */
export function diffLineY(
  hunks: readonly DiffHunk[],
  bounds: readonly DiffHunkBounds[],
  side: DiffSide,
  line: number,
  layout: DiffLayout,
  expanded: ReadonlySet<number>,
  lineHeight: number = DIFF_LINE_HEIGHT,
  context: number = DIFF_CONTEXT_LINES,
): { y: number } | { expand: number } {
  const start = (h: DiffHunk) => (side === "new" ? h.newStart : h.oldStart);
  const end = (h: DiffHunk) => start(h) + (side === "new" ? h.newLines : h.oldLines);
  const box = (i: number) => bounds.find((b) => b.index === i)?.bounds ?? null;

  if (hunks.length === 0) return expanded.has(0) ? { y: line * lineHeight } : { expand: 0 };
  // The last change that starts at or before the line.
  let k = -1;
  for (let i = 0; i < hunks.length && start(hunks[i]) <= line; i++) k = i;

  if (k >= 0 && line < end(hunks[k])) {
    // In the change: unified, its deleted lines come before its added ones.
    const h = hunks[k];
    const b = box(h.index);
    if (!b) return { y: 0 };
    const rows = layout === "unified" && side === "new" ? h.oldLines + (line - h.newStart) : line - start(h);
    return { y: b.origin.y + rows * lineHeight };
  }

  // Between changes k and k + 1: gap k + 1.
  const gap = k + 1;
  const before = k >= 0 ? hunks[k] : null;
  const after = k + 1 < hunks.length ? hunks[k + 1] : null;
  const shown = expanded.has(gap);
  const afterBefore = before ? line - end(before) : Infinity;
  const beforeAfter = after ? start(after) - line : Infinity;
  if (before && (afterBefore < context || shown)) {
    const b = box(before.index);
    return b ? { y: b.origin.y + b.size.height + afterBefore * lineHeight } : { y: 0 };
  }
  if (after && beforeAfter <= context) {
    const b = box(after.index);
    return b ? { y: b.origin.y - beforeAfter * lineHeight } : { y: 0 };
  }
  if (!shown) return { expand: gap };
  // Before the first change, expanded.
  const b = after ? box(after.index) : null;
  return b ? { y: b.origin.y - beforeAfter * lineHeight } : { y: line * lineHeight };
}
