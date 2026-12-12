// Where the app's own diff view hides unchanged lines: three unchanged lines
// around each change, with a gap between two changes (0 before the first, the
// change count after the last). A gap the reader expanded, wholly or by a few
// lines from either side, shows that much. A hidden gap is one separator row,
// not a fold of a code line: the editor folds the lines after its first, and
// the view draws the separator over that first line.

import type { DiffHunk, DiffSide } from "nsh/base";
import { lineFate } from "./diffAnnotations";

/** Unchanged lines shown around each change. */
export const DIFF_CONTEXT_LINES = 3;

/** How many lines of a gap are shown from above and below it. */
export interface GapExpansion {
  up: number;
  down: number;
}

/** The gaps the reader expanded, by gap (`Infinity`: all of that side). */
export type ExpandedGaps = ReadonlyMap<number, GapExpansion>;

/** Lines still hidden in a gap, as one separator row. */
export interface CollapsedRegion {
  /** Which gap: 0 before the first change, `i` between changes `i - 1` and `i`. */
  gap: number;
  /** The side the lines count on. */
  side: DiffSide;
  /** The first hidden line, from 0. The separator row stands over it. */
  start: number;
  /** The last hidden line, from 0. */
  end: number;
  /** How many unchanged lines it hides. */
  count: number;
  /** It is before the first change (it expands upward only). */
  first: boolean;
  /** It is after the last change (it expands downward only). */
  last: boolean;
  /** The same lines' numbers on the old side, from 0. */
  oldStart: number;
  oldEnd: number;
  /** The same lines' numbers on the new side, from 0. */
  newStart: number;
  newEnd: number;
}

function hunkStart(h: DiffHunk, side: DiffSide): number {
  return side === "old" ? h.oldStart : h.newStart;
}

function hunkLines(h: DiffHunk, side: DiffSide): number {
  return side === "old" ? h.oldLines : h.newLines;
}

/** The lines a side has between two changes, `[start, end)`, for gap `gap`. */
export function gapLines(hunks: readonly DiffHunk[], side: DiffSide, gap: number, lines: number): [number, number] {
  const before = gap > 0 ? hunks[gap - 1] : null;
  const after = gap < hunks.length ? hunks[gap] : null;
  const start = before ? hunkStart(before, side) + hunkLines(before, side) : 0;
  const end = after ? hunkStart(after, side) : lines;
  return [Math.min(start, lines), Math.max(Math.min(start, lines), Math.min(end, lines))];
}

/** A kept line's line on the other side. */
function keptOn(hunks: readonly DiffHunk[], side: DiffSide, line: number): number {
  const fate = lineFate(hunks, side, line);
  return fate.kind === "kept" ? fate.line : line;
}

/**
 * The unchanged regions of `hunks` on `side` that stay hidden, for a text of
 * `lines` lines, as one separator each: the first line of each region stays
 * in the text (the view draws the separator over it) and the lines after it
 * through its last fold away. `expanded` shows lines from either side of a
 * gap, or all of them.
 */
export function collapsedRegions(
  hunks: readonly DiffHunk[],
  side: DiffSide,
  lines: number,
  expanded: ExpandedGaps = new Map(),
  context = DIFF_CONTEXT_LINES,
): CollapsedRegion[] {
  if (hunks.length === 0 || lines <= 0) return [];
  const out: CollapsedRegion[] = [];
  for (let gap = 0; gap <= hunks.length; gap++) {
    const first = gap > 0;
    const last = gap < hunks.length;
    const [start, end] = gapLines(hunks, side, gap, lines);
    // The unchanged lines kept after the change above and before the change below.
    const keptAfter = first ? context : 0;
    const keptBefore = last ? context : 0;
    if (end - start <= keptAfter + keptBefore) continue;
    let hiddenStart = start + keptAfter;
    // The text's last line stays out: folding it would hide the line the
    // editor always keeps for a final line break.
    let hiddenEnd = last ? end - keptBefore - 1 : Math.min(end - 1, lines - 2);
    if (hiddenEnd < hiddenStart) continue;
    const full = hiddenEnd - hiddenStart + 1;
    const shown = expanded.get(gap);
    // Expanding up shows the first lines, moving the separator down; expanding
    // down shows the last lines, after it.
    const up = shown ? Math.min(Math.max(0, Math.floor(shown.up)), full) : 0;
    const down = shown ? Math.min(Math.max(0, Math.floor(shown.down)), full - up) : 0;
    hiddenStart += up;
    hiddenEnd -= down;
    if (hiddenEnd < hiddenStart) continue;
    const oldStart = side === "old" ? hiddenStart : keptOn(hunks, "new", hiddenStart);
    const oldEnd = side === "old" ? hiddenEnd : keptOn(hunks, "new", hiddenEnd);
    const newStart = side === "new" ? hiddenStart : keptOn(hunks, "old", hiddenStart);
    const newEnd = side === "new" ? hiddenEnd : keptOn(hunks, "old", hiddenEnd);
    out.push({
      gap,
      side,
      start: hiddenStart,
      end: hiddenEnd,
      count: hiddenEnd - hiddenStart + 1,
      first,
      last,
      oldStart,
      oldEnd,
      newStart,
      newEnd,
    });
  }
  return out;
}

/**
 * The folds that hide the lines after each collapsed region's first line, on
 * `side`, for a text of `lines` lines. A fold leaves its first line visible,
 * as `Editor` folds do; that line carries the separator row.
 */
export function foldRanges(
  hunks: readonly DiffHunk[],
  side: DiffSide,
  lines: number,
  expanded: ExpandedGaps = new Map(),
  context = DIFF_CONTEXT_LINES,
): { startLine: number; endLine: number }[] {
  return collapsedRegions(hunks, side, lines, expanded, context)
    .filter((region) => region.end > region.start)
    .map((region) => ({ startLine: region.start, endLine: region.end }));
}
