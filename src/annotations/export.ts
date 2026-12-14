import type { Comment } from "./model";
// Export: annotations as Markdown for a coding agent, to paste into a chat.
// Grouped by file; each annotation gives its lines, the quoted code and what
// to do, in plain words. Line numbers in the text are 1-based, as an agent
// reading the file expects.

import { type Annotation, type Insertion, type Range, CONTEXT_LENGTH, comparePositions } from "./model";
import type { Scope } from "./scope";

export interface ExportOptions {
  /** Ids of the annotations whose quote is no longer in the file (see `anchor`). */
  stale?: ReadonlySet<string>;
  /** The branch and commit the annotations belong to, named at the top. */
  scope?: Scope;
}

/**
 * The Markdown text of `annotations`, files in path order, annotations in line
 * order. The stale ones (whose quote is no longer in their file) come last,
 * under a heading of their own, with their quoted text and no line numbers.
 */
export function exportMarkdown(annotations: readonly Annotation[], options: ExportOptions = {}): string {
  if (annotations.length === 0) return "# Review notes\n\nNo annotations.\n";
  const isStale = (a: Annotation) => options.stale?.has(a.id) ?? false;
  const byPath = new Map<string, Annotation[]>();
  for (const a of annotations) {
    if (isStale(a)) continue;
    const list = byPath.get(a.path);
    if (list) list.push(a);
    else byPath.set(a.path, [a]);
  }
  const fileCount = new Set(annotations.map((a) => a.path)).size;
  const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
  const parts = ["# Review notes"];
  const scopeLine = options.scope ? scopeName(options.scope) : null;
  if (scopeLine) parts.push(scopeLine);
  parts.push(
    `${count(annotations.length, "note")} on ${count(fileCount, "file")}. ` +
      "Line numbers are 1-based and refer to the files as they were when the notes were made.",
  );
  // What the notes made in the diff view reviewed.
  const bases = [...new Set(annotations.flatMap((a) => (a.base === undefined ? [] : [a.base])))].sort();
  if (bases.length > 0) parts.push(`Base: the changes against ${bases.map(inlineCode).join(" and against ")}.`);
  let n = 0;
  for (const p of [...byPath.keys()].sort()) {
    parts.push(`## \`${p}\``);
    const list = byPath.get(p)!.slice().sort((a, b) => comparePositions(a.range.start, b.range.start));
    for (const a of list) parts.push(section(++n, a));
  }
  const stale = annotations
    .filter(isStale)
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : comparePositions(a.range.start, b.range.start)));
  if (stale.length > 0) {
    parts.push(
      "## Notes on code that has changed",
      "The text these notes quote is no longer in their files, so they have no line numbers. " +
        "Find where they apply now, if anywhere.",
    );
    for (const a of stale) parts.push(staleSection(++n, a));
  }
  return parts.join("\n\n") + "\n";
}

/**
 * The text to give the agent for the pending annotations among `annotations`
 * (`stale`: as in `exportMarkdown`), and their ids; `null` when none is pending.
 */
export function exportPending(
  annotations: readonly Annotation[],
  stale: ReadonlySet<string>,
  scope?: Scope,
): { text: string; ids: string[] } | null {
  const pending = annotations.filter((a) => a.status === "pending");
  if (pending.length === 0) return null;
  return { text: exportMarkdown(pending, { stale, scope }), ids: pending.map((a) => a.id) };
}

/** The branch and commit the notes belong to; nothing for a folder outside a repository. */
function scopeName(scope: Scope): string | null {
  if (scope.kind !== "repo") return null;
  const at = scope.short || scope.commit.slice(0, 8);
  return scope.branch !== null
    ? `Branch ${inlineCode(scope.branch)}, commit ${inlineCode(at)}.`
    : `Detached HEAD at commit ${inlineCode(at)}.`;
}

/** What a comment is headed as: its intent's name. */
function commentName(a: Comment): string {
  return a.intent === "question" ? "Question" : a.intent === "change" ? "Change request" : "Comment";
}

function section(n: number, a: Annotation): string {
  const lines = lineSpan(a.range);
  const lang = language(a.path);
  const out: string[] = [];
  const quoted = () => codeBlock(a.quote, lang);
  switch (a.kind) {
    case "comment":
      if (a.removed) out.push(`### ${n}. ${commentName(a)} on removed code, ${removedPlace(a.range)}`, `${removedBy(a)}:`, quoted(), a.text.trim());
      else out.push(`### ${n}. ${commentName(a)} on ${lines.label}`, quoted(), a.text.trim());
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
  return out.join("\n\n");
}

/** An annotation whose quote is no longer in its file: what it quoted and what to do, without lines. */
function staleSection(n: number, a: Annotation): string {
  const lang = language(a.path);
  const file = inlineCode(a.path);
  const out: string[] = [];
  const what = wholeLines(a) ? "these lines" : "this text";
  switch (a.kind) {
    case "comment":
      if (a.removed) out.push(`### ${n}. ${commentName(a)} on removed code in ${file}`, `${removedBy(a)}:`, codeBlock(a.quote, lang), a.text.trim());
      else out.push(`### ${n}. ${commentName(a)} in ${file}`, codeBlock(a.quote, lang), a.text.trim());
      break;
    case "deletion":
      out.push(`### ${n}. Suggested deletion in ${file}`, codeBlock(a.quote, lang), `Delete ${what}.`);
      break;
    case "insertion":
      if (a.quote.length > 0) {
        out.push(`### ${n}. Suggested replacement in ${file}`, codeBlock(a.quote, lang), `Replace ${what} with:`);
        out.push(codeBlock(a.text, lang));
      } else {
        const { place, text } = stalePlace(a);
        out.push(`### ${n}. Suggested insertion in ${file}`, `${place}:`, codeBlock(text, lang));
      }
      break;
  }
  if (a.kind !== "comment" && a.note?.trim()) out.push(`Note: ${a.note.trim()}`);
  return out.join("\n\n");
}

/**
 * Where an insertion at a position went, by the text around it (its context),
 * for one whose place is no longer in the file; and the text to show for it.
 */
function stalePlace(a: Insertion): { place: string; text: string } {
  const atLineStart = a.before.length === 0 || a.before.endsWith("\n");
  const atLineEnd = a.after.length === 0 || a.after.startsWith("\n");
  let text = a.text;
  let newLines = false;
  if (atLineStart && text.endsWith("\n")) [text, newLines] = [text.slice(0, -1), true];
  else if (atLineEnd && text.startsWith("\n")) [text, newLines] = [text.slice(1), true];
  if (a.before.length === 0) return { place: "Insert at the start of the file", text };
  const head = atLineStart ? a.before.slice(0, -1) : a.before;
  const start = head.lastIndexOf("\n");
  const line = (start !== -1 || a.before.length < CONTEXT_LENGTH ? "" : "…") + head.slice(start + 1);
  if (line.trim()) {
    const place = newLines ? `Insert after the line ${inlineCode(line.trim())}` : `Insert right after ${inlineCode(line.trimStart())}`;
    return { place, text };
  }
  const tail = a.after.replace(/^\n/, "").split("\n", 1)[0];
  if (tail.trim()) return { place: `Insert right before ${inlineCode(tail.trimEnd())}`, text };
  return { place: "Insert where the file had a blank line", text };
}

/** Where removed code was, in words, from the empty range of the place in the file. */
function removedPlace(range: Range): string {
  const { line, column } = range.start;
  if (column > 0) return `in line ${line + 1}`;
  return line === 0 ? "at the start of the file" : `after line ${line}`;
}

/** What removed the code a comment is on: the change against its base. */
function removedBy(a: Annotation): string {
  return a.base === undefined ? "Removed by the change" : `Removed by the change against ${inlineCode(a.base)}`;
}

/** The lines a range covers, 1-based; a range ending at the start of a line does not cover that line. */
export function lineSpan(range: Range): { label: string; count: number } {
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
