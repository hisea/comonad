// Carries the colors of a parsed text over to the text as it is now, so that
// typing shows no uncolored row while the next parse runs: a line that did not
// change keeps its runs, wherever it moved to, and an edited line keeps those
// of the characters the edit left alone. A token grows with what is typed
// inside it and not with what is typed at its ends, as the editor moves it.

import type { HighlightRun } from "./highlight";

/**
 * `next` with `previous`'s object for every run that is where it was, in the
 * style it had; `previous` itself when that is all of them. Both are in line
 * and column order.
 */
export function keepRuns(previous: readonly HighlightRun[], next: readonly HighlightRun[]): readonly HighlightRun[] {
  if (previous === next) return next;
  let at = 0;
  let kept = 0;
  const out = next.map((run) => {
    let old = previous[at];
    while (old && (old.line < run.line || (old.line === run.line && old.start < run.start))) old = previous[++at];
    if (!old || old.line !== run.line || old.start !== run.start || old.end !== run.end || old.style !== run.style) return run;
    kept++;
    return old;
  });
  return kept === next.length && kept === previous.length ? previous : out;
}

/** How many characters `a` and `b` start with in common. */
function commonPrefix(a: string, b: string): number {
  const most = Math.min(a.length, b.length);
  let n = 0;
  while (n < most && a.charCodeAt(n) === b.charCodeAt(n)) n++;
  return n;
}

/** How many characters, at most `most`, `a` and `b` end with in common. */
function commonSuffix(a: string, b: string, most: number): number {
  let n = 0;
  while (n < most && a.charCodeAt(a.length - 1 - n) === b.charCodeAt(b.length - 1 - n)) n++;
  return n;
}

/**
 * `runs` of the text of lines `before`, in line order, as runs of `after`.
 * A run on an unchanged line that stays in place is the object it was. Only
 * the lines around the runs' are looked at: the runs are a window's.
 */
export function shiftRuns(
  runs: readonly HighlightRun[],
  before: readonly string[],
  after: readonly string[],
): readonly HighlightRun[] {
  if (before === after || runs.length === 0) return runs;
  // The lines the two texts start and end with in common.
  const most = Math.min(before.length, after.length);
  let head = 0;
  let tail = 0;
  // With as many lines as before, typing, each line is compared with itself:
  // only the runs' lines are read, not the whole text.
  if (before.length !== after.length) {
    while (head < most && before[head] === after[head]) head++;
    while (tail < most - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
  }
  const oldEnd = before.length - tail;
  const newEnd = after.length - tail;
  const delta = after.length - before.length;

  const ofLine = new Map<number, HighlightRun[]>();
  // Where each changed line with colors was, by its text: a moved line keeps them.
  const moved = new Map<string, number>();
  for (const run of runs) {
    const list = ofLine.get(run.line);
    if (list) {
      list.push(run);
      continue;
    }
    ofLine.set(run.line, [run]);
    if (run.line >= head && run.line < oldEnd) moved.set(before[run.line], run.line);
  }

  const out: HighlightRun[] = [];
  const keep = (from: number, to: number) => {
    for (const run of ofLine.get(from) ?? []) out.push(from === to ? run : { ...run, line: to });
  };
  const first = Math.max(0, runs[0].line - Math.abs(delta));
  const last = Math.min(after.length - 1, runs[runs.length - 1].line + Math.abs(delta));
  for (let line = first; line <= last; line++) {
    if (line < head) {
      keep(line, line);
      continue;
    }
    if (line >= newEnd) {
      keep(line - delta, line);
      continue;
    }
    // A changed line. Its start is compared with the old line as far from
    // the start of the change, its end with the one as far from the end:
    // the same line when typing, two when a line is split or joined.
    const text = after[line];
    const a = line < oldEnd ? line : -1;
    const found = a >= 0 && before[a] === text ? a : moved.get(text);
    if (found !== undefined) {
      keep(found, line);
      continue;
    }
    const counterpart = oldEnd - (newEnd - line);
    const b = counterpart >= head ? counterpart : -1;
    const prefix = a >= 0 ? commonPrefix(before[a], text) : 0;
    let suffix = 0;
    let shift = 0;
    let cut = 0;
    if (b >= 0) {
      const old = before[b];
      const room = a === b ? Math.min(old.length, text.length) - prefix : Math.min(old.length, text.length - prefix);
      suffix = commonSuffix(old, text, room);
      shift = text.length - old.length;
      cut = old.length - suffix;
    }
    // A run around the whole edit grows or shrinks with it.
    const around = a >= 0 && a === b ? ofLine.get(a)?.find((r) => r.start < prefix && r.end > cut) : undefined;
    for (const run of a >= 0 ? (ofLine.get(a) ?? []) : []) {
      if (run === around) break;
      if (run.start >= prefix) break;
      out.push({ line, start: run.start, end: Math.min(run.end, prefix), style: run.style });
    }
    if (around) out.push({ line, start: around.start, end: around.end + shift, style: around.style });
    for (const run of b >= 0 ? (ofLine.get(b) ?? []) : []) {
      if (run === around || run.end <= cut) continue;
      out.push({ line, start: Math.max(run.start, cut) + shift, end: run.end + shift, style: run.style });
    }
  }
  return out;
}
