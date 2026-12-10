// A selection in the rendered view of a Markdown file, placed in the file's
// source. The view's selection names the block each end is in and the offset
// in that block's text (`TextSelectionEndpoint`); the offset may be a few
// units off (docs/nsh-spike-report.md, rough edge 4), so it is checked against
// the selected text and moved to where that text is. A selection that cannot
// be placed for sure is not placed: the view says so.

import type { Position, Range } from "../annotations/model";
import type { MdBlock } from "./blocks";
import { mermaidSource } from "./diagrams";
import { type BlockMap, placeEnd, placeInBlock, placeStart } from "./sourceMap";

/** One end of a selection: the block's key and the offset in its text. */
export interface Endpoint {
  key: string;
  offset: number;
}

/** A selection of the rendered view, as the platform reports it. */
export interface RenderedSelection {
  text: string;
  anchor?: Endpoint | null;
  focus?: Endpoint | null;
}

/** A selection placed in the source, or why it is not. */
export type Placement = { ok: true; range: Range } | { ok: false; reason: string };

/** The position of `offset` in `block`'s source. */
export function positionInBlock(block: MdBlock, offset: number): Position {
  const before = block.source.slice(0, offset);
  const nl = before.lastIndexOf("\n");
  let line = 0;
  for (let k = before.indexOf("\n"); k !== -1; k = before.indexOf("\n", k + 1)) line++;
  return { line: block.startLine + line, column: offset - (nl + 1) };
}

/** The offset in `block`'s source of `pos`, a position of the file: clamped to the block. */
export function offsetInBlock(block: MdBlock, pos: Position): number {
  if (pos.line < block.startLine) return 0;
  if (pos.line > block.endLine) return block.source.length;
  const lines = block.source.split("\n");
  let offset = 0;
  for (let l = block.startLine; l < pos.line; l++) offset += lines[l - block.startLine].length + 1;
  return offset + Math.min(pos.column, lines[pos.line - block.startLine].length);
}

/** A diagram's source in its block: the lines between its fences. */
export function diagramRange(block: MdBlock): Range {
  const lines = block.source.split("\n");
  const body = mermaidSource(block) ?? "";
  const count = body.split("\n").length;
  const last = Math.min(block.startLine + count, block.endLine);
  return {
    start: { line: block.startLine + 1, column: 0 },
    end: { line: last, column: lines[last - block.startLine]?.length ?? 0 },
  };
}

const UNPLACED = "This selection cannot be placed in the Markdown source for sure. Select it in Source mode.";

/**
 * Places `sel` in the source of the file whose blocks are `blocks`; `mapOf`
 * gives a block's map, `null` for a diagram (selected on its card, it stands
 * for its whole source). `null` when nothing is selected, or only text outside
 * the blocks' own (an annotation's card under a block).
 */
export function placeSelection(
  sel: RenderedSelection,
  blocks: readonly MdBlock[],
  mapOf: (b: MdBlock) => BlockMap | null,
): Placement | null {
  if (!sel.text.trim()) return null;
  const { anchor, focus } = sel;
  if (!anchor || !focus) return { ok: false, reason: UNPLACED };
  let a = { index: blocks.findIndex((b) => b.key === anchor.key), offset: anchor.offset };
  let z = { index: blocks.findIndex((b) => b.key === focus.key), offset: focus.offset };
  if (a.index < 0 || z.index < 0) return { ok: false, reason: "The file changed under this selection. Select it again." };
  if (z.index < a.index || (z.index === a.index && z.offset < a.offset)) [a, z] = [z, a];

  // The ends in the rendered text: [block index, offset in its map's text]; a diagram's at its source's ends.
  let start: { index: number; at: number } | Position;
  let end: { index: number; at: number } | Position;
  const A = blocks[a.index];
  const Z = blocks[z.index];
  const mapA = mapOf(A);
  const mapZ = mapOf(Z);
  if (a.index === z.index) {
    if (!mapA) return { ok: true, range: diagramRange(A) };
    const placed = placeInBlock(mapA.text, sel.text, a.offset);
    if (!placed) {
      // Both ends past the block's text: the selection is in a card under it.
      if (a.offset >= mapA.text.length) return null;
      return { ok: false, reason: UNPLACED };
    }
    start = { index: a.index, at: placed.from };
    end = { index: a.index, at: placed.to };
  } else {
    if (!mapA) start = diagramRange(A).start;
    else {
      const s = placeStart(mapA.text, sel.text, a.offset);
      if (s !== null) start = { index: a.index, at: s };
      // Started in a card under the block: from the next block.
      else if (a.offset >= mapA.text.length) start = { index: a.index + 1, at: 0 };
      else return { ok: false, reason: UNPLACED };
    }
    if (!mapZ) end = diagramRange(Z).end;
    else {
      const e = placeEnd(mapZ.text, sel.text, z.offset);
      if (e !== null) end = { index: z.index, at: e };
      // Ended in a card under the block: at the end of its text.
      else if (z.offset >= mapZ.text.length) end = { index: z.index, at: mapZ.text.length };
      else return { ok: false, reason: UNPLACED };
    }
  }

  const from = "line" in start ? start : firstMapped(blocks, mapOf, start.index, start.at, z.index);
  const to = "line" in end ? end : lastMapped(blocks, mapOf, end.index, end.at, a.index);
  if (typeof from === "string") return { ok: false, reason: from };
  if (typeof to === "string") return { ok: false, reason: to };
  if (from.line > to.line || (from.line === to.line && from.column >= to.column)) return null;
  return { ok: true, range: { start: from, end: to } };
}

const NO_PLACE = "The selection starts or ends on text that has no exact place in the Markdown source. Select a little more, or less.";

/** The source position of the first unit of the selection, from `at` in block `index` (on to block `last`). */
function firstMapped(
  blocks: readonly MdBlock[],
  mapOf: (b: MdBlock) => BlockMap | null,
  index: number,
  at: number,
  last: number,
): Position | string {
  for (let i = index; i <= last; i++) {
    const b = blocks[i];
    const map = mapOf(b);
    if (!map) return diagramRange(b).start;
    for (let k = i === index ? at : 0; k < map.text.length; k++) {
      if (/\s/.test(map.text[k])) continue;
      return map.source[k] < 0 ? NO_PLACE : positionInBlock(b, map.source[k]);
    }
  }
  return UNPLACED;
}

/** The source position just after the last unit of the selection, before `at` in block `index` (back to block `first`). */
function lastMapped(
  blocks: readonly MdBlock[],
  mapOf: (b: MdBlock) => BlockMap | null,
  index: number,
  at: number,
  first: number,
): Position | string {
  for (let i = index; i >= first; i--) {
    const b = blocks[i];
    const map = mapOf(b);
    if (!map) return diagramRange(b).end;
    for (let k = (i === index ? at : map.text.length) - 1; k >= 0; k--) {
      if (/\s/.test(map.text[k])) continue;
      return map.source[k] < 0 ? NO_PLACE : positionInBlock(b, map.source[k] + 1);
    }
  }
  return UNPLACED;
}
