// How annotations are drawn in the code view: the editor's decorations (a
// highlight, a gutter mark, a label) and its blocks (room under a line for a
// comment, an insertion of several lines or a form). Functions of the
// annotations, the text and the interface's text size, so they can be tested
// without the editor.

import type { EditorBlock, EditorDecoration } from "nsh/base";
import { type Annotation, type Insertion, type Kind, type Position, type Range, comparePositions, isHandled, isRemoved } from "./model";
import { NUL } from "../app/nulChar";
import { DEFAULT_FONTS, round1 } from "../app/fontModel";
import { fontSettings } from "../app/settings";
import { themeForZoom, zoomLevel } from "../app/zoom";

// Colors that read on a light background and on a dark one: a tint behind the
// text and a text color for each scheme.
export const COLORS = {
  comment: {
    range: "bg-primary/15",
    row: "bg-accent/70",
    mark: "bg-primary",
  },
  deletion: {
    range: "line-through text-red-700 bg-red-500/15 dark:text-red-300 dark:bg-red-500/25",
    mark: "bg-red-500",
  },
  insertion: {
    chip: "rounded-sm bg-green-600/15 px-0.5 text-green-800 dark:bg-green-400/20 dark:text-green-200",
    mark: "bg-green-500",
  },
  draft: {
    range: "bg-sky-400/30 dark:bg-sky-400/25",
    mark: "bg-sky-500",
  },
  /** An annotation sent to the agent: the same colors, calmer. */
  sent: {
    comment: {
      range: "bg-primary/10",
      row: "bg-accent/40",
      mark: "bg-primary/40",
    },
    deletion: {
      range: "line-through text-red-700/60 bg-red-500/5 dark:text-red-300/60 dark:bg-red-500/10",
      mark: "bg-red-500/40",
    },
    insertion: {
      chip: "rounded-sm bg-green-600/5 px-0.5 text-green-800/60 dark:bg-green-400/10 dark:text-green-200/60",
      mark: "bg-green-500/40",
    },
  },
  /** A handled annotation: hardly there, its gutter mark gray. */
  handled: {
    comment: {
      range: "bg-primary/5",
      row: "",
      mark: "bg-muted-foreground/30",
    },
    deletion: {
      range: "line-through text-red-700/40 dark:text-red-300/40",
      mark: "bg-muted-foreground/30",
    },
    insertion: {
      chip: "rounded-sm px-0.5 text-muted-foreground",
      mark: "bg-muted-foreground/30",
    },
  },
} as const;

/** The id of the draft form's block. */
export const DRAFT = `${NUL}draft`;

/** The rows `text` takes in a block, about `perRow` characters to a row. */
export function textRows(text: string, perRow = 100): number {
  return text.split("\n").reduce((n, line) => n + Math.max(1, Math.ceil(line.length / perRow)), 0);
}

const ROW = 18;
/** A line of a card's body: 13 pt text at 1.5. */
const BODY_ROW = 20;
/** The block heights, in points. */
export const HEIGHTS = {
  /** A comment, a deletion or a chip insertion: a header row and the text. */
  card: (text: string) => 50 + (text ? BODY_ROW * textRows(text, 92) : 0),
  /** An insertion drawn as lines: a header row and the lines. */
  lines: (text: string) => 50 + BODY_ROW * text.split("\n").length,
  /** The agent's reply under a handled annotation. */
  reply: (reply: string) => 8 + ROW * textRows(reply),
  /**
   * The form of an annotation of `kind`, from what `AnnotationForm` draws with
   * text of `size` points (`text-xs`): margin, border, padding, then the title,
   * a comment's row of intents, the 64 pt input and the Save row, 6 apart.
   * Each of its texts stays on one line.
   */
  form: (kind: Kind, size = formTextSize()) => {
    const line = Math.ceil(size * 1.3333);
    const around = 2 * (4 + 1 + 8);
    const intents = kind === "comment" ? line + 4 + 6 : 0;
    return around + line + 6 + intents + 64 + 6 + (line + 8);
  },
} as const;

/** The size of the form's text: the theme's `text-xs`, as the zoom and the interface size make it (reactive). */
function formTextSize(): number {
  const points = parseFloat(String(themeForZoom(zoomLevel()).cssVars.theme?.["text-xs"]));
  return round1(points * (fontSettings().uiSize / DEFAULT_FONTS.uiSize));
}

/** Where a selection goes: from `start` to `end`, in order. */
export function ordered(range: Range): Range {
  return comparePositions(range.start, range.end) <= 0 ? range : { start: range.end, end: range.start };
}

/**
 * Where a suggested insertion goes for `selection` (from the anchor to the
 * caret), in `lines`, the text's lines:
 * - with text selected, right after it; when the selection ends at the start of
 *   a line, after the line before it, as new lines;
 * - with none, after the caret's line, as new lines.
 * `prefix` is what goes before the inserted text: a line break for new lines.
 */
export function insertionPoint(lines: readonly string[], selection: Range): { at: Position; prefix: string } {
  const { start, end } = ordered(selection);
  const lineEnd = (line: number) => ({ line, column: lines[line]?.length ?? 0 });
  if (comparePositions(start, end) === 0) return { at: lineEnd(end.line), prefix: "\n" };
  if (end.column === 0 && end.line > start.line) return { at: lineEnd(end.line - 1), prefix: "\n" };
  return { at: end, prefix: "" };
}

/** The line a block of the annotation stands under: its last line (not one it only ends at the start of). */
export function blockLine(range: Range): number {
  const { start, end } = ordered(range);
  return end.column === 0 && end.line > start.line ? end.line - 1 : end.line;
}

/**
 * The line an annotation's block stands under: an insertion at a position's
 * line; a comment on removed code the line before the place where the code
 * was (the first line, at the start of the file); else its range's last line.
 */
export function annotationLine(a: Annotation): number {
  if (isRemoved(a)) {
    const { line, column } = a.range.start;
    return column === 0 && line > 0 ? line - 1 : line;
  }
  return a.kind === "insertion" && a.quote.length === 0 ? a.range.start.line : blockLine(a.range);
}

/** An insertion is drawn as a chip in its line when it is one line inside a line of text; else as lines in a block. */
export function insertionAsChip(a: Insertion): boolean {
  return a.quote.length === 0 && a.range.start.column > 0 && !a.text.includes("\n");
}

/** The text an insertion's block shows: the new lines, without the line break that joins them to the file. */
export function insertedLines(a: Insertion): string {
  return a.text.startsWith("\n") ? a.text.slice(1) : a.text;
}

/** Whether `range` covers its lines' text, indentation and trailing blanks aside. */
function wholeLines(range: Range, lines: readonly string[]): boolean {
  const { start, end } = ordered(range);
  const first = lines[start.line] ?? "";
  const last = lines[end.line] ?? "";
  return first.slice(0, start.column).trim() === "" && (end.column === 0 ? end.line > start.line : last.slice(end.column).trim() === "");
}

/** The decorations of `live`, the annotations found in the text, and of the draft's range. */
export function annotationDecorations(
  live: readonly Annotation[],
  lines: readonly string[],
  draft: Range | null,
): EditorDecoration[] {
  const out: EditorDecoration[] = [];
  const marks = (mark: string) => ({ gutter: { class: mark }, overviewRuler: { class: mark } });
  for (const a of live) {
    // Sent ones are drawn calmer, handled ones muted.
    const colors = a.status === "resolved" ? COLORS.handled : a.status === "sent" ? COLORS.sent : COLORS;
    switch (a.kind) {
      case "comment":
        if (a.removed) {
          // Nothing of it is in the text: a mark on the line its block stands under.
          const at = { line: annotationLine(a), column: 0 };
          out.push({ range: { start: at, end: at }, ...marks(colors.comment.mark) });
        } else {
          // Its rows are tinted; a part of a line is also marked in the text.
          out.push({
            range: a.range,
            ...(wholeLines(a.range, lines) ? {} : { class: colors.comment.range }),
            ...(colors.comment.row ? { lineClass: colors.comment.row } : {}),
            ...marks(colors.comment.mark),
          });
        }
        break;
      case "deletion":
        out.push({ range: a.range, class: colors.deletion.range, ...marks(colors.deletion.mark) });
        break;
      case "insertion": {
        out.push({ range: a.range, ...marks(colors.insertion.mark) });
        if (insertionAsChip(a)) {
          // A label needs a range on one line that is not empty: the character before the place,
          // shown as itself followed by the inserted text.
          const { line, column } = a.range.start;
          const before = (lines[line] ?? "").slice(column - 1, column);
          out.push({
            range: { start: { line, column: column - 1 }, end: { line, column } },
            label: before + a.text,
            labelClass: colors.insertion.chip,
          });
        }
        break;
      }
    }
  }
  if (draft) out.push({ range: ordered(draft), class: COLORS.draft.range, ...marks(COLORS.draft.mark) });
  return out;
}

/** What the agent said it did, shown under a handled annotation; null when it said nothing or the annotation is not handled. */
export function agentReply(a: Annotation): string | null {
  return isHandled(a) && a.reply?.trim() ? a.reply : null;
}

/** The text a card shows for a comment or a deletion: a comment on removed code shows the removed lines too. */
function cardText(a: Annotation): string {
  if (a.kind === "deletion") return a.note ?? "";
  return isRemoved(a) ? `${a.quote.replace(/\n$/, "")}\n${a.text}` : a.text;
}

/** Whether `a` has a block of its own, whether it is open or not: one with the agent's reply has. */
export function hasOwnBlock(a: Annotation): boolean {
  if (agentReply(a)) return true;
  switch (a.kind) {
    case "comment":
      return true;
    case "deletion":
      return Boolean(a.note?.trim());
    case "insertion":
      return !insertionAsChip(a);
  }
}

/** The height of the block `a` takes, or the form while it is edited. */
export function blockHeight(a: Annotation, editing: boolean): number {
  if (editing) return HEIGHTS.form(a.kind);
  const height =
    a.kind === "insertion" && !insertionAsChip(a)
      ? HEIGHTS.lines(insertedLines(a))
      : HEIGHTS.card(cardText(a));
  const reply = agentReply(a);
  return height + (reply ? HEIGHTS.reply(reply) : 0);
}

/**
 * The blocks: one under each annotation that has one, or that is `open` (to
 * edit or delete it), a form for the one being `editing`, and a form for the
 * draft under its last line.
 */
export function annotationBlocks(
  live: readonly Annotation[],
  open: ReadonlySet<string>,
  editing: string | null,
  draft: { range: Range; kind: Kind } | null,
): EditorBlock[] {
  const out: EditorBlock[] = [];
  for (const a of live) {
    if (!hasOwnBlock(a) && !open.has(a.id) && editing !== a.id) continue;
    out.push({ id: a.id, line: annotationLine(a), height: blockHeight(a, editing === a.id) });
  }
  if (draft) {
    const line = draft.kind === "insertion" ? draft.range.start.line : blockLine(draft.range);
    out.push({ id: DRAFT, line, height: HEIGHTS.form(draft.kind) });
  }
  return out;
}

/** The annotations among `live` that the caret at `at` touches (inside their range or at either end). */
export function annotationsAt(live: readonly Annotation[], at: Position): Annotation[] {
  return live.filter((a) => comparePositions(a.range.start, at) <= 0 && comparePositions(at, a.range.end) <= 0);
}

/** A short name of an annotation's kind, for the UI. */
export function kindName(a: Annotation | Kind): string {
  const kind = typeof a === "string" ? a : a.kind;
  if (typeof a !== "string" && a.kind === "comment") {
    const name = a.intent === "question" ? "Question" : a.intent === "change" ? "Change request" : "Comment";
    return isRemoved(a) ? `${name} on removed code` : name;
  }
  return kind === "comment" ? "Comment" : kind === "deletion" ? "Suggested deletion" : "Suggested insertion";
}

/** The first line of `text`, cut to `max` characters. */
export function firstLine(text: string, max = 60): string {
  const line = text.split("\n").find((l) => l.trim()) ?? "";
  const trimmed = line.trim();
  return trimmed.length > max ? trimmed.slice(0, max - 1) + "…" : trimmed;
}
