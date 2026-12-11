// Where the rendered text of a Markdown block is in its source, both ways:
// a selection in the rendered view becomes a range of the source (annotations
// are stored against the source, as in the code view), and an annotation's
// range of the source becomes the rendered text to highlight or strike.
//
// A `TextView` gives no link from its text back to the Markdown (see
// docs/nsh-spike-report.md, section 5). So each block's document is walked in
// reading order, and each piece of its text (a text node, inline code, a code
// block, ...) is found in the block's source after the piece before it: the
// markup between them (`**`, backticks, list markers, table pipes, a link's
// destination) is what the rendering dropped. A character that has no exact
// place in the source (an entity such as `&copy;`) is left unmapped; a
// selection that starts or ends on one is not placed rather than guessed.
//
// A code block's fence is read as the splitter (`blocks.ts`) reads one,
// indented 0 to 3 columns past its container's content column (a list
// item's content indent, else column 0); 4 or more past it, it is indented
// code, mapped line by line. Rare CommonMark nesting corner cases (lazy
// continuation, mixed tabs, deep nesting, lists in quotes) are minor by the
// project's rule: what is not read here is left unmapped, so a selection in
// it is refused with a message rather than placed wrongly.

import type { TextViewBlock, TextViewDocument, TextViewInline } from "nsh/base";
import { fenceOpen, indentOf, listMarker, stripIndent } from "./blocks";
import { MERMAID_EXTENSION } from "./diagrams";

/** A block's rendered text, and where each of its UTF-16 units is in the block's source. */
export interface BlockMap {
  /** The rendered text: the pieces in reading order, blocks and list items joined by "\n", table cells by "\t". */
  text: string;
  /** For each unit of `text`, its offset in the block's source; -1 where it has none (white space between pieces, an entity). */
  source: readonly number[];
}

/** What a walk of a document does with its pieces of text, and the document it gives back. */
interface Visitor {
  /** Text between pieces that is not in the source ("\n" between blocks, "\t" between cells). */
  sep(text: string): void;
  /** A piece of inline text: what replaces the node. */
  inline(node: TextViewInline, text: string): TextViewInline[];
  /** The end of a link's content: its destination follows in the source. */
  linkEnd(): void;
  /** A code block's code: what replaces the block. */
  codeBlock(block: TextViewBlock & { type: "codeBlock" }): TextViewBlock;
  /** A custom block (a ```mermaid fence a Markdown extension made): what replaces it. */
  customBlock(block: TextViewBlock & { type: "custom" }): TextViewBlock;
}

/** The text a leaf node shows, or `null` for a node that holds other nodes. */
function leafText(node: TextViewInline): string | null {
  switch (node.type) {
    case "text":
    case "keyboard":
      return node.text;
    case "code":
      return node.code;
    case "math":
      return node.tex;
    case "image":
      return node.alt ?? "";
    case "footnoteReference":
      return `[${node.index}]`;
    case "break":
      return "\n";
    case "custom":
      return node.text ?? "";
    default:
      return null;
  }
}

/** Walks `doc` in reading order, giving each piece to `v`: the document with what `v` put in place of them. */
function walk(doc: TextViewDocument, v: Visitor): TextViewDocument {
  const inlines = (list: readonly TextViewInline[]): TextViewInline[] => {
    const out: TextViewInline[] = [];
    for (const node of list) {
      const text = leafText(node);
      if (text !== null) {
        out.push(...v.inline(node, text));
        continue;
      }
      const container = node as TextViewInline & { content: TextViewInline[] };
      const content = inlines(container.content ?? []);
      if (node.type === "link") v.linkEnd();
      out.push({ ...container, content } as TextViewInline);
    }
    return out;
  };
  const blocks = (list: readonly TextViewBlock[]): TextViewBlock[] =>
    list.map((b, i) => {
      if (i > 0) v.sep("\n");
      return block(b);
    });
  const block = (b: TextViewBlock): TextViewBlock => {
    switch (b.type) {
      case "paragraph":
      case "heading":
        return { ...b, content: inlines(b.content) };
      case "blockquote":
        return { ...b, children: blocks(b.children) };
      case "list":
        return {
          ...b,
          items: b.items.map((item, i) => {
            if (i > 0) v.sep("\n");
            return { ...item, children: blocks(item.children) };
          }),
        };
      case "codeBlock":
        return v.codeBlock(b);
      case "custom": {
        const children = b.children ? blocks(b.children) : b.children;
        return v.customBlock(children ? { ...b, children } : b);
      }
      case "math": {
        const [node] = v.inline({ type: "math", tex: b.tex }, b.tex);
        return node && node.type !== "math" ? { type: "paragraph", content: [node] } : b;
      }
      case "table": {
        const rows = [b.head, ...(b.rows ?? [])].filter((r) => r.length > 0);
        const done = rows.map((row, r) => {
          if (r > 0) v.sep("\n");
          return row.map((cell, c) => {
            if (c > 0) v.sep("\t");
            return { ...cell, content: inlines(cell.content) };
          });
        });
        const hasHead = b.head.length > 0;
        return { ...b, head: hasHead ? done[0] : b.head, rows: hasHead ? done.slice(1) : done };
      }
      case "details": {
        const summary = inlines(b.summary);
        v.sep("\n");
        return { ...b, summary, children: blocks(b.children) };
      }
      default:
        return b;
    }
  };
  return { ...doc, blocks: blocks(doc.blocks) };
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A block quote's `>` markers at the start of a line. */
const QUOTE_MARKERS = /^(?: {0,3}> ?)*/;

/** How far ahead a character of a piece that is not in the source as it shows is looked for. */
const NEAR = 32;

/** The index just past the bracket that closes the one at `open` (`(` or `[`), or `open` when it does not close. */
function closing(source: string, open: number): number {
  const o = source[open];
  const c = o === "(" ? ")" : "]";
  let depth = 0;
  for (let k = open; k < source.length; k++) {
    const ch = source[k];
    if (ch === "\\") {
      k++;
      continue;
    }
    if (o === "(" && ch === "<") {
      // A destination in angle brackets: its parentheses do not count.
      const end = source.indexOf(">", k);
      if (end > 0) k = end;
      continue;
    }
    if (ch === o) depth++;
    else if (ch === c && --depth === 0) return k + 1;
  }
  return open;
}

/** Where the rendered text of `doc`, a block's document, is in `source`, the block's Markdown. */
export function blockMap(doc: TextViewDocument, source: string): BlockMap {
  let text = "";
  const at: number[] = [];
  let cursor = 0;
  const push = (s: string, offset: (k: number) => number) => {
    for (let k = 0; k < s.length; k++) at.push(offset(k));
    text += s;
  };

  /**
   * Finds `piece` from the cursor. Its white space inside matches any white
   * space, and a quote's `>` after a line break (a soft break shows as a
   * space); at its ends, white space may be missing from the source.
   */
  const find = (piece: string) => {
    if (!piece.trim()) return null;
    const parts = piece.split(/(\s+)/);
    const last = parts.length - 1;
    const pattern = parts
      .map((p, i) => {
        if (i % 2 === 0) return escape(p);
        const edge = (i === 1 && parts[0] === "") || (i === last - 1 && parts[last] === "");
        return edge ? "\\s*" : "\\s+(?:>[ \\t]*)*";
      })
      .join("");
    const re = new RegExp(pattern, "g");
    re.lastIndex = cursor;
    const m = re.exec(source);
    if (!m) return null;
    // Each unit that is not white space is the next such unit of the match.
    const offsets: number[] = [];
    let j = m.index;
    for (let k = 0; k < piece.length; k++) {
      if (/\s/.test(piece[k])) {
        offsets.push(-1);
        continue;
      }
      while (j < m.index + m[0].length && source[j] !== piece[k]) j++;
      offsets.push(j++);
    }
    return { offsets, end: m.index + m[0].length };
  };

  /** Maps `piece` at the cursor: as it is in the source, or else unit by unit, near the one before. */
  const piece = (s: string) => {
    if (!s) return;
    const found = find(s);
    if (found) {
      push(s, (k) => found.offsets[k]);
      cursor = found.end;
      return;
    }
    const offsets: number[] = [];
    for (let k = 0; k < s.length; k++) {
      if (/\s/.test(s[k])) {
        offsets.push(-1);
        continue;
      }
      const j = source.indexOf(s[k], cursor);
      if (j >= 0 && j - cursor <= NEAR) {
        offsets.push(j);
        cursor = j + 1;
      } else offsets.push(-1);
    }
    push(s, (k) => offsets[k]);
  };

  /** The source line at `start`: where it ends, and its text without a "\r". */
  const lineAt = (start: number) => {
    const nl = source.indexOf("\n", start);
    const end = nl < 0 ? source.length : nl;
    return { end, text: source.slice(start, end).replace(/\r$/, "") };
  };

  /**
   * The content column of the list item that the line at `lineStart`,
   * indented `indent` columns, belongs to: the nearest item above whose
   * marker is less indented, as the splitter reads markers (`listMarker`);
   * 0 outside a list; -1 when the line is less indented than that item's
   * content (a lazy continuation), which is not read here.
   */
  const itemColumn = (lineStart: number, indent: number): number => {
    let at = lineStart;
    while (at > 0) {
      const start = source.lastIndexOf("\n", at - 2) + 1;
      const line = lineAt(start).text;
      at = start;
      if (!line.trim()) continue;
      const marker = listMarker(line);
      if (marker && indentOf(line) < indent) return indent >= marker.contentIndent ? marker.contentIndent : -1;
    }
    return 0;
  };

  /**
   * Maps `code`, an indented code block's code, line by line from the source
   * line at `start`: each line is its source line with `cols` columns of
   * indent taken off (the container's content column, then 4), as the
   * splitter reads it; `first` stands for the first line (a list marker
   * blanked out). False, with nothing mapped, when the lines are not that.
   */
  const indentedCode = (start: number, code: string, cols: number, first: string): boolean => {
    const offsets: number[] = [];
    let at = start;
    const lines = code.split("\n");
    for (let i = 0; i < lines.length; i++) {
      if (at > source.length) return false;
      const { end, text } = lineAt(at);
      const line = i === 0 ? first : text;
      const body = stripIndent(line, cols);
      if (body !== lines[i] && !(lines[i] === "" && body.trim() === "")) return false;
      const from = at + line.length - body.length;
      for (let j = 0; j < lines[i].length; j++) offsets.push(from + j);
      // The line break.
      if (i < lines.length - 1) offsets.push(-1);
      at = end + 1;
    }
    push(code, (k) => offsets[k]);
    cursor = Math.min(at, source.length);
    return true;
  };

  /** After a link's text: its `](destination)`, `][label]` or `>` (an autolink) is skipped. */
  const skipLinkTail = () => {
    let k = cursor;
    while (k < source.length && "*_~`".includes(source[k])) k++;
    if (source[k] === ">") {
      cursor = k + 1;
      return;
    }
    if (source[k] !== "]") return;
    k++;
    if (source[k] === "(" || source[k] === "[") k = closing(source, k);
    cursor = k;
  };

  /** Maps `code`, a code block's or a nested ```mermaid fence's code, from the fence that opens it. */
  const mapCode = (code: string) => {
    // The code block's first line: the next one with something on it, past a line that is only
    // an empty list item's marker (`-`, then the code on the lines below).
    let k = cursor;
    for (;;) {
      while (k < source.length && /\s/.test(source[k])) k++;
      const start = source.lastIndexOf("\n", k - 1) + 1;
      const { end, text } = lineAt(start);
      const item = listMarker(text.slice(QUOTE_MARKERS.exec(text)![0].length));
      if (!item?.empty || end >= source.length) break;
      k = end + 1;
    }
    const lineStart = source.lastIndexOf("\n", k - 1) + 1;
    const lineEnd = source.indexOf("\n", lineStart) < 0 ? source.length : source.indexOf("\n", lineStart);
    const line = lineAt(lineStart).text;
    const quote = QUOTE_MARKERS.exec(line)![0];
    // After a quote's markers, the line with a list item's marker blanked out: columns stay the same.
    const rest = line.slice(quote.length);
    const marker = listMarker(rest);
    const blank = marker
      ? rest.replace(/^( {0,3})([-+*]|\d{1,9}[.)])/, (_, sp: string, m: string) => sp + " ".repeat(m.length))
      : rest;
    // The container's content column: the item's on its marker's line, else the item's above.
    const column = marker && !marker.empty ? marker.contentIndent : itemColumn(lineStart, indentOf(rest));
    const past = column < 0 ? -1 : indentOf(blank) - column;
    if (past >= 0 && past <= 3 && fenceOpen(stripIndent(blank, column))) {
      // A fence (0 to 3 columns past the content column, as the splitter reads one): its code starts
      // on the next line; the info string (```js) is not code.
      cursor = lineEnd + 1;
      piece(code);
    } else if (past >= 4 && !quote && indentedCode(lineStart, code, column + 4, quote + blank)) {
      // Indented code, mapped line by line.
    } else if (past >= 0 && past <= 3 && lineStart === 0 && !marker && !quote) {
      // Front matter (`---` or `+++` above it): its lines follow, as they are.
      piece(code);
    } else {
      // Not read here (indented code in a quote, a lazy continuation, ...): nothing of it is
      // mapped, so a selection in it is refused rather than placed wrongly.
      push(code, () => -1);
    }
  };

  walk(doc, {
    sep: (s) => push(s, () => -1),
    inline(node, s) {
      if (node.type === "break") {
        // A hard break: the next piece is found past its spaces or backslash.
        push(s, () => -1);
      } else if (node.type === "image") {
        const start = source.indexOf("![", cursor);
        if (start >= 0 && start - cursor <= NEAR) {
          cursor = start + 2;
          piece(s);
          skipLinkTail();
        } else push(s, () => -1);
      } else if (node.type === "footnoteReference") {
        const ref = node.label.startsWith("^[") ? node.label : `[^${node.label}]`;
        const start = source.indexOf(ref, cursor);
        if (start >= 0) {
          // The whole reference: its brackets are its first and last unit.
          push(s, (k) => (k === s.length - 1 ? start + ref.length - 1 : start));
          cursor = start + ref.length;
        } else push(s, () => -1);
      } else piece(s);
      return [node];
    },
    linkEnd: skipLinkTail,
    codeBlock(b) {
      mapCode(b.code);
      return b;
    },
    customBlock(b) {
      // A ```mermaid fence nested in a list or a quote, made a custom block by the Markdown extension: its code maps as a code block's.
      if (b.name === MERMAID_EXTENSION.name) mapCode(b.text ?? "");
      return b;
    },
  });
  return { text, source: at };
}

/** What a span of the rendered text is drawn as. */
export interface Mark {
  /** Where it is in the block's source, from `start` (included) to `end` (excluded). */
  start: number;
  end: number;
  style: MarkStyle;
}

/** A highlight behind the text, or a red strike through it (with a tint behind it). */
export interface MarkStyle {
  kind: "highlight" | "strike";
  /** The background, a CSS color. */
  background: string;
  /** The text color of a strike, a CSS color. */
  color?: string;
}

/** Which mark each unit of `map.text` has: the last of `marks` that covers it (white space between two units it covers counts). */
export function markedUnits(map: BlockMap, marks: readonly Mark[]): (MarkStyle | null)[] {
  const n = map.text.length;
  const out: (MarkStyle | null)[] = new Array(n).fill(null);
  if (marks.length === 0) return out;
  const prev: number[] = new Array(n);
  const next: number[] = new Array(n);
  let p = -1;
  for (let k = 0; k < n; k++) {
    if (map.source[k] >= 0) p = map.source[k];
    prev[k] = p;
  }
  let q = -1;
  for (let k = n - 1; k >= 0; k--) {
    if (map.source[k] >= 0) q = map.source[k];
    next[k] = q;
  }
  for (const m of marks) {
    if (m.end <= m.start) continue;
    const inside = (o: number) => o >= m.start && o < m.end;
    for (let k = 0; k < n; k++) {
      const o = map.source[k];
      if (o >= 0 ? inside(o) : inside(prev[k]) && inside(next[k])) out[k] = m.style;
    }
  }
  return out;
}

/** `children` wrapped as `style` draws them. */
function wrap(style: MarkStyle, children: TextViewInline[]): TextViewInline {
  if (style.kind === "highlight") return { type: "highlight", color: style.background, content: children };
  return {
    type: "highlight",
    color: style.background,
    content: [{ type: "textStyle", color: style.color, content: [{ type: "strikethrough", content: children }] }],
  };
}

/** `s` cut where its units' marks change: each run with its mark. */
function runs(s: string, styles: readonly (MarkStyle | null)[], from: number): { text: string; style: MarkStyle | null }[] {
  const out: { text: string; style: MarkStyle | null }[] = [];
  for (let k = 0; k < s.length; k++) {
    const style = styles[from + k];
    const last = out[out.length - 1];
    if (last && last.style === style) last.text += s[k];
    else out.push({ text: s[k], style });
  }
  return out;
}

/**
 * `doc` (a block's document, whose map is `map`) with `marks` drawn in it: the
 * text they cover wrapped in highlights or strikes. A code block with a mark
 * is drawn from its own inline content, without its syntax highlighting (an
 * nsh 0.9.0 limit). `rendered` are marks of the rendered text itself (their
 * offsets in `map.text`: find's matches), drawn over `marks`. `doc` itself
 * when no mark covers any of its text.
 */
export function markDocument(
  doc: TextViewDocument,
  map: BlockMap,
  marks: readonly Mark[],
  rendered: readonly Mark[] = [],
): TextViewDocument {
  const styles = markedUnits(map, marks);
  for (const m of rendered) for (let k = Math.max(0, m.start); k < Math.min(m.end, styles.length); k++) styles[k] = m.style;
  if (!styles.some(Boolean)) return doc;
  let k = 0;
  return walk(doc, {
    sep(s) {
      k += s.length;
    },
    inline(node, s) {
      const from = k;
      k += s.length;
      const parts = runs(s, styles, from);
      if (parts.every((r) => r.style === null)) return [node];
      const make = (t: string): TextViewInline =>
        node.type === "text"
          ? { type: "text", text: t }
          : node.type === "code"
            ? { type: "code", code: t }
            : node.type === "keyboard"
              ? { type: "keyboard", text: t }
              : node;
      if (node.type !== "text" && node.type !== "code" && node.type !== "keyboard") {
        // Not to be cut (an image, a formula, a footnote reference): drawn whole as its first mark.
        return [wrap(parts.find((r) => r.style)!.style!, [node])];
      }
      return parts.map((r) => {
        if (!r.style) return make(r.text);
        // Inline code's own background hides a highlight behind it: the highlighted part shows as text.
        const inner = node.type === "code" && r.style.kind === "highlight" ? { type: "text" as const, text: r.text } : make(r.text);
        return wrap(r.style, [inner]);
      });
    },
    linkEnd() {},
    codeBlock(b) {
      const from = k;
      k += b.code.length;
      const parts = runs(b.code, styles, from);
      if (parts.every((r) => r.style === null)) return b;
      const content = parts.map((r): TextViewInline => (r.style ? wrap(r.style, [{ type: "text", text: r.text }]) : { type: "text", text: r.text }));
      return { ...b, content };
    },
    customBlock(b) {
      // A diagram's source: the card draws no text to mark, but the map counts its code.
      if (b.name === MERMAID_EXTENSION.name) k += b.text?.length ?? 0;
      return b;
    },
  });
}

/** White space taken out, as selections are compared: a copy and the view's own text may differ in it. */
function solid(s: string): { text: string; at: number[] } {
  let text = "";
  const at: number[] = [];
  for (let k = 0; k < s.length; k++) {
    if (/\s/.test(s[k]) || "•◦▪".includes(s[k])) continue;
    text += s[k];
    at.push(k);
  }
  return { text, at };
}

/** How far the platform's offsets may be off and still be trusted to pick between copies of the selected text. */
const DRIFT = 16;

/** Of `candidates`, the one nearest `want`, if no other is as near and it is within DRIFT; else null. */
function nearest(candidates: readonly number[], want: number): number | null {
  let best: number | null = null;
  let tie = false;
  for (const c of candidates) {
    const d = Math.abs(c - want);
    if (best === null || d < Math.abs(best - want)) {
      best = c;
      tie = false;
    } else if (d === Math.abs(best - want) && c !== best) tie = true;
  }
  if (best === null || tie) return null;
  // Far off: trusted only when it is the only copy.
  return Math.abs(best - want) <= DRIFT || candidates.length === 1 ? best : null;
}

/**
 * Where `selected`, the text of a selection inside one block, is in that
 * block's rendered `text`, given the `start` offset the platform reported:
 * `[from, to)`, or null when it is not there or the offset cannot tell copies apart.
 */
export function placeInBlock(text: string, selected: string, start: number): { from: number; to: number } | null {
  const t = solid(selected).text;
  const m = solid(text);
  if (!t) return null;
  const found: number[] = [];
  for (let i = m.text.indexOf(t); i !== -1; i = m.text.indexOf(t, i + 1)) found.push(i);
  const i = nearest(
    found.map((f) => m.at[f]),
    start,
  );
  if (i === null) return null;
  const f = m.at.indexOf(i);
  return { from: i, to: m.at[f + t.length - 1] + 1 };
}

/**
 * Where a selection that starts in a block and goes on past it starts in the
 * block's rendered `text`: the offset nearest `start` from which the rest of
 * `text` is how `selected` begins; null when there is none, or copies cannot
 * be told apart.
 */
export function placeStart(text: string, selected: string, start: number): number | null {
  const t = solid(selected).text;
  const m = solid(text);
  const found: number[] = [];
  for (let f = 0; f < m.text.length; f++) if (t.startsWith(m.text.slice(f))) found.push(m.at[f]);
  return nearest(found, start);
}

/** The same for where it ends in the block it ends in: the offset nearest `end` up to which `text` is how `selected` ends. */
export function placeEnd(text: string, selected: string, end: number): number | null {
  const t = solid(selected).text;
  const m = solid(text);
  const found: number[] = [];
  for (let f = 1; f <= m.text.length; f++) if (t.endsWith(m.text.slice(0, f))) found.push(m.at[f - 1] + 1);
  return nearest(found, end);
}
