// The code view's side of giallo: calls the native highlighter, and turns
// the runs of the visible lines into `EditorDecoration`s. The file's text and
// the file on disk stay the app's: the decorations only color what is already
// there.

import { colorScheme } from "nsh";
import type { EditorDecoration } from "nsh/base";
import { comparePositions, type Range } from "../annotations/model";
import { Highlight } from "comonad-native";
import type { SyntaxTheme } from "../app/theme";

/** A token style the native highlighter gives, for both appearances. */
export interface HighlightStyle {
  light: string;
  dark: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strikethrough: boolean;
}

/** A token run in one line: UTF-16 columns, `end` exclusive. */
export interface HighlightRun {
  line: number;
  start: number;
  end: number;
  style: number;
}

/** The giallo themes a session parses with. */
export interface HighlightThemes {
  light: SyntaxTheme;
  dark: SyntaxTheme;
}

/** What a parse reports: its grammar, line count and the theme's text colors. */
export interface HighlightInfo {
  language: string;
  lines: number;
  parseMs: number;
  foregroundLight: string;
  foregroundDark: string;
  backgroundLight: string;
  backgroundDark: string;
  styles: HighlightStyle[];
  /** The text was over the byte budget: nothing was parsed. */
  skipped: boolean;
}

/** The visible part of a parse. */
export interface HighlightSlice {
  runs: HighlightRun[];
}

/**
 * Above this size giallo leaves the file to nsh's own colors: a full parse
 * and all its runs would cost more than a reading app should spend on one
 * file. The 26,000-line fixture is about 1.3 MB.
 *
 * TSX can only count UTF-16 code units; this is a cheap upper-bound filter.
 * The native `begin` also checks the exact UTF-8 byte length before it parses,
 * so a BMP text just under this unit count cannot bypass it with 3-byte
 * characters.
 */
export const MAX_HIGHLIGHT_BYTES = 4 * 1024 * 1024;

/** Whether `text` is too large to hand to giallo. */
export function highlightTooLarge(text: string): boolean {
  return text.length > MAX_HIGHLIGHT_BYTES;
}

/** A parsed text, kept in Rust between scrolls. */
export interface HighlightSession {
  readonly id: string;
  begin(path: string, text: string): Promise<HighlightInfo>;
  slice(startLine: number, endLine: number): Promise<HighlightSlice>;
  finish(): void;
}

let nextSession = 0;

/** A session for one file; `begin` may be called again after an edit or theme change. */
export function openHighlight(themes: HighlightThemes): HighlightSession {
  const id = `highlight-${Date.now()}-${nextSession++}`;
  let finished = false;
  return {
    id,
    begin: (path, text) => Highlight.begin(id, path, text, themes.light.name, themes.dark.name),
    slice: (startLine, endLine) => Highlight.slice(id, startLine, endLine),
    finish() {
      if (finished) return;
      finished = true;
      Highlight.finish(id);
    },
  };
}

/** The inline style of one token in the current appearance. */
export function highlightRunStyle(token: HighlightStyle, dark = colorScheme() === "dark"): Record<string, unknown> {
  const style: Record<string, unknown> = { color: dark ? token.dark : token.light };
  if (token.bold) style.fontWeight = "bold";
  if (token.italic) style.fontStyle = "italic";
  const decorations = [token.underline ? "underline" : null, token.strikethrough ? "line-through" : null].filter(
    Boolean,
  );
  if (decorations.length > 0) style.textDecorationLine = decorations.join(" ");
  return style;
}

// The decoration made of each run and the inline style of each token style: a
// run carried over an edit gives the object it gave before.
const made = new WeakMap<HighlightRun, EditorDecoration>();
const inlineStyles = [new WeakMap<HighlightStyle, Record<string, unknown>>(), new WeakMap<HighlightStyle, Record<string, unknown>>()];

/** The decorations of `runs` in the current appearance, with `styles`. */
export function highlightDecorations(
  runs: readonly HighlightRun[],
  styles: readonly HighlightStyle[],
  dark = colorScheme() === "dark",
): EditorDecoration[] {
  const out: EditorDecoration[] = [];
  // One object per token style, not per run: a window has thousands of runs.
  const inline = inlineStyles[dark ? 1 : 0];
  for (const run of runs) {
    const token = styles[run.style];
    if (!token || run.start >= run.end) continue;
    let style = inline.get(token);
    if (!style) inline.set(token, (style = highlightRunStyle(token, dark)));
    let decoration = made.get(run);
    if (decoration?.style !== style) {
      decoration = {
        range: {
          start: { line: run.line, column: run.start },
          end: { line: run.line, column: run.end },
        },
        style,
      };
      made.set(run, decoration);
    }
    out.push(decoration);
  }
  return out;
}

/** `range` without `cut`, which overlaps it, as the parts before and after it. */
function subtractRange(range: Range, cut: Range): Range[] {
  if (comparePositions(range.end, cut.start) <= 0 || comparePositions(cut.end, range.start) <= 0) return [range];
  const out: Range[] = [];
  if (comparePositions(range.start, cut.start) < 0) out.push({ start: range.start, end: cut.start });
  if (comparePositions(cut.end, range.end) < 0) out.push({ start: cut.end, end: range.end });
  return out;
}

/** `decorations` without their text styles over `ranges`: an annotation's text color and strike win. */
export function withoutTokenStyles(decorations: readonly EditorDecoration[], ranges: readonly Range[]): EditorDecoration[] {
  if (ranges.length === 0) return [...decorations];
  // Nearly every run is on a line no range is on: it stays the object it is.
  // This runs over thousands of runs at each new window of a scroll, so its
  // work follows the runs' lines, never a range's length: a deletion can be
  // most of a large file.
  let first = Infinity;
  let last = -1;
  for (const { range } of decorations) {
    first = Math.min(first, range.start.line);
    last = Math.max(last, range.end.line);
  }
  const near = ranges.filter((range) => range.end.line >= first && range.start.line <= last);
  const touched = new Set<number>();
  for (const range of near) {
    const to = Math.min(range.end.line, last);
    for (let line = Math.max(range.start.line, first); line <= to; line++) touched.add(line);
  }
  const out: EditorDecoration[] = [];
  for (const decoration of decorations) {
    const { start, end } = decoration.range;
    let line = start.line;
    while (line <= end.line && !touched.has(line)) line++;
    if (line > end.line) {
      out.push(decoration);
      continue;
    }
    let parts = [decoration.range];
    for (const range of near) {
      if (range.end.line < start.line || range.start.line > end.line) continue;
      parts = parts.flatMap((part) => subtractRange(part, range));
    }
    for (const range of parts) out.push({ ...decoration, range });
  }
  return out;
}

/** The theme's text color, for the editor's default text. */
export function highlightTextColor(info: HighlightInfo, dark = colorScheme() === "dark"): string {
  return dark ? info.foregroundDark : info.foregroundLight;
}
