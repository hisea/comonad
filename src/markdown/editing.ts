// The Markdown source's editing helpers: what Return does in a list (a new
// item, a task's box, or the end of an empty item), indenting and outdenting
// list items, wrapping a selection in emphasis, code, a link or a strike, a
// task's box turned on and off, a pasted address made a link, and a table
// reformatted as Tab moves between its cells. Every function is pure: the
// caller puts the text it returns in the editor as an unsaved edit.

/** A list item line, as the helpers read one. */
export interface ListItem {
  /** The white space before the marker. */
  indent: string;
  /** The marker: `-`, `*`, `+`, or `1.` / `1)` for an ordered item. */
  marker: string;
  ordered: boolean;
  /** An ordered item's number. */
  number: number;
  /** The white space after the marker (or after the task's box). */
  spaces: string;
  /** A task's box: its character (`" "`, `"x"`, `"X"`, `"/"`, ...), or null when the item has none. */
  box: string | null;
  /** The item's text after its marker and box. */
  content: string;
}

const LIST_ITEM = /^(\s*)([-*+]|\d{1,9}[.)])([ \t]+|$)(?:\[([ xX/>?-])\]([ \t]*))?(.*)$/;
const RULE = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;

/** The list item `line` holds, or null (a thematic break is not one). */
export function listItem(line: string): ListItem | null {
  if (RULE.test(line)) return null;
  const m = LIST_ITEM.exec(line);
  if (!m) return null;
  const ordered = /\d/.test(m[2]);
  return {
    indent: m[1],
    marker: m[2],
    ordered,
    number: ordered ? Number(m[2].slice(0, -1)) : 1,
    spaces: m[5] ?? m[3],
    box: m[4] === undefined ? null : m[4],
    content: m[6],
  };
}

/** The indentation one Tab adds: two columns of spaces unless the file indents with a tab. */
export function indentUnit(text: string): string {
  // A Markdown file that already indents its lists with tabs keeps doing so.
  const lines = text.split("\n", 200);
  for (const line of lines) {
    if (/^\t+[-*+\d]/.test(line)) return "\t";
  }
  return "  ";
}

/** The marker a continued item gets after `item`: the same bullet, or the next ordered number. */
export function continuedMarker(item: ListItem): string {
  if (!item.ordered) return item.marker;
  const next = item.number + 1;
  return `${next}${item.marker.slice(-1)}`;
}

/**
 * What Return makes after `line`'s list item: the text of the next line, or
 * `null` when the line is not a list item. An empty item ends the list: its
 * marker goes and it outdents one level (`ended`).
 */
export function continueList(line: string, unit: string): { text: string; ended: boolean } | null {
  const item = listItem(line);
  if (!item) return null;
  if (item.content.trim() === "") {
    const indent = item.indent.startsWith(unit) ? item.indent.slice(unit.length) : "";
    return { text: indent, ended: true };
  }
  const box = item.box === null ? "" : "[ ] ";
  return { text: `${item.indent}${continuedMarker(item)}${item.spaces || " "}${box}`, ended: false };
}

/** What Return, typed in the editor, should become: the text, and where the caret goes. */
export interface ReturnEdit {
  text: string;
  caret: { line: number; column: number };
}

/**
 * The text after Return (the editor's own newline, with any auto-indent) in a
 * Markdown list, and where the caret belongs: the next item, a new task's box,
 * or the end of an empty item. Null when the edit is not a Return in a list.
 * The caller hands the result to the file as an unsaved edit.
 */
export function continueAfterNewline(
  previous: string,
  next: string,
  kindAt: (line: number) => string | null,
): ReturnEdit | null {
  if (next.length <= previous.length) return null;
  let prefix = 0;
  while (prefix < previous.length && previous[prefix] === next[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < previous.length - prefix &&
    previous[previous.length - 1 - suffix] === next[next.length - 1 - suffix]
  ) {
    suffix++;
  }
  const inserted = next.slice(prefix, next.length - suffix);
  // A Return: one newline, and at most the indentation the editor adds after it.
  if (!/^\n[ \t]*$/.test(inserted)) return null;
  const line = previous.slice(0, prefix).split("\n").length - 1;
  if (kindAt(line) === "code") return null;
  const lines = previous.split("\n");
  const text = lines[line] ?? "";
  const item = continueList(text, indentUnit(previous));
  if (!item) return null;
  const nextLines = next.split("\n");
  if (item.ended) {
    nextLines[line] = item.text;
  } else {
    // The new line starts with the indent the editor added: the item takes it.
    nextLines[line + 1] = `${item.text}${nextLines[line + 1].replace(/^[ \t]*/, "")}`;
  }
  return { text: nextLines.join("\n"), caret: { line: line + 1, column: item.ended ? 0 : item.text.length } };
}

/**
 * Whether line `at` is a list item or inside one: an indented line under an
 * item, with only indented and blank lines between.
 */
export function inList(lines: readonly string[], at: number): boolean {
  const line = lines[at] ?? "";
  if (listItem(line)) return true;
  if (!/^[ \t]/.test(line)) return false;
  for (let i = at - 1; i >= 0; i--) {
    if (listItem(lines[i])) return true;
    if (!/^([ \t]|$)/.test(lines[i])) return false;
  }
  return false;
}

/**
 * `line`, a line of a list, indented one level on `dir` (`1`: Tab, `-1`:
 * Shift+Tab). Null when there is nothing to indent or outdent.
 */
export function indentListLine(line: string, dir: 1 | -1, unit: string): string | null {
  if (dir === 1) {
    if (line.trim() === "") return null;
    return unit + line;
  }
  if (line.startsWith(unit)) return line.slice(unit.length);
  if (line.startsWith("\t")) return line.slice(1);
  const spaces = /^ +/.exec(line)?.[0].length ?? 0;
  if (spaces === 0) return null;
  return line.slice(Math.min(spaces, unit.length));
}

/** Wraps `text` between `before` and `after`: what emphasis, code and strike insert. */
export function wrapSelection(text: string, before: string, after: string): string {
  return `${before}${text}${after}`;
}

/** A Markdown link to `url` with `text` as its label. */
export function linkMarkdown(text: string, url: string): string {
  return `[${text}](${url})`;
}

/** Whether `url` is an address a selection can become a link to (not arbitrary text). */
export function looksLikeUrl(url: string): boolean {
  const t = url.trim();
  if (t === "" || /\s/.test(t)) return false;
  return /^(?:https?|ftp|mailto):\/?\/?\S+$|^www\.\S+\.\S+$|^[\w.-]+\.[a-z]{2,}(?:\/\S*)?$/i.test(t);
}

/** `line` with its task's box turned on when `checked`, off when not; null when it has no box. */
export function setTaskChecked(line: string, checked: boolean): string | null {
  const m = /\[([^\]\n])\]/.exec(line);
  if (!m) return null;
  const at = m.index + 1;
  return `${line.slice(0, at)}${checked ? "x" : " "}${line.slice(at + 1)}`;
}

/** `line` with its task's box turned over. */
export function toggleTask(line: string): string | null {
  const m = /\[([^\]\n])\]/.exec(line);
  if (!m) return null;
  return setTaskChecked(line, m[1].trim() === "");
}

/**
 * `line` made a task item: a list item without a box gets one; text that is
 * not a list item becomes a new unchecked task.
 */
export function makeTask(line: string): string {
  const item = listItem(line);
  if (item && item.box === null) {
    const at = item.indent.length + item.marker.length + item.spaces.length;
    return `${line.slice(0, at)}[ ] ${line.slice(at)}`;
  }
  if (item) return line;
  const indent = /^\s*/.exec(line)?.[0] ?? "";
  return `${indent}- [ ] ${line.slice(indent.length)}`;
}

/** A cell of a table row, with the pipes around the row dropped. */
export function tableCells(line: string): string[] {
  let t = line.trim();
  if (t.startsWith("|")) t = t.slice(1);
  if (t.endsWith("|") && !t.endsWith("\\|")) t = t.slice(0, -1);
  return t.split(/(?<!\\)\|/);
}

const DELIMITER_CELL = /^\s*:?-+:?\s*$/;

/** Whether `lines[start]` and `lines[start + 1]` open a table (a row, then a delimiter row of as many cells). */
export function tableStartAt(lines: readonly string[], start: number): boolean {
  const head = lines[start];
  const delimiter = lines[start + 1];
  if (head === undefined || delimiter === undefined) return false;
  if (!head.includes("|") || !delimiter.includes("|")) return false;
  const cells = tableCells(delimiter);
  return cells.length > 0 && cells.every((cell) => DELIMITER_CELL.test(cell)) && tableCells(head).length === cells.length;
}

/** Where the table holding line `line` starts and ends (inclusive), or null. */
export function tableAt(lines: readonly string[], line: number): { start: number; end: number } | null {
  if (line < 0 || line >= lines.length) return null;
  let start = line;
  // The row above may be the header or another body row: walk up to the header.
  while (start > 0 && lines[start - 1].includes("|") && lines[start - 1].trim() !== "") start--;
  // The header is the first of two lines where the second is the delimiter.
  for (let s = Math.max(0, start); s <= Math.min(line, lines.length - 2); s++) {
    if (!lines[s].includes("|")) continue;
    if (!tableStartAt(lines, s)) continue;
    let end = s + 1;
    while (end + 1 < lines.length && lines[end + 1].includes("|") && lines[end + 1].trim() !== "") end++;
    if (line >= s && line <= end) return { start: s, end };
    s = end;
  }
  return null;
}

/** A table column's alignment, from its delimiter cell. */
function alignment(cell: string): "left" | "right" | "center" | "none" {
  const t = cell.trim();
  const left = t.startsWith(":");
  const right = t.endsWith(":");
  return left && right ? "center" : right ? "right" : left ? "left" : "none";
}

/** The lines of the table `start`..`end`, every cell padded to its column's width. */
export function formatTable(lines: readonly string[], start: number, end: number): string[] {
  const rows: string[][] = [];
  for (let i = start; i <= end; i++) rows.push(tableCells(lines[i]));
  const columns = Math.max(...rows.map((row) => row.length));
  const widths: number[] = [];
  for (let c = 0; c < columns; c++) {
    let width = 3;
    for (let r = 0; r < rows.length; r++) {
      if (r === 1) continue;
      width = Math.max(width, (rows[r][c] ?? "").trim().length);
    }
    widths.push(width);
  }
  const aligns = Array.from({ length: columns }, (_, c) => alignment(rows[1]?.[c] ?? ""));
  return rows.map((row, r) => {
    const cells: string[] = [];
    for (let c = 0; c < columns; c++) {
      const text = (row[c] ?? "").trim();
      const width = widths[c];
      if (r === 1) {
        const a = aligns[c];
        const dashes = Math.max(1, width - (a === "center" ? 2 : a === "none" ? 0 : 1));
        cells.push(a === "center" ? `:${"-".repeat(dashes)}:` : a === "right" ? `${"-".repeat(dashes)}:` : a === "left" ? `:${"-".repeat(dashes)}` : "-".repeat(dashes));
        continue;
      }
      const pad = width - text.length;
      if (aligns[c] === "right") cells.push(`${" ".repeat(pad)}${text}`);
      else if (aligns[c] === "center") cells.push(`${" ".repeat(Math.floor(pad / 2))}${text}${" ".repeat(Math.ceil(pad / 2))}`);
      else cells.push(`${text}${" ".repeat(pad)}`);
    }
    return `| ${cells.join(" | ")} |`;
  });
}

/** Where Tab lands in a table row: the start of cell `index` on the formatted line, or -1. */
export function cellColumn(line: string, index: number): number {
  let at = 1;
  const cells = tableCells(line);
  for (let c = 0; c < index && c < cells.length; c++) at += cells[c].length + 1;
  return Math.min(line.length, at);
}

export interface TableTab {
  /** The table's lines, formatted, from its start. */
  lines: string[];
  start: number;
  /** The line the caret goes to, from 0. */
  line: number;
  /** The column the caret goes to. */
  column: number;
}

/**
 * Tab (or Shift+Tab) inside a table: the table is formatted, and the caret
 * moves to the next (or previous) cell; Tab past the last cell adds a row.
 * Null when `line` is not in a table.
 */
export function tableTab(lines: readonly string[], line: number, column: number, back: boolean): TableTab | null {
  const table = tableAt(lines, line);
  if (!table) return null;
  const current = tableCells(lines[line]);
  const cell = Math.min(current.length - 1, current.findIndex((_, i) => {
    const start = cellColumn(lines[line], i);
    const end = start + current[i].length;
    return column >= start && (column <= end || i === current.length - 1);
  }));
  let row = line - table.start;
  let next = (Number.isFinite(cell) ? cell : 0) + (back ? -1 : 1);
  const rows = table.end - table.start + 1;
  let addedRow = false;
  if (!back && next >= current.length) {
    // Past the last cell: the row below, or a new row of empty cells.
    next = 0;
    row++;
    if (row >= rows) {
      row = rows;
      addedRow = true;
    }
  } else if (back && next < 0) {
    next = current.length - 1;
    row = Math.max(1, row - 1);
  }
  const all = [...lines];
  if (addedRow) all.splice(table.end + 1, 0, `|${"|".repeat(current.length - 1)}|`);
  const formatted = formatTable(all, table.start, table.end + (addedRow ? 1 : 0));
  const target = table.start + row;
  const lineText = formatted[row] ?? formatted[formatted.length - 1];
  return {
    lines: formatted,
    start: table.start,
    line: target,
    column: cellColumn(lineText, next),
  };
}
