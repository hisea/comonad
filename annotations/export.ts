// Export: annotations as Markdown for a coding agent, to paste into a chat.
// Grouped by file; each annotation gives its lines, the quoted code and what
// to do, in plain words. Line numbers in the text are 1-based, as an agent
// reading the file expects.

import { type Annotation, type Insertion, type Range, CONTEXT_LENGTH, comparePositions } from "./model";

export interface ExportOptions {
  /** Ids of the annotations whose quote is no longer in the file (see `anchor`). */
  stale?: ReadonlySet<string>;
}

/** The Markdown text of `annotations`, files in path order, annotations in line order. */
export function exportMarkdown(annotations: readonly Annotation[], options: ExportOptions = {}): string {
  if (annotations.length === 0) return "# Review notes\n\nNo annotations.\n";
  const byPath = new Map<string, Annotation[]>();
  for (const a of annotations) {
    const list = byPath.get(a.path);
    if (list) list.push(a);
    else byPath.set(a.path, [a]);
  }
  const paths = [...byPath.keys()].sort();
  const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
  const parts = [
    "# Review notes",
    `${count(annotations.length, "note")} on ${count(paths.length, "file")}. ` +
      "Line numbers are 1-based and refer to the files as they were when the notes were made.",
  ];
  let n = 0;
  for (const p of paths) {
    parts.push(`## \`${p}\``);
    const list = byPath.get(p)!.slice().sort((a, b) => comparePositions(a.range.start, b.range.start));
    for (const a of list) parts.push(section(++n, a, options.stale?.has(a.id) ?? false));
  }
  return parts.join("\n\n") + "\n";
}

function section(n: number, a: Annotation, stale: boolean): string {
  const lines = lineSpan(a.range);
  const lang = language(a.path);
  const out: string[] = [];
  const quoted = () => codeBlock(a.quote, lang);
  switch (a.kind) {
    case "comment":
      out.push(`### ${n}. Comment on ${lines.label}`, quoted(), a.text.trim());
      break;
    case "deletion": {
      const what = wholeLines(a) ? (lines.count === 1 ? "this line" : "these lines") : "this text";
      out.push(`### ${n}. Suggested deletion, ${lines.label}`, quoted(), `Delete ${what}.`);
      break;
    }
    case "insertion":
      if (a.quote.length > 0) {
        const what = wholeLines(a) ? (lines.count === 1 ? "this line" : "these lines") : "this text";
        out.push(`### ${n}. Suggested replacement, ${lines.label}`, quoted(), `Replace ${what} with:`);
        out.push(codeBlock(a.text, lang));
      } else {
        const { place, text } = insertionPlace(a);
        out.push(`### ${n}. Suggested insertion, ${lines.label}`, `${place}:`, codeBlock(text, lang));
      }
      break;
  }
  if (a.kind !== "comment" && a.note?.trim()) out.push(`Note: ${a.note.trim()}`);
  if (stale) {
    out.push("(This code has changed since the note was made: the quoted text is no longer in the file.)");
  }
  return out.join("\n\n");
}

/** The lines a range covers, 1-based; a range ending at the start of a line does not cover that line. */
function lineSpan(range: Range): { label: string; count: number } {
  const first = range.start.line + 1;
  const endsAtLineStart = range.end.column === 0 && range.end.line > range.start.line;
  const last = range.end.line + (endsAtLineStart ? 0 : 1);
  return first === last ? { label: `line ${first}`, count: 1 } : { label: `lines ${first}–${last}`, count: last - first + 1 };
}

/** The quote is whole lines: it starts at a line's start and ends at a line's end. */
function wholeLines(a: Annotation): boolean {
  const endsAtLineEnd = a.quote.endsWith("\n") || a.after.length === 0 || a.after.startsWith("\n");
  return a.range.start.column === 0 && a.quote.length > 0 && endsAtLineEnd;
}

/**
 * Where an insertion at a position goes, in words, and the text to show for
 * it: new lines are shown without the line break that joins them to the file.
 */
function insertionPlace(a: Insertion): { place: string; text: string } {
  const { line, column } = a.range.start;
  const atLineEnd = a.after.length === 0 || a.after.startsWith("\n");
  // The text from the line's start to the position, and from it to the line's end.
  const head = lineBeforePosition(a).trimStart();
  const tail = a.after.split("\n", 1)[0] + (a.after.includes("\n") || a.after.length < CONTEXT_LENGTH ? "" : "…");
  if (column === 0 && a.text.endsWith("\n")) {
    const text = a.text.slice(0, -1);
    if (line === 0) return { place: "Insert at the start of the file", text };
    return { place: `Insert after line ${line}${mention(lineBeforePosition(a))}`, text };
  }
  if (atLineEnd && a.text.startsWith("\n")) {
    return { place: `Insert after line ${line + 1}${mention(lineBeforePosition(a))}`, text: a.text.slice(1) };
  }
  if (atLineEnd) return { place: `Add at the end of line ${line + 1}${mention(lineBeforePosition(a))}`, text: a.text };
  if (column === 0) return { place: `Insert at the start of line ${line + 1}${mention(tail)}`, text: a.text };
  return {
    place: `Insert in line ${line + 1}, at column ${column + 1}, between ${inlineCode(head)} and ${inlineCode(tail)}`,
    text: a.text,
  };
}

/**
 * The line that ends at an insertion's position (at a line's start: the line
 * before it), as far as the context holds it: it may hold only its end.
 */
function lineBeforePosition(a: Insertion): string {
  const text = a.range.start.column === 0 ? a.before.slice(0, -1) : a.before;
  const start = text.lastIndexOf("\n");
  const whole = start !== -1 || a.before.length < CONTEXT_LENGTH;
  return (whole ? "" : "…") + text.slice(start + 1);
}

/** ` (`line`)`, naming a line by its text, or nothing for a blank line. */
function mention(line: string): string {
  return line.trim() ? ` (${inlineCode(line.trim())})` : "";
}

/** `text` in a fenced code block whose fence no line of it can close. */
function codeBlock(text: string, lang: string): string {
  const body = text.replace(/\n$/, "");
  const longest = Math.max(0, ...(body.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `${fence}${lang}\n${body}\n${fence}`;
}

/** `text` as inline code. */
function inlineCode(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const ticks = "`".repeat(longest + 1);
  const pad = text.startsWith("`") || text.endsWith("`") ? " " : "";
  return `${ticks}${pad}${text}${pad}${ticks}`;
}

const LANGUAGES: Record<string, string> = {
  c: "c", cc: "cpp", cpp: "cpp", cs: "csharp", css: "css", go: "go", h: "c", hpp: "cpp", html: "html",
  java: "java", js: "js", json: "json", jsx: "jsx", kt: "kotlin", md: "markdown", py: "python", rb: "ruby",
  rs: "rust", sh: "sh", sql: "sql", swift: "swift", toml: "toml", ts: "ts", tsx: "tsx", yaml: "yaml", yml: "yaml",
};

/** The code block language for a file, from its extension; none when unknown. */
function language(filePath: string): string {
  const name = filePath.slice(filePath.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? (LANGUAGES[name.slice(dot + 1).toLowerCase()] ?? "") : "";
}
