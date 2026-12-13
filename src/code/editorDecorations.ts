// What the editor is handed to draw. It takes its decorations as one list, and
// setting it draws every row's again. But the editor also carries the ones it
// has through each edit, so a new list is handed over only when it differs
// from what that leaves: typing inside a line sends nothing.

import { effect, signal, untracked } from "nsh";
import type { EditorDecoration } from "nsh/base";

interface Position {
  line: number;
  column: number;
}

/** One replaced stretch of a text: `start` to `oldEnd` became `start` to `newEnd`. */
interface Change {
  start: Position;
  oldEnd: Position;
  newEnd: Position;
}

type Bias = "left" | "right";

const compare = (a: Position, b: Position) => a.line - b.line || a.column - b.column;
const same = (a: Position, b: Position) => a.line === b.line && a.column === b.column;

/**
 * How `before` can have become `after` by one replacement: nothing when they
 * are equal, and two when text was typed or removed in a run of the same
 * characters, the first and the last place it can have been.
 */
function changes(before: readonly string[], after: readonly string[]): Change[] {
  const n = before.length;
  const m = after.length;
  const most = Math.min(n, m);
  let head = 0;
  while (head < most && before[head] === after[head]) head++;
  if (head === n && head === m) return [];
  let tail = 0;
  while (tail < most && before[n - 1 - tail] === after[m - 1 - tail]) tail++;

  // Where the texts stop being the same from their starts...
  let prefix: Position;
  if (head < most) {
    const a = before[head];
    const b = after[head];
    let column = 0;
    while (column < a.length && column < b.length && a.charCodeAt(column) === b.charCodeAt(column)) column++;
    prefix = { line: head, column };
  } else prefix = { line: most - 1, column: before[most - 1].length };
  // ...and, from their ends, in each.
  const i = n - 1 - tail;
  const j = m - 1 - tail;
  let oldEnd: Position;
  let newEnd: Position;
  if (i >= 0 && j >= 0) {
    const a = before[i];
    const b = after[j];
    let suffix = 0;
    while (suffix < a.length && suffix < b.length && a.charCodeAt(a.length - 1 - suffix) === b.charCodeAt(b.length - 1 - suffix)) suffix++;
    oldEnd = { line: i, column: a.length - suffix };
    newEnd = { line: j, column: b.length - suffix };
  } else {
    oldEnd = { line: i + 1, column: 0 };
    newEnd = { line: j + 1, column: 0 };
  }

  if (compare(prefix, oldEnd) <= 0 && compare(prefix, newEnd) <= 0) return [{ start: prefix, oldEnd, newEnd }];
  // The two overlap: only text was typed, or only removed.
  const inserted = compare(oldEnd, newEnd) < 0;
  const first: Change = { start: inserted ? oldEnd : newEnd, oldEnd, newEnd };
  const lines = m - n;
  let last: Change;
  if (inserted) {
    const line = prefix.line + lines;
    const column = after[line].length - (before[prefix.line].length - prefix.column);
    last = { start: prefix, oldEnd: prefix, newEnd: { line, column } };
  } else {
    const line = prefix.line - lines;
    const column = before[line].length - (after[prefix.line].length - prefix.column);
    last = { start: prefix, oldEnd: { line, column }, newEnd: prefix };
  }
  return [first, last];
}

/** Where the editor moves `at`: nsh's `map_offset`. */
function move(at: Position, { start, oldEnd, newEnd }: Change, bias: Bias): Position {
  if (compare(at, start) < 0) return at;
  const after = (): Position =>
    at.line === oldEnd.line
      ? { line: newEnd.line, column: newEnd.column + at.column - oldEnd.column }
      : { line: at.line + newEnd.line - oldEnd.line, column: at.column };
  if (same(start, oldEnd)) return compare(at, start) > 0 || bias === "right" ? after() : at;
  if (compare(at, oldEnd) >= 0) return after();
  if (compare(at, start) > 0) return bias === "left" ? start : newEnd;
  return at;
}

/** Deep equality of the plain values decorations are made of. */
function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  const keys = Object.keys(x);
  return keys.length === Object.keys(y).length && keys.every((key) => equal(x[key], y[key]));
}

/** Text colors only: nothing shows of one that covers no text. */
const textOnly = (d: EditorDecoration) => !d.gutter && !d.lineClass && !d.overviewRuler && !d.class;

/**
 * Whether an editor holding `held`, whose text then became `after` from
 * `before`, now holds what `next` would give it. `false` when in doubt.
 */
export function editorHolds(
  held: readonly EditorDecoration[],
  before: readonly string[],
  after: readonly string[],
  next: readonly EditorDecoration[],
): boolean {
  const ways = before === after ? [] : changes(before, after);
  if (ways.length === 0) return held.length === next.length && held.every((d, i) => equal(d, next[i]));
  for (const change of ways) {
    const { start, oldEnd, newEnd } = change;
    // Text replaced by other text may have been several edits: what a mark
    // with an end in there became is not known.
    const replaced = compare(start, oldEnd) < 0 && compare(start, newEnd) < 0;
    const unmoved = oldEnd.line === newEnd.line;
    let j = 0;
    for (const decoration of held) {
      const { range } = decoration;
      let from = range.start;
      let to = range.end;
      // Most are on lines the edit is not on.
      if (to.line >= start.line && !(unmoved && from.line > oldEnd.line)) {
        if (replaced) {
          for (const at of [from, to]) if (compare(at, start) >= 0 && compare(at, oldEnd) <= 0) return false;
        }
        from = move(range.start, change, "right");
        to = move(range.end, change, "left");
        if (compare(to, from) < 0) from = to = move(range.start, change, "left");
        if (same(from, to) && textOnly(decoration)) continue;
      }
      const wanted = next[j++];
      if (!wanted) return false;
      if (from === range.start && to === range.end) {
        if (!equal(decoration, wanted)) return false;
      } else if (!equal({ ...decoration, range: { start: from, end: to } }, wanted)) return false;
    }
    if (j !== next.length) return false;
  }
  return true;
}

/**
 * The list to hand the editor for `next`, its text's lines being `lines`:
 * it changes only when the editor does not hold `next` already.
 */
export function followDecorations(
  next: () => EditorDecoration[],
  lines: () => readonly string[],
): () => EditorDecoration[] {
  const sent = signal<EditorDecoration[]>([]);
  let held: EditorDecoration[] = [];
  let text = untracked(lines);
  effect(() => {
    const list = next();
    const now = lines();
    untracked(() => {
      if (!editorHolds(held, text, now, list)) sent.set(list);
      held = list;
      text = now;
    });
  });
  return () => sent();
}
