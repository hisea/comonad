// The arithmetic behind the diff's gutter: every row the view draws, its
// height and its line numbers, in one prefix-sum table. The editor lays rows
// out at fixed heights (the diff never wraps), so the view places the numbers
// from this table instead of measuring rows after every scroll.

import type { DiffAnnotation, DiffHunk, DiffSide, EditorBlock, EditorFoldRange } from "nsh/base";
import { lineFate } from "./diffAnnotations";
import type { CollapsedRegion } from "./diffRows";


/** A row of one side of the diff, as the gutter draws it. */
export interface DiffRow {
  kind: "line" | "removed" | "separator";
  /** The side whose text the row belongs to. */
  side: DiffSide;
  /** The line in that side's text; a separator's first hidden line. */
  line: number;
  /** Its old line number, 1-based, or null where it has none. */
  oldNumber: number | null;
  /** Its new line number, 1-based, or null where it has none. */
  newNumber: number | null;
  /** A removed line, drawn inside a removed block rather than the text. */
  removed: boolean;
  /** Its top in the content, from 0. */
  top: number;
  /** Its height: a text or separator row's line height. */
  height: number;
  /** The collapsed region a separator stands for. */
  region?: CollapsedRegion;
}

/** The rows of one side, in order, and the content's height. */
export interface DiffRowTable {
  rows: DiffRow[];
  height: number;
  /** The first text row at or after each row, or -1; `topLineAt` reads it instead of scanning a removed block. */
  nextText: number[];
  /** The last text row, or -1. */
  lastText: number;
}

/** A row inside a block, at its offset from the block's top. */
export interface BlockRow {
  side: DiffSide;
  line: number;
  offset: number;
  height: number;
  oldNumber: number | null;
  newNumber: number | null;
  removed: boolean;
}

/** Room an editor block adds to its line, with the removed lines it draws. */
export interface RowBlock {
  line: number;
  placement: "above" | "below";
  height: number;
  rows?: readonly BlockRow[];
}

export interface RowTableInput {
  /** The side whose text rows the table numbers. */
  side: DiffSide;
  /** How many lines the editor's text has (the native diff's count). */
  lines: number;
  /** The text has no file lines: its one blank editor row gets no number. */
  empty: boolean;
  folds: readonly EditorFoldRange[];
  regions: readonly CollapsedRegion[];
  blocks: readonly RowBlock[];
  lineHeight: number;
  /** The numbers of a text row; a side the row has none on is null. */
  numbers: (line: number) => { oldNumber: number | null; newNumber: number | null };
}

function blockLine(block: { line: number }, lines: number): number {
  return Math.max(0, Math.min(block.line, Math.max(0, lines - 1)));
}

/**
 * One side's row table: text rows (the first line of each fold stays), the
 * blocks at their lines, and a separator row in place of each collapsed
 * region's first line. A fold hides its later lines and their blocks, as the
 * editor does.
 */
export function buildRowTable(input: RowTableInput): DiffRowTable {
  const rows: DiffRow[] = [];
  const lineHeight = Math.max(1, input.lineHeight);
  let top = 0;
  let fold = 0;
  const folds = [...input.folds].sort((a, b) => a.startLine - b.startLine);
  const above = new Map<number, RowBlock[]>();
  const below = new Map<number, RowBlock[]>();
  for (const block of input.blocks) {
    const map = block.placement === "above" ? above : below;
    const line = blockLine(block, input.lines);
    const at = map.get(line);
    if (at) at.push(block);
    else map.set(line, [block]);
  }
  const regions = new Map(input.regions.map((region) => [region.start, region] as const));

  const addBlock = (block: RowBlock) => {
    for (const row of block.rows ?? []) {
      rows.push({
        kind: row.removed ? "removed" : "line",
        side: row.side,
        line: row.line,
        oldNumber: row.oldNumber,
        newNumber: row.newNumber,
        removed: row.removed,
        top: top + row.offset,
        height: row.height,
      });
    }
    top += block.height;
  };

  for (let line = 0; line < input.lines; line++) {
    while (fold < folds.length && line > folds[fold].endLine) fold++;
    const hidden = fold < folds.length && line > folds[fold].startLine && line <= folds[fold].endLine;
    if (hidden) continue;
    for (const block of above.get(line) ?? []) addBlock(block);
    const region = regions.get(line);
    if (region) {
      rows.push({
        kind: "separator",
        side: region.side,
        line,
        oldNumber: null,
        newNumber: null,
        removed: false,
        top,
        height: lineHeight,
        region,
      });
    } else {
      const numbers = input.empty ? { oldNumber: null, newNumber: null } : input.numbers(line);
      rows.push({
        kind: "line",
        side: input.side,
        line,
        oldNumber: numbers.oldNumber,
        newNumber: numbers.newNumber,
        removed: false,
        top,
        height: lineHeight,
      });
    }
    top += lineHeight;
    for (const block of below.get(line) ?? []) addBlock(block);
  }
  // A block past the text's last line was clamped to its last line above; a
  // text with no rows at all still has the editor's one empty row.
  const nextText = new Array<number>(rows.length).fill(-1);
  let next = -1;
  let lastText = -1;
  for (let i = rows.length - 1; i >= 0; i--) {
    if (rows[i].kind !== "removed") {
      next = i;
      if (lastText < 0) lastText = i;
    }
    nextText[i] = next;
  }
  return { rows, height: top, nextText, lastText };
}

/** The first row whose bottom is past `at`, by binary search. */
function firstRowAt(table: DiffRowTable, at: number): number {
  let low = 0;
  let high = table.rows.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (table.rows[mid].top + table.rows[mid].height <= at) low = mid + 1;
    else high = mid;
  }
  return low;
}

/**
 * The rows that touch `[top, bottom)`, with `margin` points of room beside
 * them: a binary search and the visible slice, never the whole table.
 */
export function visibleRows(table: DiffRowTable, top: number, bottom: number, margin = 0): DiffRow[] {
  const at = Math.max(0, top - margin);
  const end = Math.max(at, bottom + margin);
  const out: DiffRow[] = [];
  for (let i = firstRowAt(table, at); i < table.rows.length && table.rows[i].top < end; i++) out.push(table.rows[i]);
  return out;
}

/** Where the editor puts a block for a line of a text with `lines` lines. */
export function blockAt(start: number, lines: number): { line: number; placement: "above" | "below" } {
  if (start < lines) return { line: Math.max(0, start), placement: "above" };
  return { line: Math.max(0, lines - 1), placement: "below" };
}

/** `line` of the new text as the same line of the old text, or null when the change added or replaced it. */
export function keptOldLine(hunks: readonly DiffHunk[], line: number): number | null {
  const fate = lineFate(hunks, "new", line);
  return fate.kind === "kept" ? fate.line : null;
}

/** The removed lines of a hunk as block rows, with the annotations under them. */
export function removedRows(
  hunk: DiffHunk,
  annotations: readonly DiffAnnotation[],
  annotationHeight: (value: DiffAnnotation) => number,
  lineHeight: number,
  lines: number,
): RowBlock {
  const inside = annotations.filter(
    (a) => a.side === "old" && a.line >= hunk.oldStart && a.line < hunk.oldStart + hunk.oldLines,
  );
  const rows: BlockRow[] = [];
  let offset = 0;
  for (let i = 0; i < hunk.oldLines; i++) {
    const line = hunk.oldStart + i;
    rows.push({
      side: "old",
      line,
      offset,
      height: lineHeight,
      oldNumber: line + 1,
      newNumber: null,
      removed: true,
    });
    offset += lineHeight;
    for (const a of inside) if (a.line === line) offset += annotationHeight(a);
  }
  return { ...blockAt(hunk.newStart, lines), height: offset, rows };
}

/** A block's line, placement and height as a row block (no removed lines inside). */
export function plainBlock(block: EditorBlock): RowBlock {
  return { line: block.line, placement: block.placement ?? "below", height: block.height };
}

/** The first text line at or below `top` in a row table (a removed row steps to its new line). */
export function topLineAt(table: DiffRowTable, top: number, fallback = 0): number {
  const at = firstRowAt(table, top);
  const index = at < table.nextText.length ? table.nextText[at] : -1;
  if (index >= 0) return table.rows[index].line;
  if (top >= table.height && table.lastText >= 0) return table.rows[table.lastText].line;
  return table.rows[0]?.line ?? fallback;
}
