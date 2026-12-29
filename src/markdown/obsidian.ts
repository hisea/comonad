// Obsidian-flavored Markdown, added on Comonad's side of `TextView`.
//
// `TextView` reads CommonMark and GitHub's Markdown; it does not know
// wikilinks, embeds, Obsidian's callout types, `==highlight==`, `%%comments%%`,
// `#tags`, `^block-id`s, inline footnotes or properties. Here the source gets
// the few things that must be hidden before it is parsed (comments and block
// ids, with their characters replaced by spaces so every offset stays where it
// was), and the syntax that becomes inline content is added as Markdown
// extensions of the app's. What a parsed document's custom nodes become is
// decided by `obsidianDocument`, which also resolves names through the vault.
//
// Reading only: nothing here writes a note.

import type { MarkdownExtension, TextViewBlock, TextViewDocument, TextViewFootnote, TextViewInline } from "nsh/base";
import { fenceOpen, closesFence, sourceLines } from "./blocks";
import type { VaultState } from "./vault";
import { isImageName } from "./vault";

/** The name of the block a callout becomes. */
export const CALLOUT = "obsidian-callout";
/** The name of an embedded note. */
export const NOTE_EMBED = "obsidian-note-embed";
/** The name of an embedded image or file. */
export const FILE_EMBED = "obsidian-file-embed";

/** The schemes a resolved and an unresolved wikilink report. */
export const NOTE_SCHEME = "comonad-note:";
export const MISSING_SCHEME = "comonad-missing:";
export const TAG_SCHEME = "comonad-tag:";

/** What a custom node's builder knows about the note it is in. */
export interface ObsidianContext {
  vault: VaultState;
  /** The note's absolute path. */
  file: string;
}

/** The extensions `TextView.parse` reads with. */
export const OBSIDIAN_EXTENSIONS: MarkdownExtension[] = [
  {
    name: "obsidian-embed",
    pattern: "!\\[\\[([^\\]|#\\n]*)(?:#([^\\]|\\n]*))?(?:\\|([^\\]\\n]*))?\\]\\]",
  },
  {
    name: "obsidian-wiki",
    pattern: "\\[\\[([^\\]|#\\n]*)(?:#([^\\]|\\n]*))?(?:\\|([^\\]\\n]*))?\\]\\]",
  },
  {
    name: "obsidian-highlight",
    pattern: "==([^=\\n]+)==",
  },
  {
    name: "obsidian-inline-footnote",
    pattern: "\\^\\[([^\\]\\n]+)\\]",
  },
  {
    name: "obsidian-tag",
    pattern: "#[\\p{L}\\p{N}_/-]+",
  },
  { name: CALLOUT, container: "callout" },
];

/** The kinds of callout Obsidian has, after its aliases are folded in. */
export type CalloutKind =
  | "note"
  | "abstract"
  | "info"
  | "todo"
  | "tip"
  | "success"
  | "question"
  | "warning"
  | "failure"
  | "danger"
  | "bug"
  | "example"
  | "quote";

/** The kind a written callout type is: its alias, or `note` for one not known. */
export function calloutKind(type: string): CalloutKind {
  switch (type.trim().toLowerCase()) {
    case "abstract":
    case "summary":
    case "tldr":
      return "abstract";
    case "info":
      return "info";
    case "todo":
      return "todo";
    case "tip":
    case "hint":
    case "important":
      return "tip";
    case "success":
    case "check":
    case "done":
      return "success";
    case "question":
    case "help":
    case "faq":
      return "question";
    case "warning":
    case "caution":
    case "attention":
      return "warning";
    case "failure":
    case "fail":
    case "missing":
      return "failure";
    case "danger":
    case "error":
      return "danger";
    case "bug":
      return "bug";
    case "example":
      return "example";
    case "quote":
    case "cite":
      return "quote";
    default:
      return "note";
  }
}

/** A callout opened on a `>` line. */
interface CalloutStart {
  /** The type as written. */
  type: string;
  /** `-` collapsed, `+` open, empty as Obsidian opens it. */
  fold: string;
  /** The title after the marker, if any. */
  title: string;
}

/** The callout `line` opens (after one `>` marker is taken off), or `null`. */
function calloutStart(line: string): CalloutStart | null {
  const m = /^\[!([^\]\n]+)\]([+-]?)(?:[ \t]+(.*))?$/.exec(line.trim());
  if (!m) return null;
  return { type: m[1].trim(), fold: m[2], title: (m[3] ?? "").trim() };
}

/** One `>` marker and the space after it, from the start of a line. */
function stripQuote(line: string): string {
  return line.replace(/^ {0,3}> ?/, "");
}

/** Whether a line is a blockquote line. */
function isQuote(line: string): boolean {
  return /^ {0,3}>/.test(line);
}

/** A line of Markdown in a quote, with a callout's marker turned into a `:::callout`. */
function calloutLines(lines: readonly string[], depth = 0): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!isQuote(line)) {
      out.push(line);
      i++;
      continue;
    }
    // A run of quote lines is one blockquote: a callout at its first line, or a quote inside it.
    const run: string[] = [];
    while (i < lines.length && isQuote(lines[i])) run.push(lines[i++]);
    out.push(...calloutRun(run, depth));
  }
  return out;
}

/** One blockquote's lines, as the callout they open (or the quote they are). */
function calloutRun(lines: readonly string[], depth: number): string[] {
  const body = lines.map(stripQuote);
  const first = body.findIndex((l) => l.trim() !== "");
  if (first < 0) return [...lines];
  const start = calloutStart(body[first]);
  if (!start) {
    // A plain quote: its own nested callouts still become callouts.
    const inner = calloutLines(body, depth + 1);
    return inner.map((l) => `> ${l}`);
  }
  const rest = body.slice(first + 1);
  const kind = calloutKind(start.type);
  const hasTitle = start.title !== "" ? "1" : "0";
  const fold = start.fold === "-" ? "closed" : start.fold === "+" ? "open" : "none";
  const out = [`:::${"callout"}{kind=${kind} type=${start.type} fold=${fold} title=${hasTitle}}`];
  if (start.title) {
    out.push(start.title);
    // The title is a paragraph of its own, apart from the body.
    out.push("");
  }
  out.push(...calloutLines(rest, depth));
  out.push(":::");
  return out;
}

/**
 * `text` with Obsidian's blockquote callouts turned into `:::callout`
 * containers, nested ones included. Every other line is as it was.
 */
export function calloutSource(source: string): string {
  const lines = sourceLines(source);
  const first = lines[0] ?? "";
  // Only a blockquote opens a callout; anything else is left to the parser.
  if (!isQuote(first)) return source;
  return calloutLines(lines).join("\n");
}

/** A task item with a status other than checked or empty (Obsidian's `[/]`, `[>]`, `[-]`, ...). */
const TASK_STATUS = /^([ \t]*(?:[-+*]|\d{1,9}[.)])[ \t]+)\[([^ \]xX])\]([ \t]+)/;

/**
 * `source` with Obsidian's other task statuses made unchecked tasks whose
 * status character stays visible (`- [ ] / partial`): `TextView` knows `[ ]`
 * and `[x]` only.
 */
export function taskStatusSource(source: string): string {
  return sourceLines(source)
    .map((line) =>
      line.replace(TASK_STATUS, (_, marker: string, status: string, space: string) => `${marker}[ ]${space}${status} `),
    )
    .join("\n");
}

/** Replaces `from` to `to` (not included) with spaces, keeping line breaks. */
/** Replaces `from` to `to` (not included) of one line with spaces. */
function blankLine(out: string[], from: number, to: number) {
  for (let k = from; k < to; k++) out[k] = " ";
}

/** A block-id marker: the last thing on its line, after white space. */
const BLOCK_ID_LINE = /(?:^|[ \t]+)\^[A-Za-z0-9_-]+[ \t]*$/;
/** Any line that may hold a block id (for the fast path). */
const BLOCK_ID_ANYWHERE = /(?:^|[ \t]+)\^[A-Za-z0-9_-]+[ \t]*$/m;

/**
 * `text` with comments and block-id markers hidden: `%%…%%` (across lines,
 * outside code and inline code) and ` ^block-id` at a line's end become
 * spaces, so every offset and line stays where it was. A text with neither
 * is returned as it is, so a very large fence costs nothing here.
 */
export function stripObsidian(text: string): string {
  // Most notes have no CR and no Obsidian-only syntax: the text is its own.
  const normalized = text.includes("\r") ? text.replace(/\r\n|\r/g, "\n") : text;
  if (!normalized.includes("%%") && (!normalized.includes("^") || !BLOCK_ID_ANYWHERE.test(normalized))) return normalized;
  let fence: { char: string; length: number } | null = null;
  let comment = false;
  const out: string[] = [];
  for (const line of sourceLines(normalized)) {
    if (fence) {
      out.push(line);
      if (closesFence(line, fence)) fence = null;
      continue;
    }
    if (!comment) {
      const open = fenceOpen(line);
      if (open) {
        fence = open;
        out.push(line);
        continue;
      }
      if (!line.includes("%%") && !BLOCK_ID_LINE.test(line)) {
        out.push(line);
        continue;
      }
    }
    const chars = line.split("");
    let k = 0;
    while (k < line.length) {
      if (comment) {
        const close = line.indexOf("%%", k);
        if (close < 0) {
          blankLine(chars, k, line.length);
          k = line.length;
          break;
        }
        blankLine(chars, k, close + 2);
        k = close + 2;
        comment = false;
        continue;
      }
      if (line.startsWith("%%", k)) {
        blankLine(chars, k, k + 2);
        k += 2;
        comment = true;
        continue;
      }
      if (line[k] === "`") {
        // Inline code keeps its text: no comment starts inside it.
        let n = 1;
        while (line[k + n] === "`") n++;
        const close = line.indexOf("`".repeat(n), k + n);
        k = close < 0 ? line.length : close + n;
        continue;
      }
      k++;
    }
    if (!comment) {
      const m = BLOCK_ID_LINE.exec(line);
      if (m) blankLine(chars, m.index, line.length);
    }
    out.push(chars.join(""));
  }
  return out.join("\n");
}

/** The text of `inline` nodes, without markup. */
export function inlineText(nodes: readonly TextViewInline[]): string {
  let out = "";
  for (const node of nodes) {
    if ("text" in node && typeof node.text === "string") out += node.text;
    else if (node.type === "code") out += node.code;
    else if (node.type === "break") out += " ";
    else if ("content" in node && Array.isArray(node.content)) out += inlineText(node.content);
  }
  return out;
}

/** A text node. */
const text = (s: string): TextViewInline => ({ type: "text", text: s });

/** The number in an embed's size (`300`, `300x200`): its width and optional height. */
function embedSize(size: string | undefined): { width?: number; height?: number } {
  if (!size) return {};
  const m = /^\s*(\d+)(?:x(\d+))?\s*$/.exec(size);
  if (!m) return {};
  return { width: Number(m[1]), height: m[2] ? Number(m[2]) : undefined };
}

/** A link node, with its text dimmed when nothing resolves it. */
function linkNode(url: string, content: TextViewInline[], dim: boolean): TextViewInline {
  return {
    type: "link",
    url,
    content: dim ? [{ type: "textStyle", color: "var(--muted-foreground)", content }] : content,
  };
}

/** A custom node by name and attributes. */
function custom(name: string, attributes: Record<string, string>, body: string): TextViewInline {
  return { type: "custom", name, attributes, text: body };
}

/**
 * `doc` with Obsidian's custom nodes turned into the nodes `TextView` draws:
 * a wikilink becomes a link (dimmed when nothing has its name), a tag a link
 * to the search, a highlight a highlight, an inline footnote a footnote.
 * Embeds stay custom nodes, shown by the app (`Obsidian.tsx`).
 */
export function obsidianDocument(doc: TextViewDocument, ctx: ObsidianContext): TextViewDocument {
  const footnotes: TextViewFootnote[] = [...(doc.footnotes ?? [])];
  const nextFootnote = () => footnotes.length + 1;
  const inlines = (list: readonly TextViewInline[]): TextViewInline[] => {
    const out: TextViewInline[] = [];
    for (const node of list) {
      if (node.type === "custom") {
        out.push(...customInline(node, ctx, footnotes, nextFootnote));
        continue;
      }
      if ("content" in node && Array.isArray(node.content)) {
        out.push({ ...node, content: inlines(node.content) } as TextViewInline);
        continue;
      }
      out.push(node);
    }
    return out;
  };
  const blocks = (list: readonly TextViewBlock[]): TextViewBlock[] =>
    list.flatMap((block): TextViewBlock | TextViewBlock[] => {
      switch (block.type) {
        case "paragraph":
          return { ...block, content: liftEmbeds(inlines(block.content)) };
        case "heading": {
          const content = liftEmbeds(inlines(block.content));
          const embeds = content.filter(isNoteEmbed);
          if (!embeds.length) return { ...block, content };
          return [
            { ...block, content: content.filter((node) => !isNoteEmbed(node)) },
            { type: "paragraph", content: embeds },
          ];
        }
        case "blockquote":
          return { ...block, children: blocks(block.children) };
        case "list":
          return { ...block, items: block.items.map((item) => ({ ...item, children: blocks(item.children) })) };
        case "table":
          return {
            ...block,
            head: block.head.map((cell) => ({ ...cell, content: inlines(cell.content) })),
            rows: (block.rows ?? []).map((row) => row.map((cell) => ({ ...cell, content: inlines(cell.content) }))),
          };
        case "details":
          return { ...block, summary: inlines(block.summary), children: blocks(block.children) };
        case "custom":
          // A callout (or an app custom block) keeps its children, which are Markdown too.
          return {
            ...block,
            content: block.content ? inlines(block.content) : block.content,
            children: block.children ? blocks(block.children) : block.children,
          };
        case "math":
          return block;
        default:
          return block;
      }
    });
  return { ...doc, blocks: blocks(doc.blocks), footnotes: footnotes.length ? footnotes : doc.footnotes };
}

function customInline(
  node: Extract<TextViewInline, { type: "custom" }>,
  ctx: ObsidianContext,
  footnotes: TextViewFootnote[],
  nextFootnote: () => number,
): TextViewInline[] {
  const attributes = node.attributes ?? {};
  const body = node.text ?? "";
  switch (node.name) {
    case "obsidian-highlight":
      return [{ type: "highlight", content: [text(attributes["1"] ?? body.replace(/^==|==$/g, ""))] }];
    case "obsidian-inline-footnote": {
      const label = `^[${attributes["1"] ?? ""}]`;
      const index = nextFootnote();
      footnotes.push({
        label,
        index,
        children: [{ type: "paragraph", content: [text(attributes["1"] ?? "")] }],
      });
      return [{ type: "footnoteReference", label, index }];
    }
    case "obsidian-tag": {
      const tag = body.startsWith("#") ? body : `#${body}`;
      return [linkNode(`${TAG_SCHEME}${tag.slice(1)}`, [text(tag)], false)];
    }
    case "obsidian-wiki": {
      const name = attributes["1"] ?? "";
      const anchor = attributes["2"] ?? null;
      const alias = attributes["3"] ?? "";
      const target = ctx.vault.resolve(name, anchor, ctx.file);
      const shown = alias || wikiText(name, anchor);
      const content = [text(shown)];
      if (!target.path) return [linkNode(`${MISSING_SCHEME}${name || anchor || shown}`, content, true)];
      const url = `${NOTE_SCHEME}${encodeURIComponent(target.path)}${target.anchor ? `#${encodeURIComponent(target.anchor)}` : ""}`;
      return [linkNode(url, content, false)];
    }
    case "obsidian-embed": {
      const name = attributes["1"] ?? "";
      const anchor = attributes["2"] ?? null;
      const size = attributes["3"] ?? "";
      const target = ctx.vault.resolveAttachment(name, ctx.file);
      const shown = name || anchor || "file";
      if (!target.path) {
        return [{ ...custom(FILE_EMBED, { name, missing: "1", size }, shown) }];
      }
      if (target.note) {
        return [custom(NOTE_EMBED, { path: target.path, anchor: anchor ?? "", name: shown, size }, shown)];
      }
      if (isImageName(target.path)) {
        const { width, height } = embedSize(size);
        return [{ type: "image", src: target.path, alt: shown, width, height }];
      }
      return [linkNode(`${NOTE_SCHEME}${encodeURIComponent(target.path)}`, [text(shown)], false)];
    }
    default:
      return [node];
  }
}

const isNoteEmbed = (node: TextViewInline) => node.type === "custom" && node.name === NOTE_EMBED;

const hasNoteEmbed = (node: TextViewInline): boolean =>
  isNoteEmbed(node) || ("content" in node && Array.isArray(node.content) && node.content.some(hasNoteEmbed));

/**
 * `content` with each embedded note taken out of the formatting or link around
 * it, which continues on both sides. An embed is a box of its own: inside
 * formatted text or a heading `TextView` draws it over what follows, and a copy
 * takes the two apart in no order a reader would know.
 */
function liftEmbeds(content: TextViewInline[]): TextViewInline[] {
  if (!content.some(hasNoteEmbed)) return content;
  return content.flatMap((node): TextViewInline[] => {
    if (!("content" in node) || !Array.isArray(node.content) || !hasNoteEmbed(node)) return [node];
    const out: TextViewInline[] = [];
    let run: TextViewInline[] = [];
    const flush = () => {
      if (run.length) out.push({ ...node, content: run } as TextViewInline);
      run = [];
    };
    for (const child of liftEmbeds(node.content)) {
      if (isNoteEmbed(child)) {
        flush();
        out.push(child);
      } else run.push(child);
    }
    flush();
    return out;
  });
}

/** What a wikilink shows: its alias, or the name and heading it names. */
function wikiText(name: string, anchor: string | null): string {
  const stem = name.replace(/\.md$/, "");
  if (stem === "") return anchor ? `#${anchor}` : "";
  return anchor ? `${stem}#${anchor}` : stem;
}

/** The anchor a heading text becomes, as GitHub and Obsidian write it. */
export function headingSlug(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s+/g, "-");
}
