// The annotation model. An annotation is a note about a file that lives
// outside it: a comment, a suggested deletion or a suggested insertion. It
// never changes the file; it only remembers where in the file it belongs.

/**
 * A place in a file: a 0-based line and a 0-based column counted in UTF-16
 * code units, as the editor counts them. Lines are separated by "\n".
 */
export interface Position {
  line: number;
  column: number;
}

/** From `start` (included) to `end` (excluded). An empty range is a position. */
export interface Range {
  start: Position;
  end: Position;
}

/** pending: not sent to the agent yet; sent: given to the agent; resolved: done with. */
export type Status = "pending" | "sent" | "resolved";

export const STATUSES: readonly Status[] = ["pending", "sent", "resolved"];

/**
 * Which annotations the app shows: those not handled yet (pending or sent),
 * the handled ones (resolved, by the user or by an agent over MCP), or all.
 */
export type Filter = "pending" | "handled" | "all";

export const FILTERS: readonly Filter[] = ["pending", "handled", "all"];

/** Whether `a` is handled: resolved, with or without the agent's reply. */
export function isHandled(a: { status: Status }): boolean {
  return a.status === "resolved";
}

/** Whether `filter` shows `a`. */
export function shownBy(filter: Filter, a: { status: Status }): boolean {
  return filter === "all" || (filter === "handled") === isHandled(a);
}

/** How many characters of context an annotation keeps on each side of its quote. */
export const CONTEXT_LENGTH = 32;

interface Common {
  id: string;
  /** The file's path relative to the open folder, with "/" separators. */
  path: string;
  /** Where the annotation was last found in the file. */
  range: Range;
  /** The file's text in `range` (empty for an insertion at a position). */
  quote: string;
  /** Up to CONTEXT_LENGTH characters of the file right before the quote. */
  before: string;
  /** Up to CONTEXT_LENGTH characters of the file right after the quote. */
  after: string;
  /** When it was made, as an ISO 8601 string. */
  createdAt: string;
  status: Status;
  /** When it was last given to the agent; absent for one sent before this was kept. */
  sentAt?: string;
  /** What the agent said it did, when it marked the annotation handled over MCP. */
  reply?: string;
  /**
   * Made in the diff view: what the changes were measured against there, as
   * git names it ("HEAD", a branch, a commit), so the agent knows what was
   * reviewed.
   */
  base?: string;
  /** Made while browsing a branch: the branch and the commit it pointed at then. */
  branch?: string;
  commit?: string;
}

/**
 * A comment on a range; or, with `removed`, on code a change removed: its
 * `quote` is the removed text, which is not in the file, and its `range` is
 * the empty place in the file where the text was, found again by its context.
 */
export interface Comment extends Common {
  kind: "comment";
  text: string;
  /** What the comment asks for; absent for a plain comment. */
  intent?: Intent;
  removed?: true;
}

/** A suggestion to delete a range. */
export type Intent = "question" | "change";

export const INTENTS: readonly Intent[] = ["question", "change"];

export interface Deletion extends Common {
  kind: "deletion";
  note?: string;
}

/** A suggestion to insert `text` at a position (empty range) or to put it in place of a range. */
export interface Insertion extends Common {
  kind: "insertion";
  text: string;
  note?: string;
}

export type Annotation = Comment | Deletion | Insertion;
export type Kind = Annotation["kind"];

/** What only a comment, a deletion or an insertion has. */
export type Content =
  | { kind: "comment"; text: string; removed?: true; intent?: Intent }
  | { kind: "deletion"; note?: string }
  | { kind: "insertion"; text: string; note?: string };

/** The offset of the start of each line of `text`. */
export function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
  return starts;
}

/** The position of `offset` in a text whose line starts are `starts`. */
export function positionAt(starts: readonly number[], offset: number): Position {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= offset) lo = mid;
    else hi = mid - 1;
  }
  return { line: lo, column: offset - starts[lo] };
}

/** The offset of `pos` in `text` (whose line starts are `starts`), clamped to the text. */
export function offsetAt(text: string, starts: readonly number[], pos: Position): number {
  if (pos.line < 0) return 0;
  if (pos.line >= starts.length) return text.length;
  const lineEnd = pos.line + 1 < starts.length ? starts[pos.line + 1] - 1 : text.length;
  return starts[pos.line] + Math.max(0, Math.min(pos.column, lineEnd - starts[pos.line]));
}

export function comparePositions(a: Position, b: Position): number {
  return a.line - b.line || a.column - b.column;
}

/** A new random id. */
export function newId(): string {
  return crypto.randomUUID();
}

/** The quote and context of the text between `from` and `to`. */
export function quoteAt(text: string, from: number, to: number): { quote: string; before: string; after: string } {
  return {
    quote: text.slice(from, to),
    before: text.slice(Math.max(0, from - CONTEXT_LENGTH), from),
    after: text.slice(to, to + CONTEXT_LENGTH),
  };
}

/**
 * Makes an annotation on `range` of the file at `path`, whose current text is
 * `text`. The range may be given backwards (as a selection can be); it is
 * clamped to the text.
 */
export function createAnnotation(
  args: {
    path: string;
    text: string;
    range: Range;
    content: Content;
    id?: string;
    now?: Date;
    branch?: string;
    commit?: string;
  },
): Annotation {
  const starts = lineStarts(args.text);
  let from = offsetAt(args.text, starts, args.range.start);
  let to = offsetAt(args.text, starts, args.range.end);
  if (from > to) [from, to] = [to, from];
  return {
    ...args.content,
    id: args.id ?? newId(),
    path: args.path,
    range: { start: positionAt(starts, from), end: positionAt(starts, to) },
    ...quoteAt(args.text, from, to),
    createdAt: (args.now ?? new Date()).toISOString(),
    status: "pending",
    ...(args.branch ? { branch: args.branch } : {}),
    ...(args.commit ? { commit: args.commit } : {}),
  };
}

/**
 * The content of a new annotation of `kind` from what was written in its
 * form, `text`; `prefix` goes before an insertion's text (a line break for
 * new lines). A deletion's empty note is no note.
 */
export function draftContent(kind: Kind, text: string, prefix = "", intent?: Intent): Content {
  if (kind === "comment") return { kind: "comment", text, ...(intent ? { intent } : {}) };
  if (kind === "deletion") return text.trim() ? { kind: "deletion", note: text } : { kind: "deletion" };
  return { kind: "insertion", text: prefix + text };
}

/** What an annotation's form edits: a comment's text, a deletion's note, an insertion's lines. */
export function editableText(a: Annotation): string {
  if (a.kind === "comment") return a.text;
  if (a.kind === "deletion") return a.note ?? "";
  return a.text.startsWith("\n") ? a.text.slice(1) : a.text;
}

/** `a` with what its form edits set to `text` (see `editableText`). */
export function withEditedText(a: Annotation, text: string): Annotation {
  if (a.kind === "comment") return { ...a, text };
  if (a.kind === "deletion") {
    const { note: _, ...rest } = a;
    return text.trim() ? { ...rest, note: text } : rest;
  }
  return { ...a, text: (a.text.startsWith("\n") ? "\n" : "") + text };
}

/** A comment on code a change removed (see `Comment`). */
export function isRemoved(a: Annotation): boolean {
  return a.kind === "comment" && a.removed === true;
}

/**
 * Makes a comment on `removed`, text a change took out of the file at `path`,
 * at `at`: the place in the file's current text, `text`, where it was.
 */
export function createRemovedComment(args: {
  path: string;
  text: string;
  at: Position;
  removed: string;
  comment: string;
  id?: string;
  now?: Date;
}): Annotation {
  const point = createAnnotation({
    path: args.path,
    text: args.text,
    range: { start: args.at, end: args.at },
    content: { kind: "comment", text: args.comment, removed: true },
    id: args.id,
    now: args.now,
  });
  return { ...point, quote: args.removed };
}
