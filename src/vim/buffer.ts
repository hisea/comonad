// The text vim mode works on: lines, positions and the region changed since it
// was last read. The editor is told about that region only, as one edit, so a
// keystroke costs what it changes and not the length of the file.

/** A line and a UTF-16 column, both from 0. */
export interface Pos {
  line: number;
  column: number;
}

/** The lines replaced since the last `takeChange`, as one editor edit. */
export interface LineChange {
  /** Where the edit starts and ends in the text as it was. */
  start: Pos;
  end: Pos;
  text: string;
}

export function pos(line: number, column: number): Pos {
  return { line, column };
}

export function compare(a: Pos, b: Pos): number {
  return a.line !== b.line ? a.line - b.line : a.column - b.column;
}

export function samePos(a: Pos, b: Pos): boolean {
  return a.line === b.line && a.column === b.column;
}

export function minPos(a: Pos, b: Pos): Pos {
  return compare(a, b) <= 0 ? a : b;
}

export function maxPos(a: Pos, b: Pos): Pos {
  return compare(a, b) >= 0 ? a : b;
}

export class Buffer {
  lines: string[];
  /** Counts changes, so a copy held elsewhere (the Rust search) knows it is old. */
  version = 0;
  // The changed region: `from` lines are untouched at the start and `tail`
  // lines at the end; `before` is how many lines there were.
  private from = -1;
  private tail = 0;
  private before = 0;
  private beforeLast = 0;
  /** The file ends with a newline: the empty line after it is not one of the text's. */
  private finalNewline: boolean;
  /** Told about every splice, so marks follow their lines. */
  onSplice: ((line: number, removed: number, added: number) => void) | null = null;

  constructor(text: string) {
    this.lines = text.split("\n");
    this.finalNewline = text.endsWith("\n");
  }

  text(): string {
    return this.lines.join("\n");
  }

  /**
   * Takes `text` as the new content, as read from the editor. Whether it ends
   * with a newline is read again; only vim's own edits leave that as it was
   * (`o` below a last line without one adds a line, not a final newline).
   */
  reset(text: string): void {
    this.finalNewline = text.endsWith("\n");
    this.lines = text.split("\n");
    this.version++;
    this.from = -1;
  }

  get count(): number {
    return this.lines.length;
  }

  line(i: number): string {
    return this.lines[i] ?? "";
  }

  /** The last line that holds text: a final newline's empty line is not one, as in vim. */
  get lastLine(): number {
    const n = this.lines.length;
    return this.finalNewline && n > 1 && this.lines[n - 1] === "" ? n - 2 : n - 1;
  }

  /** Replaces `removed` lines at `at` with `added`. */
  splice(at: number, removed: number, added: readonly string[]): void {
    const oldLength = this.lines.length;
    if (this.from < 0) {
      this.from = at;
      this.tail = oldLength - at - removed;
      this.before = oldLength;
      this.beforeLast = this.lines[oldLength - 1].length;
    } else {
      this.from = Math.min(this.from, at);
      this.tail = Math.min(this.tail, oldLength - at - removed);
    }
    if (added.length > 5000) this.lines = this.lines.slice(0, at).concat(added, this.lines.slice(at + removed));
    else this.lines.splice(at, removed, ...added);
    if (this.lines.length === 0) this.lines.push("");
    this.version++;
    this.onSplice?.(at, removed, added.length);
  }

  setLine(i: number, text: string): void {
    this.splice(i, 1, [text]);
  }

  /** The text from `start` to `end` (not included). */
  slice(start: Pos, end: Pos): string {
    if (start.line === end.line) return this.line(start.line).slice(start.column, end.column);
    const out = [this.line(start.line).slice(start.column)];
    for (let i = start.line + 1; i < end.line; i++) out.push(this.lines[i]);
    out.push(this.line(end.line).slice(0, end.column));
    return out.join("\n");
  }

  /** Replaces `start`..`end` with `text`; returns the position after the inserted text. */
  replace(start: Pos, end: Pos, text: string): Pos {
    const head = this.line(start.line).slice(0, start.column);
    const tail = this.line(end.line).slice(end.column);
    const parts = text.split("\n");
    const last = parts.length - 1;
    const endColumn = (last === 0 ? head.length : 0) + parts[last].length;
    parts[0] = head + parts[0];
    parts[last] += tail;
    this.splice(start.line, end.line - start.line + 1, parts);
    return pos(start.line + last, endColumn);
  }

  insert(at: Pos, text: string): Pos {
    return this.replace(at, at, text);
  }

  delete(start: Pos, end: Pos): void {
    this.replace(start, end, "");
  }

  /** Removes lines `from`..`to`, both included. */
  deleteLines(from: number, to: number): void {
    this.splice(from, to - from + 1, []);
  }

  clamp(p: Pos): Pos {
    const line = Math.max(0, Math.min(p.line, this.lines.length - 1));
    return pos(line, Math.max(0, Math.min(p.column, this.lines[line].length)));
  }

  /** The end of the text. */
  end(): Pos {
    return pos(this.lines.length - 1, this.lines[this.lines.length - 1].length);
  }

  /** The changes since the last call, as one edit of the text as it was then. */
  takeChange(): LineChange | null {
    if (this.from < 0) return null;
    const from = this.from;
    const tail = this.tail;
    this.from = -1;
    const oldCount = this.before;
    const lines = this.lines.slice(from, this.lines.length - tail);
    if (tail > 0) {
      // Whole lines, each with its newline.
      return { start: pos(from, 0), end: pos(oldCount - tail, 0), text: lines.length ? lines.join("\n") + "\n" : "" };
    }
    const oldEnd = pos(oldCount - 1, this.beforeLast);
    // The line before the change is as it was: its length is still right.
    const above = from > 0 ? pos(from - 1, this.lines[from - 1].length) : null;
    if (from >= oldCount && above) return { start: oldEnd, end: oldEnd, text: "\n" + lines.join("\n") };
    // The last lines go, with the newline before them.
    if (lines.length === 0 && above) return { start: above, end: oldEnd, text: "" };
    return { start: pos(from, 0), end: oldEnd, text: lines.join("\n") };
  }
}
