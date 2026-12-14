// Splits Markdown source into its top-level blocks, each with the source lines
// it came from. The rendered view shows each block on its own, so a place in
// the rendered text can be traced back to the source lines (the annotations of
// a Markdown file build on this).
//
// It follows CommonMark and GitHub's tables as far as top-level boundaries go:
// where one block ends and the next starts. What is inside a block is left to
// the renderer.

import { NUL } from "../app/nulChar";

/** What a top-level block is. */
export type BlockKind =
  | "frontMatter"
  | "heading"
  | "paragraph"
  | "list"
  | "table"
  | "code"
  | "blockquote"
  | "rule"
  | "html";

export interface MdBlock {
  /**
   * Its key: the same for the same source, wherever it moves in the file, and
   * unique in the file (a repeated block gets a count).
   */
  key: string;
  kind: BlockKind;
  /** Its first source line, from 0. */
  startLine: number;
  /** Its last source line, inclusive. */
  endLine: number;
  /** Its source lines, joined with "\n" (line ends normalized). */
  source: string;
}

/** The lines of `text`, with "\r\n" and "\r" line ends read as "\n". */
export function sourceLines(text: string): string[] {
  return text.includes("\r") ? text.split(/\r\n|\r|\n/) : text.split("\n");
}

/** The width of the leading white space of `line`, tabs to the next multiple of 4. */
export function indentOf(line: string): number {
  let w = 0;
  for (const c of line) {
    if (c === " ") w++;
    else if (c === "\t") w += 4 - (w % 4);
    else break;
  }
  return w;
}

const isBlank = (line: string) => line.trim() === "";

const ATX = /^ {0,3}#{1,6}(?:[ \t]|$)/;
const FENCE_OPEN = /^( {0,3})(`{3,}|~{3,})(.*)$/;
const RULE = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const SETEXT = /^ {0,3}(?:=+|-+)[ \t]*$/;
const QUOTE = /^ {0,3}>/;
const BULLET = /^( {0,3})([-+*])([ \t]+|$)/;
const ORDERED = /^( {0,3})(\d{1,9})([.)])([ \t]+|$)/;
/** An HTML tag alone on its line (CommonMark's type 7): it starts a block, but does not end a paragraph. */
const HTML_TAG_LINE = /^ {0,3}(?:<[a-zA-Z][\w-]*(?:\s+[^<>]*)?\/?>|<\/[a-zA-Z][\w-]*\s*>)\s*$/;
const HTML_RAW = /^ {0,3}<(script|pre|style|textarea)(?:[\s>]|$)/i;
const DELIMITER_ROW = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;

/** An opening fence: its character, length, indent and info string; `null` if `line` opens none. */
export function fenceOpen(line: string): { char: string; length: number; indent: number; info: string } | null {
  const m = FENCE_OPEN.exec(line);
  if (!m) return null;
  // A backtick fence's info string has no backticks.
  if (m[2][0] === "`" && m[3].includes("`")) return null;
  return { char: m[2][0], length: m[2].length, indent: m[1].length, info: m[3].trim() };
}

/** Whether `line` closes a fence opened with `fence` (its indent already taken off). */
export function closesFence(line: string, fence: { char: string; length: number }): boolean {
  const t = line.replace(/^ {0,3}/, "");
  if (!t.startsWith(fence.char.repeat(fence.length))) return false;
  const rest = t.replace(fence.char === "`" ? /^`+/ : /^~+/, "");
  return rest.trim() === "";
}

/** A list item's marker on `line`: its kind (the bullet, or the ordered delimiter), number and content indent. */
export interface Marker {
  type: string;
  ordered: boolean;
  start: number;
  /** Where the item's content starts: lines indented this far belong to it. */
  contentIndent: number;
  /** Whether the item has nothing after its marker. */
  empty: boolean;
}

export function listMarker(line: string): Marker | null {
  if (RULE.test(line)) return null;
  const b = BULLET.exec(line);
  const o = b ? null : ORDERED.exec(line);
  const m = b ?? o;
  if (!m) return null;
  const marker = b ? b[1].length + 1 : o![1].length + o![2].length + 1;
  const spaces = (b ? b[3] : o![4]).replace(/\t/g, "    ").length;
  const empty = isBlank(line.slice(m[0].length));
  // Content after 5 or more spaces is indented code: the item's content starts one space after the marker.
  const contentIndent = empty || spaces > 4 ? marker + 1 : marker + spaces;
  return {
    type: b ? b[2] : o![3],
    ordered: !b,
    start: o ? Number(o[2]) : 1,
    contentIndent,
    empty,
  };
}

/** The cells of a table row (its outer pipes dropped, escaped pipes kept). */
function cellCount(line: string): number {
  let t = line.trim();
  if (t.startsWith("|")) t = t.slice(1);
  if (t.endsWith("|") && !t.endsWith("\\|")) t = t.slice(0, -1);
  return t.split(/(?<!\\)\|/).length;
}

/** Whether lines `i` and `i + 1` start a table: a row with pipes, then a delimiter row of as many cells. */
function tableStart(lines: string[], i: number): boolean {
  const head = lines[i];
  const delim = lines[i + 1];
  if (delim === undefined || indentOf(head) > 3) return false;
  if (!head.includes("|") || !delim.includes("|") || !DELIMITER_ROW.test(delim)) return false;
  return cellCount(head) === cellCount(delim);
}

/** Whether `line` (after a paragraph line) starts a block that ends the paragraph. */
function interruptsParagraph(lines: string[], i: number): boolean {
  const line = lines[i];
  if (indentOf(line) > 3) return false;
  if (ATX.test(line) || fenceOpen(line) || QUOTE.test(line) || RULE.test(line)) return true;
  if (isBlockTag(line)) return true;
  const m = listMarker(line);
  // An empty item, or a numbered one not starting at 1, does not end a paragraph.
  if (m && !m.empty && (!m.ordered || m.start === 1)) return true;
  return tableStart(lines, i);
}

/** HTML block tags (CommonMark's type 6): they start a block anywhere, also after a paragraph line. */
const BLOCK_TAGS = new Set(
  (
    "address article aside base basefont blockquote body caption center col colgroup dd details dialog dir div dl dt " +
    "fieldset figcaption figure footer form frame frameset h1 h2 h3 h4 h5 h6 head header hr html iframe legend li link " +
    "main menu menuitem nav noframes ol optgroup option p param search section summary table tbody td tfoot th thead " +
    "title tr track ul"
  ).split(" "),
);

function isBlockTag(line: string): boolean {
  const m = /^ {0,3}<\/?([a-zA-Z][\w-]*)/.exec(line);
  if (m && BLOCK_TAGS.has(m[1].toLowerCase())) return true;
  return /^ {0,3}<(?:!--|\?|![A-Za-z]|!\[CDATA\[)/.test(line) || HTML_RAW.test(line);
}

/** Where an HTML block starting at `i` ends (inclusive). */
function htmlEnd(lines: string[], i: number): number {
  const line = lines[i];
  const raw = HTML_RAW.exec(line);
  const ender = raw
    ? new RegExp(`</${raw[1]}>`, "i")
    : /^ {0,3}<!--/.test(line)
      ? /-->/
      : /^ {0,3}<\?/.test(line)
        ? /\?>/
        : /^ {0,3}<!\[CDATA\[/.test(line)
          ? /\]\]>/
          : /^ {0,3}<![A-Za-z]/.test(line)
            ? />/
            : null;
  if (ender) {
    for (let j = i; j < lines.length; j++) if (ender.test(j === i ? line.replace(/^ {0,3}<(?:!--|\?|!)/, "") : lines[j])) return j;
    return lines.length - 1;
  }
  let j = i;
  while (j + 1 < lines.length && !isBlank(lines[j + 1])) j++;
  return j;
}

/** Where a fenced code block opened at `i` ends (inclusive); an unclosed one runs to the end. */
function fenceEnd(lines: string[], i: number, fence: { char: string; length: number }): number {
  for (let j = i + 1; j < lines.length; j++) if (closesFence(lines[j], fence)) return j;
  return lines.length - 1;
}

/** Where a list starting at `i` with `first` ends (inclusive). */
function listEnd(lines: string[], i: number, first: Marker): number {
  // The content indent of the item the lines go to, from the line's start.
  let content = first.contentIndent;
  let end = i;
  let blank = false;
  // An item that is only its marker so far: after a blank line, nothing more goes in it.
  let emptyItem = first.empty;
  // A fence open inside an item: its lines are code, whatever they look like.
  let fence: { char: string; length: number; indent: number } | null = null;
  const openFence = (line: string) => {
    const f = fenceOpen(stripIndent(line, content));
    fence = f ? { ...f, indent: content } : null;
  };
  if (!first.empty) openFence(lines[i]);

  for (let j = i + 1; j < lines.length; j++) {
    const line = lines[j];
    const open = fence as { char: string; length: number; indent: number } | null;
    if (open) {
      if (isBlank(line)) continue;
      if (indentOf(line) >= open.indent) {
        if (closesFence(stripIndent(line, open.indent), open)) fence = null;
        end = j;
        blank = false;
        continue;
      }
      // Less indented than the item: the fence and the item end (CommonMark).
      fence = null;
    }
    if (isBlank(line)) {
      blank = true;
      continue;
    }
    const indent = indentOf(line);
    if (indent >= content && !(emptyItem && blank)) {
      // The item's own content.
      end = j;
      blank = false;
      emptyItem = false;
      openFence(line);
      continue;
    }
    const m = indent < content ? listMarker(line) : null;
    // An item of another kind starts another list.
    if (m && m.type !== first.type) break;
    if (m) {
      // The next item of the same list.
      content = m.contentIndent;
      emptyItem = m.empty;
      end = j;
      blank = false;
      if (m.empty) fence = null;
      else openFence(line);
      continue;
    }
    if (!blank && !interruptsParagraph(lines, j) && !SETEXT.test(line) && lastIsParagraph(lines, end)) {
      // A lazy continuation of the paragraph the item ends with.
      end = j;
      continue;
    }
    break;
  }
  return end;
}

/** `line` with up to `n` columns of indent taken off. */
export function stripIndent(line: string, n: number): string {
  let w = 0;
  let k = 0;
  while (k < line.length && w < n) {
    if (line[k] === " ") w++;
    else if (line[k] === "\t") w += 4 - (w % 4);
    else break;
    k++;
  }
  return line.slice(k);
}

/** Whether line `j` reads as paragraph text (for lazy continuation): not a fence, rule or heading. */
function lastIsParagraph(lines: string[], j: number): boolean {
  const t = stripIndent(lines[j], 64);
  if (t === "" || /^(`{3,}|~{3,})/.test(t) || ATX.test(t) || RULE.test(t)) return false;
  const m = listMarker(lines[j]);
  return !m || !m.empty;
}

/** Where a block quote starting at `i` ends (inclusive). */
function quoteEnd(lines: string[], i: number): number {
  let end = i;
  // A fence inside the quote: its `>` lines are code.
  let fence: { char: string; length: number } | null = null;
  const inner = (line: string) => line.replace(/^ {0,3}> ?/, "");
  const f0 = fenceOpen(inner(lines[i]));
  if (f0) fence = f0;
  for (let j = i + 1; j < lines.length; j++) {
    const line = lines[j];
    if (QUOTE.test(line)) {
      const body = inner(line);
      if (fence) {
        if (closesFence(body, fence)) fence = null;
      } else {
        const f = fenceOpen(body);
        if (f) fence = f;
      }
      end = j;
      continue;
    }
    // A lazy continuation of a paragraph in the quote.
    if (!isBlank(line) && !fence && !interruptsParagraph(lines, j) && !isBlank(inner(lines[end])) && lastIsParagraph([inner(lines[end])], 0)) {
      end = j;
      continue;
    }
    break;
  }
  return end;
}

/** Where a front matter block at the top ends (inclusive), or -1 for none. */
function frontMatterEnd(lines: string[]): number {
  const open = lines[0]?.trimEnd();
  if (open !== "---" && open !== "+++") return -1;
  for (let j = 1; j < lines.length; j++) {
    const t = lines[j].trimEnd();
    if (t === open || (open === "---" && t === "...")) return j;
  }
  return -1;
}

/** A short hash of `s` (FNV-1a, 32 bits), for block keys. */
function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let k = 0; k < s.length; k++) {
    h ^= s.charCodeAt(k);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/** Splits `text` into its top-level blocks, in order. Blank lines between blocks belong to none. */
export function splitMarkdown(text: string): MdBlock[] {
  const lines = sourceLines(text);
  const blocks: MdBlock[] = [];
  const seen = new Map<string, number>();
  const push = (kind: BlockKind, start: number, end: number) => {
    const source = lines.slice(start, end + 1).join("\n");
    const h = `${kind[0]}${hash(source)}`;
    const n = seen.get(h) ?? 0;
    seen.set(h, n + 1);
    blocks.push({ key: n === 0 ? h : `${h}.${n}`, kind, startLine: start, endLine: end, source });
  };

  let i = 0;
  const fm = frontMatterEnd(lines);
  if (fm > 0) {
    push("frontMatter", 0, fm);
    i = fm + 1;
  }

  while (i < lines.length) {
    const line = lines[i];
    if (isBlank(line)) {
      i++;
      continue;
    }
    // Indented code (not after a paragraph: a paragraph takes its lazy lines itself).
    if (indentOf(line) >= 4) {
      let end = i;
      for (let j = i + 1; j < lines.length; j++) {
        if (isBlank(lines[j])) continue;
        if (indentOf(lines[j]) >= 4) end = j;
        else break;
      }
      push("code", i, end);
      i = end + 1;
      continue;
    }
    const fence = fenceOpen(line);
    if (fence) {
      const end = fenceEnd(lines, i, fence);
      push("code", i, end);
      i = end + 1;
      continue;
    }
    if (ATX.test(line)) {
      push("heading", i, i);
      i++;
      continue;
    }
    if (RULE.test(line)) {
      push("rule", i, i);
      i++;
      continue;
    }
    if (QUOTE.test(line)) {
      const end = quoteEnd(lines, i);
      push("blockquote", i, end);
      i = end + 1;
      continue;
    }
    if (isBlockTag(line) || HTML_TAG_LINE.test(line)) {
      const end = htmlEnd(lines, i);
      push("html", i, end);
      i = end + 1;
      continue;
    }
    const marker = listMarker(line);
    if (marker) {
      const end = listEnd(lines, i, marker);
      push("list", i, end);
      i = end + 1;
      continue;
    }
    if (tableStart(lines, i)) {
      let end = i + 1;
      while (end + 1 < lines.length && !isBlank(lines[end + 1]) && !interruptsParagraph(lines, end + 1)) end++;
      push("table", i, end);
      i = end + 1;
      continue;
    }
    // A paragraph, or a setext heading if an underline ends it.
    let end = i;
    let kind: BlockKind = "paragraph";
    for (let j = i + 1; j < lines.length; j++) {
      const next = lines[j];
      if (isBlank(next)) break;
      if (SETEXT.test(next)) {
        end = j;
        kind = "heading";
        break;
      }
      if (interruptsParagraph(lines, j)) break;
      end = j;
    }
    push(kind, i, end);
    i = end + 1;
  }
  return blocks;
}

/** What tells two blocks apart for following one: its kind and source. */
const contentOf = (b: MdBlock) => `${b.kind}${NUL}${b.source}`;

/**
 * Where the block `key` of `before` is in `after`, the blocks of the file as
 * changed; -1 if `key` is not in `before` or `after` has no blocks.
 *
 * This keeps the reading position across a reload, and it is best effort:
 * landing near the right place is enough. A wrong guess only scrolls the
 * view; nothing is lost. So the rule is simple and predictable rather than
 * clever about moved or reordered blocks:
 * - The common start and end of the two lists stay in place.
 * - In the changed middle, a block whose exact content (kind and source) is
 *   still there is the copy of the same rank among its copies when there are
 *   as many, else the copy nearest its old place shifted by the change in
 *   length. Blocks are followed by content, not by key: a key counts repeats
 *   of a source, so it moves to another copy when copies are added above.
 * - Otherwise the block was edited: it is taken to be at the same distance
 *   from the common start as before, within the changed middle.
 *
 * Linear in the number of blocks.
 */
export function followBlock(before: readonly MdBlock[], after: readonly MdBlock[], key: string): number {
  if (after.length === 0) return -1;
  const at = before.findIndex((b) => b.key === key);
  if (at < 0) return -1;
  const last = after.length - 1;
  const same = (a: MdBlock, b: MdBlock) => a.kind === b.kind && a.source === b.source;

  // The common start and end are kept as they are.
  let start = 0;
  while (start < before.length && start < after.length && same(before[start], after[start])) start++;
  if (at < start) return at;
  let endA = before.length;
  let endB = after.length;
  while (endA > start && endB > start && same(before[endA - 1], after[endB - 1])) {
    endA--;
    endB--;
  }
  if (at >= endA) return Math.min(at - endA + endB, last);

  // The changed middle: before[start, endA) against after[start, endB).
  const content = contentOf(before[at]);
  const copies: number[] = [];
  for (let j = start; j < endB; j++) if (contentOf(after[j]) === content) copies.push(j);
  if (copies.length > 0) {
    const old: number[] = [];
    for (let i = start; i < endA; i++) if (contentOf(before[i]) === content) old.push(i);
    if (old.length === copies.length) return copies[old.indexOf(at)];
    const shifted = at + (endB - endA);
    let best = copies[0];
    for (const c of copies) if (Math.abs(c - shifted) < Math.abs(best - shifted)) best = c;
    return best;
  }

  // Edited: as far into the changed middle as it was.
  if (endB === start) return Math.min(start, last);
  return Math.min(at, endB - 1);
}

/** The blocks of a text, and the text they came from: what an incremental split starts from. */
export interface SplitState {
  text: string;
  blocks: MdBlock[];
  /** The text's lines, kept so the next split need not split them again. */
  lines?: readonly string[];
  /** The blocks' keys, to tell a new block from one already in the file. */
  keys?: Set<string>;
}

/** `blocks` with each key made unique in the list, as `splitMarkdown` gives them. */
function uniqueKeys(blocks: readonly MdBlock[]): MdBlock[] {
  const seen = new Map<string, number>();
  const out: MdBlock[] = new Array(blocks.length);
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    // A key is the kind and a hash, then a count for a repeated block: the
    // count is recomputed here, without hashing the source again.
    const dot = block.key.indexOf(".");
    const base = dot < 0 ? block.key : block.key.slice(0, dot);
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    const key = n === 0 ? base : `${base}.${n}`;
    out[i] = block.key === key ? block : { ...block, key };
  }
  return out;
}

/**
 * The blocks of `text`, reusing `previous`'s blocks for the lines a keystroke
 * did not touch: only the blocks around the change are split again, which
 * keeps the preview of a large file within a keystroke's budget. The result
 * is always what `splitMarkdown` gives, keys included.
 */
export function splitMarkdownIncremental(previous: SplitState | null, text: string): SplitState {
  if (!previous) return { text, blocks: splitMarkdown(text) };
  if (previous.text === text) return { text, blocks: previous.blocks, lines: previous.lines };
  const old = previous.lines ?? sourceLines(previous.text);
  const next = sourceLines(text);
  const min = Math.min(old.length, next.length);
  let prefix = 0;
  while (prefix < min && old[prefix] === next[prefix]) prefix++;
  let suffix = 0;
  while (suffix < min - prefix && old[old.length - 1 - suffix] === next[next.length - 1 - suffix]) suffix++;
  // A whole file rewritten, or too short a list to find a safe window: a full split.
  if (previous.blocks.length === 0 || (prefix === 0 && suffix === 0)) {
    return { text, blocks: splitMarkdown(text), lines: next };
  }
  const blocks = previous.blocks;
  const firstChanged = Math.min(prefix, old.length - 1);
  const lastChanged = Math.max(firstChanged, old.length - 1 - suffix);
  let first = blockAtLine(blocks, firstChanged);
  if (first < 0) first = 0;
  // A change can merge its block with the ones around it (a blank line taken
  // out, a fence opened): both neighbours are split again too.
  first = Math.max(0, first - 2);
  let last = blockAtLine(blocks, lastChanged);
  if (last < 0) last = blocks.length - 1;
  last = Math.min(blocks.length - 1, last + 2);
  const startLine = blocks[first].startLine;
  const oldEndLine = blocks[last].endLine;
  const delta = next.length - old.length;
  // The window covers the block the edit is in, and the lines it added after
  // its last block (Return at the end of a file, a paragraph on a new line).
  const editedEnd = lastChanged + delta + 2;
  const endLine = Math.min(next.length - 1, Math.max(oldEndLine + delta, editedEnd));
  // A window that is most of the file is cheaper split whole.
  if (endLine - startLine + 1 > next.length * 0.8) {
    return { text, blocks: splitMarkdown(text), lines: next };
  }
  const windowText = next.slice(startLine, endLine + 1).join("\n");
  const windowBlocks = splitMarkdown(windowText).map((block) => ({
    ...block,
    startLine: block.startLine + startLine,
    endLine: block.endLine + startLine,
  }));
  // A fence, list or quote opened by the edit can take in the lines after the
  // window: a paragraph after a blank line would join it if so. When the
  // sentinel joins the last block, the rest of the file is split again too.
  if (endLine < next.length - 1) {
    const sentinel = splitMarkdown(`${windowText}\n\n${NUL}sentinel`);
    const last = sentinel[sentinel.length - 1];
    const closes = last !== undefined && last.source.trim() === `${NUL}sentinel`;
    if (!closes) {
      return { text, blocks: splitMarkdown(text), lines: next };
    }
  }
  const before = blocks.slice(0, first);
  const after = blocks.slice(last + 1).map((block) => ({
    ...block,
    startLine: block.startLine + delta,
    endLine: block.endLine + delta,
  }));
  const keys = previous.keys;
  const collide = keys ? windowBlocks.some((block) => keys.has(block.key)) : false;
  const repeated = windowBlocks.some((block) => block.key.includes("."));
  if (collide || repeated) {
    const merged = uniqueKeys([...before, ...windowBlocks, ...after]);
    return { text, blocks: merged, lines: next, keys: new Set(merged.map((block) => block.key)) };
  }
  const merged = [...before, ...windowBlocks, ...after];
  const keySet = keys ? new Set(keys) : new Set(merged.map((block) => block.key));
  for (const block of windowBlocks) keySet.add(block.key);
  return { text, blocks: merged, lines: next, keys: keySet };
}

/** The index of the block holding source line `line`, or of the nearest one after it (the last block past the end); -1 without blocks. */
export function blockAtLine(blocks: readonly MdBlock[], line: number): number {
  if (blocks.length === 0) return -1;
  let lo = 0;
  let hi = blocks.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (blocks[mid].endLine < line) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
