// Where the app's own diff view folds unchanged lines. The rules are the
// ones the old nsh `DiffView` used: three unchanged lines around each change,
// and a gap is one separator between two changes (0 before the first, the
// change count after the last). A gap the reader expanded shows whole.

import type { DiffHunk, DiffSide } from "nsh/base";

/** Unchanged lines shown around each change. */
export const DIFF_CONTEXT_LINES = 3;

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

/**
 * The folds that collapse the unexpanded gaps of `hunks` on `side`, for a
 * text of `lines` lines. A fold leaves its first line visible (it is the
 * last unchanged line kept above the hidden part), as `Editor` folds do.
 */
export function foldRanges(
  hunks: readonly DiffHunk[],
  side: DiffSide,
  lines: number,
  expanded: ReadonlySet<number>,
  context = DIFF_CONTEXT_LINES,
): { startLine: number; endLine: number }[] {
  if (hunks.length === 0 || lines <= 0) return [];
  const out: { startLine: number; endLine: number }[] = [];
  for (let gap = 0; gap <= hunks.length; gap++) {
    if (expanded.has(gap)) continue;
    const [start, end] = gapLines(hunks, side, gap, lines);
    const first = gap > 0;
    const last = gap < hunks.length;
    // The unchanged lines kept after the change above and before the change below.
    const keptAfter = first ? context : 0;
    const keptBefore = last ? context : 0;
    if (end - start <= keptAfter + keptBefore) continue;
    let foldStart: number;
    let foldEnd: number;
    if (first) {
      foldStart = start + keptAfter - 1;
      foldEnd = last ? end - keptBefore - 1 : end - 1;
    } else if (last) {
      // Nothing above: line 0 stays visible, which is the first kept line. The
      // text's last line stays out too: folding it would hide the line the
      // editor always keeps for a final line break.
      foldStart = 0;
      foldEnd = Math.min(end - keptBefore - 1, lines - 2);
    } else {
      continue;
    }
    if (foldEnd > foldStart && foldEnd < lines) out.push({ startLine: foldStart, endLine: foldEnd });
  }
  return out;
}
