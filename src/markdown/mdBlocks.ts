// A Markdown file's top-level blocks, and which of them a change touched, for
// showing the rendered new version of a changed Markdown file with its changed
// blocks marked.

import { changedLines } from "../diff/diff";

/** A block of the source: lines `from` to `to` (not included), from 0. */
export interface MdBlock {
  from: number;
  to: number;
  text: string;
  /** A change touched it. */
  changed: boolean;
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/**
 * Splits Markdown into blocks at blank lines, keeping a fenced code block
 * whole, blank lines and all.
 */
export function splitBlocks(text: string): { from: number; to: number }[] {
  const lines = text.split("\n");
  const blocks: { from: number; to: number }[] = [];
  let start = -1;
  let fence: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const f = FENCE.exec(line);
    if (fence !== null) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length && line.trim() === f[1]) fence = null;
      continue;
    }
    if (f) {
      if (start < 0) start = i;
      fence = f[1];
      continue;
    }
    if (line.trim() === "") {
      if (start >= 0) blocks.push({ from: start, to: i });
      start = -1;
    } else if (start < 0) start = i;
  }
  if (start >= 0) blocks.push({ from: start, to: lines.length });
  return blocks;
}

/**
 * The blocks of `newText`, each marked when the change from `oldText`
 * touched it. Lines only deleted mark the block they were deleted from (at
 * its start or end, the block they touch), the next one when they were
 * deleted between blocks, or the last one when deleted after it.
 */
export async function markdownBlocks(oldText: string, newText: string): Promise<MdBlock[]> {
  const lines = newText.split("\n");
  const changes = await changedLines(oldText, newText);
  const blocks = splitBlocks(newText);
  const marked = blocks.map((b, i) =>
    changes.some((c) => {
      if (c.from < c.to) return c.from < b.to && b.from < c.to;
      // Lines deleted before line `c.from`: at this block's start or end, in the gap before it, or after the last block.
      if (c.from >= b.from && c.from <= b.to) return true;
      const prevEnd = i === 0 ? -1 : blocks[i - 1].to;
      if (c.from < b.from && c.from > prevEnd) return true;
      return i === blocks.length - 1 && c.from > b.to;
    }),
  );
  return blocks.map((b, i) => ({ ...b, text: lines.slice(b.from, b.to).join("\n"), changed: marked[i] }));
}
