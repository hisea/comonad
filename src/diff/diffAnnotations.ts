// Annotations in the diff view. The view's lines are indexes into the texts it
// was given, from 0, on a side: the new side's are the file's lines, the old
// side's the base's. An annotation lives in the file as it is now, so one made
// on old lines is either on lines the change kept (it goes to the same lines in
// the file) or on lines the change removed (a comment on removed code, placed
// where the lines were). Unchanged lines far from a change are collapsed: an
// annotation on them shows only once its gap is expanded.

import type { DiffHunk, DiffLineRange, DiffSide } from "nsh/base";
import { annotationLine } from "../annotations/draw";
import { type Annotation, type Position, type Range, isRemoved } from "../annotations/model";

/** Unchanged lines shown around each change. */
export const DIFF_CONTEXT_LINES = 2;

/** What a line of one side is in the diff: kept (and its line on the other side), or changed (in which change). */
export type LineFate = { kind: "kept"; line: number } | { kind: "changed"; hunk: number };

/** What line `line` of `side` is in the diff of `hunks` (in order). */
export function lineFate(hunks: readonly DiffHunk[], side: DiffSide, line: number): LineFate {
  let shift = 0;
  for (let i = 0; i < hunks.length; i++) {
    const h = hunks[i];
    const [start, count, otherCount] = side === "old" ? [h.oldStart, h.oldLines, h.newLines] : [h.newStart, h.newLines, h.oldLines];
    if (line < start) break;
    if (line < start + count) return { kind: "changed", hunk: i };
    shift += otherCount - count;
  }
  return { kind: "kept", line: line + shift };
}

/**
 * What lines selected in the diff are about: lines of the file as it is now
 * (`range`, whole lines), or code the change removed (`removed`, whole lines
 * of the base, and `at`, the place in the file where they were).
 */
export type DiffTarget = { kind: "lines"; range: Range } | { kind: "removed"; removed: string; at: Position };

/** The whole lines `first` to `last` of `lines` (a text split at "\n") as a range, the last line break included. */
function wholeLines(lines: readonly string[], first: number, last: number): Range {
  const end = last + 1 < lines.length ? { line: last + 1, column: 0 } : { line: last, column: lines[last]?.length ?? 0 };
  return { start: { line: first, column: 0 }, end };
}

/**
 * What `selected`, lines of a side of the diff of `oldText` and `newText`
 * (whose changes are `hunks`), is about; `null` when it has no line.
 *
 * New lines are lines of the file. Old lines the change kept are too: their
 * lines in the file. Old lines the change removed are removed code: those of
 * the first change the selection touches (lines it kept around them, or the
 * removed lines of another change, are left out).
 */
export function diffTarget(
  hunks: readonly DiffHunk[],
  oldText: string,
  newText: string,
  selected: DiffLineRange,
): DiffTarget | null {
  const first = Math.min(selected.start, selected.end);
  const last = Math.max(selected.start, selected.end);
  const newLines = newText.split("\n");
  if (selected.side === "new") {
    if (first >= newLines.length) return null;
    return { kind: "lines", range: wholeLines(newLines, first, Math.min(last, newLines.length - 1)) };
  }
  const oldLines = oldText.split("\n");
  if (first >= oldLines.length) return null;
  const end = Math.min(last, oldLines.length - 1);
  for (let line = first; line <= end; line++) {
    const fate = lineFate(hunks, "old", line);
    if (fate.kind !== "changed") continue;
    const h = hunks[fate.hunk];
    const to = Math.min(end, h.oldStart + h.oldLines - 1);
    const removed = oldLines.slice(line, to + 1).join("\n") + (to + 1 < oldLines.length ? "\n" : "");
    return { kind: "removed", removed, at: { line: h.newStart, column: 0 } };
  }
  // Only kept lines: the same lines in the file.
  const from = lineFate(hunks, "old", first);
  const to = lineFate(hunks, "old", end);
  if (from.kind !== "kept" || to.kind !== "kept" || from.line >= newLines.length) return null;
  return { kind: "lines", range: wholeLines(newLines, from.line, Math.min(to.line, newLines.length - 1)) };
}

/** What revealing a line in the unified view shows, and which line is selected there. */
export interface UnifiedReveal {
  /** The new text's line to scroll to (removed code is drawn above its change). */
  line: number;
  /** The line selected: the file's line for unchanged old code, else the old line. */
  selected: DiffLineRange;
}

/**
 * Where revealing `line` of `side` shows in the unified view: a changed old
 * line is removed code, drawn above the change's new line; an unchanged one is
 * the same line in the new text and is selected there.
 */
export function unifiedReveal(hunks: readonly DiffHunk[], side: DiffSide, line: number): UnifiedReveal {
  if (side === "new") {
    return { line, selected: { side: "new", start: line, end: line } };
  }
  const fate = lineFate(hunks, "old", line);
  if (fate.kind === "changed") {
    return { line: hunks[fate.hunk].newStart, selected: { side: "old", start: line, end: line } };
  }
  return { line: fate.line, selected: { side: "new", start: fate.line, end: fate.line } };
}

/** Where an annotation shows in the diff: under a line of a side. */
export interface DiffPlace {
  side: DiffSide;
  line: number;
}

/**
 * Where `a`, found in the file (the new text), shows in the diff of `oldText`
 * against it: under its last line, on the new side; a comment on removed code
 * under the last of the removed lines it quotes, on the old side (of the
 * occurrences that the change removed, the one removed nearest its place),
 * or, when none was removed, on the new side at its place.
 */
export function diffPlace(a: Annotation, hunks: readonly DiffHunk[], oldText: string): DiffPlace {
  if (!isRemoved(a) || a.quote.length === 0) return { side: "new", line: annotationLine(a) };
  const at = a.range.start.line;
  let best: { line: number; distance: number } | null = null;
  const quoteLines = a.quote.replace(/\n$/, "").split("\n").length;
  let line = 0;
  let counted = 0;
  for (let i = oldText.indexOf(a.quote); i !== -1; i = oldText.indexOf(a.quote, i + 1)) {
    if (i > 0 && oldText[i - 1] !== "\n") continue;
    // The line of offset i, counted on from the last occurrence.
    for (; counted < i; counted++) if (oldText.charCodeAt(counted) === 10) line++;
    const fate = lineFate(hunks, "old", line);
    if (fate.kind !== "changed") continue;
    const distance = Math.abs(hunks[fate.hunk].newStart - at);
    if (!best || distance < best.distance) best = { line: line + quoteLines - 1, distance };
  }
  return best ? { side: "old", line: best.line } : { side: "new", line: annotationLine(a) };
}

/**
 * The gaps (as the diff view counts them: 0 before the first change)
 * whose collapsed lines hide one of `places`: a new line farther than
 * `context` lines from every change. Removed lines are never collapsed.
 */
export function hiddenGaps(hunks: readonly DiffHunk[], places: readonly DiffPlace[], context = DIFF_CONTEXT_LINES): number[] {
  if (hunks.length === 0) return [];
  const gaps = new Set<number>();
  for (const p of places) {
    if (p.side !== "new") continue;
    const line = p.line;
    let gap = 0;
    while (gap < hunks.length && hunks[gap].newStart + hunks[gap].newLines <= line) gap++;
    const next = hunks[gap];
    if (next && next.newStart <= line) continue; // In a change.
    const prev = hunks[gap - 1];
    const nearPrev = prev !== undefined && line < prev.newStart + prev.newLines + context;
    const nearNext = next !== undefined && line >= next.newStart - context;
    if (!nearPrev && !nearNext) gaps.add(gap);
  }
  return [...gaps].sort((x, y) => x - y);
}
