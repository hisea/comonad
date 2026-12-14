// Anchoring: finding an annotation's place again in a new version of its file.
//
// An annotation keeps the text it quotes and some context on each side. In the
// new text, every occurrence of the quote is a candidate; the one whose context
// matches the remembered context best wins, and among equals the one nearest
// the old place. When the quote no longer occurs, the annotation is stale: it
// keeps its old range and context, so it is found again if the quote comes back.
//
// An insertion at a position quotes nothing; its place is found by its context
// alone, the longest piece of it around the position that still occurs. So is
// a comment on removed code: its quote is the removed text, not in the file.
// One made in an empty text has no context, and is stale once there is text.

import { Anchors } from "comonad-native";
import {
  type Annotation,
  type Position,
  comparePositions,
  isRemoved,
  lineStarts,
  positionAt,
  quoteAt,
} from "./model";

export interface Anchored<A extends Annotation = Annotation> {
  /** The annotation with its range and context taken from the new text (unchanged when stale). */
  annotation: A;
  /** Its quote is no longer in the text. */
  stale: boolean;
}

/** The fewest characters of context that place an insertion at a position. */
const MIN_POINT_CONTEXT = 8;

/** Finds `annotation` in `text`, a version of its file. */
export function anchor<A extends Annotation>(annotation: A, text: string, starts = lineStarts(text)): Anchored<A> {
  const span = quoteSpan(annotation);
  const from = span > 0 ? bestOccurrence(annotation, text, starts) : bestPoint(annotation, text, starts);
  if (from === null) return { annotation, stale: true };
  const to = from + span;
  const range = { start: positionAt(starts, from), end: positionAt(starts, to) };
  const { before, after } = quoteAt(text, from, to);
  const same =
    comparePositions(range.start, annotation.range.start) === 0 &&
    comparePositions(range.end, annotation.range.end) === 0 &&
    before === annotation.before &&
    after === annotation.after;
  return { annotation: same ? annotation : { ...annotation, range, before, after }, stale: false };
}

/** Finds each of `annotations` in `text`, a version of their file, in Rust (`Anchors`): a large file with many annotations is otherwise a long loop of string searches on the UI thread. */
export async function anchorAll<A extends Annotation>(annotations: readonly A[], text: string): Promise<Anchored<A>[]> {
  if (annotations.length === 0) return [];
  const found = await Anchors.anchorAll(
    annotations.map((a) => ({
      startLine: a.range.start.line,
      startColumn: a.range.start.column,
      quote: a.quote,
      before: a.before,
      after: a.after,
      removed: isRemoved(a),
    })),
    text,
  );
  return annotations.map((a, i) => {
    const r = found[i];
    if (!r || r.stale) return { annotation: a, stale: true };
    const range = {
      start: { line: r.startLine, column: r.startColumn },
      end: { line: r.endLine, column: r.endColumn },
    };
    const same =
      comparePositions(range.start, a.range.start) === 0 &&
      comparePositions(range.end, a.range.end) === 0 &&
      r.before === a.before &&
      r.after === a.after;
    return { annotation: same ? a : { ...a, range, before: r.before, after: r.after }, stale: false };
  });
}

/** How much of the file an annotation covers: its quote, or nothing for a comment on removed code. */
function quoteSpan(a: Annotation): number {
  return isRemoved(a) ? 0 : a.quote.length;
}

/** The offset of the occurrence of the quote that fits best, or null when there is none. */
function bestOccurrence(a: Annotation, text: string, starts: readonly number[]): number | null {
  return pick(a, text, starts, occurrences(text, a.quote));
}

/**
 * The offsets in `text` where `needle` occurs, in order. None for an empty
 * needle: `indexOf("", i)` answers for every `i`, past the end too, so a loop
 * over it never ends.
 */
function occurrences(text: string, needle: string): number[] {
  const offsets: number[] = [];
  if (needle.length === 0) return offsets;
  for (let i = text.indexOf(needle); i !== -1; i = text.indexOf(needle, i + 1)) offsets.push(i);
  return offsets;
}

/**
 * The offset of an insertion at a position: where the most of its context
 * around the position still occurs, at least MIN_POINT_CONTEXT characters of it
 * (or all of it, when it has fewer), or null when it does not occur.
 */
function bestPoint(a: Annotation, text: string, starts: readonly number[]): number | null {
  // No context at all: it was made in an empty text (an empty file, or the
  // removed lines of a deleted one). Only an empty text is still that one;
  // nothing places it in any other.
  if (a.before.length + a.after.length === 0) return text.length === 0 ? 0 : null;
  let b = a.before.length;
  let f = a.after.length;
  const min = Math.min(MIN_POINT_CONTEXT, b + f);
  while (b + f >= min) {
    const left = a.before.slice(a.before.length - b);
    const needle = left + a.after.slice(0, f);
    const offsets = occurrences(text, needle).map((i) => i + b);
    if (offsets.length > 0) return pick(a, text, starts, offsets);
    if (b >= f) b--;
    else f--;
  }
  return null;
}

/** Of `offsets` where the quote occurs, the one whose context fits best, nearest the old place among equals. */
function pick(a: Annotation, text: string, starts: readonly number[], offsets: readonly number[]): number | null {
  let best: number | null = null;
  let bestScore = -1;
  let bestDistance: Position = { line: 0, column: 0 };
  for (const offset of offsets) {
    const end = offset + quoteSpan(a);
    const score =
      commonSuffixLength(text.slice(Math.max(0, offset - a.before.length), offset), a.before) +
      commonPrefixLength(text.slice(end, end + a.after.length), a.after);
    const pos = positionAt(starts, offset);
    const distance = {
      line: Math.abs(pos.line - a.range.start.line),
      column: Math.abs(pos.column - a.range.start.column),
    };
    if (score > bestScore || (score === bestScore && comparePositions(distance, bestDistance) < 0)) {
      best = offset;
      bestScore = score;
      bestDistance = distance;
    }
  }
  return best;
}

function commonSuffixLength(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
  return n;
}

function commonPrefixLength(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
}
