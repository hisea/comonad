// What the editor is handed to draw. It takes its decorations as one list,
// and carries those it has through each edit, so a new list is handed over only
// when it differs from what that leaves: typing inside a line sends nothing.
//
// A row of the editor is drawn again when the places in the list of the
// decorations over it change, and not when what is at a place does
// (docs/nsh-issues/editor-decorations.md). So a place in the list keeps one
// look for good: a decoration that goes leaves its place empty, a new one takes
// an empty place of its own look or a new one at the end. The rows whose
// decorations did not change then keep theirs where they were, and a new color
// is always at a new place.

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

/** Text colors only: nothing shows of one that covers no text. */
const textOnly = (d: EditorDecoration) => !d.gutter && !d.lineClass && !d.overviewRuler && !d.class;

const looks = new WeakMap<EditorDecoration, string>();

/** All of a decoration but where it is. */
function lookOf(decoration: EditorDecoration): string {
  let look = looks.get(decoration);
  if (look === undefined) {
    const { range: _, ...rest } = decoration;
    look = JSON.stringify(rest);
    looks.set(decoration, look);
  }
  return look;
}

/** What an empty place holds: it covers no text and draws nothing. */
const EMPTY: EditorDecoration = { range: { start: { line: 0, column: 0 }, end: { line: 0, column: 0 } } };

type Range = EditorDecoration["range"];

/**
 * Where `range` of an editor's decoration is after its text became another by
 * one of `ways`; `null` when that cannot be told.
 */
function carry(range: Range, ways: readonly Change[]): Range | null {
  let found: Range | null = null;
  for (const change of ways) {
    const { start, oldEnd, newEnd } = change;
    let { start: from, end: to } = range;
    // Most are on lines the edit is not on.
    if (to.line >= start.line && !(oldEnd.line === newEnd.line && from.line > oldEnd.line)) {
      // Text replaced by other text may have been several edits: what a mark
      // with an end in there became is not known.
      if (compare(start, oldEnd) < 0 && compare(start, newEnd) < 0) {
        for (const at of [from, to]) if (compare(at, start) >= 0 && compare(at, oldEnd) <= 0) return null;
      }
      from = move(range.start, change, "right");
      to = move(range.end, change, "left");
      if (compare(to, from) < 0) from = to = move(range.start, change, "left");
    }
    const moved = from === range.start && to === range.end ? range : { start: from, end: to };
    if (found && !(same(found.start, moved.start) && same(found.end, moved.end))) return null;
    found = moved;
  }
  return found ?? range;
}

/** The decorations an editor has, by their places in the list it was given. */
export class EditorPlaces {
  private list: EditorDecoration[] = [];
  /** Where the editor has each place's decoration now; `null`: the place is empty. */
  private ranges: (Range | null)[] = [];
  /** Each place's one look. */
  private looks: string[] = [];
  /** The place of each decoration of the last list asked for. */
  private order: number[] = [];

  /**
   * The list to hand an editor so that it has `next`, after its text's lines
   * became `after` from `before`; `null` when it has them already.
   */
  update(next: readonly EditorDecoration[], before: readonly string[], after: readonly string[]): EditorDecoration[] | null {
    const ways = before === after ? [] : changes(before, after);
    let unknown = false;
    let filled = 0;
    for (let at = 0; at < this.ranges.length; at++) {
      let range = this.ranges[at];
      if (range && ways.length > 0) {
        range = carry(range, ways);
        if (!range) unknown = true;
        // A color over no text shows nothing: its place is as good as empty.
        else if (same(range.start, range.end) && textOnly(this.list[at])) range = null;
        this.ranges[at] = range;
      }
      if (range) filled++;
    }
    const holds = (decoration: EditorDecoration, at: number) => {
      const range = this.ranges[at];
      return (
        !!range &&
        same(range.start, decoration.range.start) &&
        same(range.end, decoration.range.end) &&
        lookOf(decoration) === this.looks[at]
      );
    };
    // Typing: the same decorations, each where the editor has it.
    if (!unknown && next.length === this.order.length && filled === next.length && next.every((d, i) => holds(d, this.order[i]))) {
      return null;
    }

    // Most stay as they were: the same object, or one equal to what was at
    // its turn in the list before.
    const was = new Map<EditorDecoration, number>();
    for (const at of this.order) was.set(this.list[at], at);
    const taken = new Uint8Array(this.looks.length);
    let matched = 0;
    const left: number[] = [];
    const order = next.map((decoration, i) => {
      const at = was.get(decoration) ?? this.order[i];
      if (at !== undefined && !taken[at] && holds(decoration, at)) {
        taken[at] = 1;
        matched++;
        return at;
      }
      left.push(i);
      return -1;
    });
    // The rest may be anywhere among the places not taken.
    if (left.length > 0 && matched < filled) {
      const key = (look: string, { start, end }: Range) => `${start.line}:${start.column}:${end.line}:${end.column}:${look}`;
      const held = new Map<string, number[]>();
      this.ranges.forEach((range, at) => {
        if (!range || taken[at]) return;
        const id = key(this.looks[at], range);
        const places = held.get(id);
        if (places) places.push(at);
        else held.set(id, [at]);
      });
      for (const i of left) {
        const at = held.get(key(lookOf(next[i]), next[i].range))?.pop();
        if (at === undefined) continue;
        order[i] = at;
        taken[at] = 1;
        matched++;
      }
    }
    let changed = unknown || matched !== filled;
    // The rest take a place of their own look: an empty one, or a new one.
    const free = new Map<string, number[]>();
    for (let at = this.looks.length - 1; at >= 0; at--) {
      if (taken[at]) continue;
      const places = free.get(this.looks[at]);
      if (places) places.push(at);
      else free.set(this.looks[at], [at]);
    }
    // Classes over the same text apply in list order, so all but the colors
    // keep theirs: each takes a place after the one before it.
    let floor = -1;
    for (let i = 0; i < next.length; i++) {
      const ordered = !textOnly(next[i]);
      if (order[i] >= 0 && !(ordered && order[i] < floor)) {
        if (ordered) floor = order[i];
        continue;
      }
      changed = true;
      const look = lookOf(next[i]);
      const places = free.get(look);
      let at = places?.[places.length - 1];
      if (at !== undefined && !(ordered && at < floor)) places!.pop();
      else at = this.looks.push(look) - 1;
      order[i] = at;
      if (ordered) floor = at;
    }
    this.order = order;
    const list: EditorDecoration[] = new Array(this.looks.length).fill(EMPTY);
    const ranges: (Range | null)[] = new Array(this.looks.length).fill(null);
    next.forEach((decoration, i) => {
      list[order[i]] = decoration;
      ranges[order[i]] = decoration.range;
    });
    this.list = list;
    this.ranges = ranges;
    return changed ? list : null;
  }
}

/**
 * The list to hand the editor for `next`, its text's lines being `lines`:
 * it changes only when the editor does not have `next` already.
 */
export function followDecorations(
  next: () => EditorDecoration[],
  lines: () => readonly string[],
): () => EditorDecoration[] {
  const sent = signal<EditorDecoration[]>([]);
  const places = new EditorPlaces();
  let text = untracked(lines);
  effect(() => {
    const list = next();
    const now = lines();
    untracked(() => {
      const give = places.update(list, text, now);
      text = now;
      if (give) sent.set(give);
    });
  });
  return () => sent();
}
