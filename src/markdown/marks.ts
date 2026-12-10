// How annotations are drawn in the rendered view of a Markdown file: which
// blocks they mark, in which colors, and which block their card goes under.
// The code view's colors (`annotations/draw.ts`), as CSS colors: a rendered
// document's highlights take a color, not a class.

import { annotationLine, blockLine } from "../annotations/draw";
import type { Annotation, Range } from "../annotations/model";
import type { MdBlock } from "./blocks";
import { offsetInBlock } from "./selection";
import type { Mark, MarkStyle } from "./sourceMap";

type Tone = "pending" | "sent" | "handled";

const LIGHT: Record<"comment" | "deletion", Record<Tone, MarkStyle>> & { draft: MarkStyle } = {
  comment: {
    pending: { kind: "highlight", background: "rgba(253, 224, 71, 0.55)" },
    sent: { kind: "highlight", background: "rgba(253, 224, 71, 0.25)" },
    handled: { kind: "highlight", background: "rgba(253, 224, 71, 0.12)" },
  },
  deletion: {
    pending: { kind: "strike", background: "rgba(239, 68, 68, 0.15)", color: "#b91c1c" },
    sent: { kind: "strike", background: "rgba(239, 68, 68, 0.06)", color: "rgba(185, 28, 28, 0.6)" },
    handled: { kind: "strike", background: "rgba(0, 0, 0, 0)", color: "rgba(185, 28, 28, 0.4)" },
  },
  draft: { kind: "highlight", background: "rgba(56, 189, 248, 0.3)" },
};

const DARK: typeof LIGHT = {
  comment: {
    pending: { kind: "highlight", background: "rgba(250, 204, 21, 0.3)" },
    sent: { kind: "highlight", background: "rgba(250, 204, 21, 0.14)" },
    handled: { kind: "highlight", background: "rgba(250, 204, 21, 0.07)" },
  },
  deletion: {
    pending: { kind: "strike", background: "rgba(239, 68, 68, 0.25)", color: "#fca5a5" },
    sent: { kind: "strike", background: "rgba(239, 68, 68, 0.1)", color: "rgba(252, 165, 165, 0.6)" },
    handled: { kind: "strike", background: "rgba(0, 0, 0, 0)", color: "rgba(252, 165, 165, 0.4)" },
  },
  draft: { kind: "highlight", background: "rgba(56, 189, 248, 0.25)" },
};

/** The colors of the marks, in the light or the dark appearance. */
export function markColors(dark: boolean): typeof LIGHT {
  return dark ? DARK : LIGHT;
}

/** Find's matches: every one tinted, the current one stronger. */
const FOUND = {
  light: {
    match: { kind: "highlight", background: "rgba(245, 158, 11, 0.3)" },
    current: { kind: "highlight", background: "rgba(249, 115, 22, 0.65)" },
  },
  dark: {
    match: { kind: "highlight", background: "rgba(245, 158, 11, 0.28)" },
    current: { kind: "highlight", background: "rgba(251, 146, 60, 0.6)" },
  },
} satisfies Record<string, Record<"match" | "current", MarkStyle>>;

/** The colors of find's matches, in the light or the dark appearance. */
export function foundColors(dark: boolean): Record<"match" | "current", MarkStyle> {
  return dark ? FOUND.dark : FOUND.light;
}

const tone = (a: Annotation): Tone => (a.status === "resolved" ? "handled" : a.status);

/**
 * The marks of `live` (the annotations found in the file) and of the draft's
 * range in `block`: comments highlighted, deletions struck. An insertion and
 * a comment on removed code mark no text: their card says it.
 */
export function blockMarks(block: MdBlock, live: readonly Annotation[], draft: Range | null, dark: boolean): Mark[] {
  const colors = markColors(dark);
  const touches = (r: Range) => r.start.line <= block.endLine && r.end.line >= block.startLine;
  const mark = (r: Range, style: MarkStyle): Mark => ({
    start: offsetInBlock(block, r.start),
    end: offsetInBlock(block, r.end),
    style,
  });
  const out: Mark[] = [];
  for (const a of live) {
    if (!touches(a.range)) continue;
    if (a.kind === "comment" && !a.removed) out.push(mark(a.range, colors.comment[tone(a)]));
    else if (a.kind === "deletion") out.push(mark(a.range, colors.deletion[tone(a)]));
  }
  if (draft && touches(draft)) out.push(mark(draft, colors.draft));
  return out.filter((m) => m.end > m.start);
}

/** The index of the block a card about `line` goes under: the one holding it, else the last one before it (0 without one). */
export function cardBlock(blocks: readonly MdBlock[], line: number): number {
  let lo = 0;
  let hi = blocks.length - 1;
  let found = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (blocks[mid].startLine <= line) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

/** The keys of the blocks the cards of `live` go under, each with its annotations in order. */
export function cardsByBlock(blocks: readonly MdBlock[], live: readonly Annotation[]): Map<string, Annotation[]> {
  const out = new Map<string, Annotation[]>();
  if (blocks.length === 0) return out;
  const sorted = live.slice().sort((a, b) => annotationLine(a) - annotationLine(b) || a.range.start.column - b.range.start.column);
  for (const a of sorted) {
    const key = blocks[cardBlock(blocks, annotationLine(a))].key;
    const list = out.get(key);
    if (list) list.push(a);
    else out.set(key, [a]);
  }
  return out;
}

/** The line a draft's form stands under, as its card will. */
export function draftLine(kind: Annotation["kind"], range: Range): number {
  return kind === "insertion" ? range.start.line : blockLine(range);
}
