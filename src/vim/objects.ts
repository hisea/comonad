// Vim's text objects: the range `iw`, `a"`, `i(`, `it`, `ip` and the like name
// around a position. The tree-sitter ones (function, class, argument) come
// from the parse in Rust; everything here reads the lines.

import { type Buffer, compare, type Pos, pos } from "./buffer";
import {
  bracketPair,
  charClass,
  findUnmatched,
  forward,
  nextColumn,
  sentenceStarts,
  paragraphStart,
} from "./motions";

/** A range of text: `end` is not included. A linewise one covers whole lines. */
export interface TextRange {
  start: Pos;
  end: Pos;
  linewise?: boolean;
}

/** The run of one class of characters in the line around `column`. */
function run(line: string, column: number, big: boolean): [number, number] {
  const cls = charClass(line[column] ?? "", big);
  let from = column;
  while (from > 0 && charClass(line[from - 1], big) === cls) from--;
  let to = column;
  while (to < line.length && charClass(line[to], big) === cls) to++;
  return [from, to];
}

export function wordObject(buffer: Buffer, at: Pos, around: boolean, big: boolean, count: number): TextRange | null {
  const line = buffer.line(at.line);
  if (line.length === 0) return { start: pos(at.line, 0), end: pos(at.line, 0) };
  const column = Math.min(at.column, line.length - 1);
  let [from, to] = run(line, column, big);
  const blank = charClass(line[column], big) === 0;
  if (!around) {
    for (let i = 1; i < count && to < line.length; i++) to = run(line, to, big)[1];
    return { start: pos(at.line, from), end: pos(at.line, to) };
  }
  let trailed = false;
  for (let i = 0; i < count; i++) {
    if (i > 0 && to < line.length) to = run(line, to, big)[1];
    // A word takes the blanks after it; blanks take the word after them.
    if (to < line.length && (charClass(line[to], big) === 0) !== blank) {
      to = run(line, to, big)[1];
      trailed = true;
    }
  }
  if (!trailed && !blank) {
    while (from > 0 && charClass(line[from - 1], big) === 0) from--;
  }
  return { start: pos(at.line, from), end: pos(at.line, to) };
}

/** The places of `quote` in `line` that are not escaped. */
function quotes(line: string, quote: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < line.length; i++) {
    if (line[i] === "\\") i++;
    else if (line[i] === quote) out.push(i);
  }
  return out;
}

/** `i"` and `a"`: the quoted text around the cursor in its line, else the next one. */
export function quoteObject(buffer: Buffer, at: Pos, quote: string, around: boolean): TextRange | null {
  const line = buffer.line(at.line);
  const marks = quotes(line, quote);
  let open = -1;
  let close = -1;
  for (let i = 0; i + 1 < marks.length; i += 2) {
    if (at.column <= marks[i + 1]) {
      open = marks[i];
      close = marks[i + 1];
      break;
    }
  }
  if (open < 0) return null;
  if (!around) return { start: pos(at.line, open + 1), end: pos(at.line, close) };
  let from = open;
  let to = close + 1;
  const trailing = line.slice(to).search(/[^ \t]/);
  if (/[ \t]/.test(line[to] ?? "")) to = trailing < 0 ? line.length : to + trailing;
  else while (from > 0 && /[ \t]/.test(line[from - 1])) from--;
  return { start: pos(at.line, from), end: pos(at.line, to) };
}

/** `i(`, `a{` and the rest: the `count`th pair around the cursor, else the next one in the line. */
export function bracketObject(buffer: Buffer, at: Pos, char: string, around: boolean, count: number): TextRange | null {
  const pair = bracketPair(char);
  if (!pair) return null;
  const [open, close] = pair;
  const line = buffer.line(at.line);
  let start: Pos | null;
  if (line[at.column] === open && count === 1) start = at;
  else {
    // From a closing bracket the search starts inside its pair.
    start = findUnmatched(buffer, pos(at.line, Math.min(at.column, line.length)), open, close, -1, line[at.column] === open ? count - 1 : count);
  }
  if (!start) {
    const next = line.indexOf(open, at.column);
    if (next < 0) return null;
    start = pos(at.line, next);
  }
  const end = findUnmatched(buffer, start, open, close, 1);
  if (!end) return null;
  if (around) return { start, end: pos(end.line, end.column + 1) };
  const inner = pos(start.line, start.column + 1);
  // A block whose brackets end and start their lines has whole lines inside.
  if (
    end.line > start.line + 1 &&
    buffer.line(start.line).slice(inner.column).trim() === "" &&
    buffer.line(end.line).slice(0, end.column).trim() === ""
  ) {
    return { start: pos(start.line + 1, 0), end: pos(end.line - 1, buffer.line(end.line - 1).length), linewise: true };
  }
  return { start: inner, end };
}

/** `it` and `at`: the HTML or XML element around the cursor. */
export function tagObject(buffer: Buffer, at: Pos, around: boolean, count: number): TextRange | null {
  const open: { name: string; start: number; inner: number }[] = [];
  let offset = 0;
  const starts: number[] = [];
  for (const line of buffer.lines) {
    starts.push(offset);
    offset += line.length + 1;
  }
  const text = buffer.text();
  const cursor = starts[at.line] + at.column;
  const tag = /<(\/?)([A-Za-z][\w:.-]*)((?:"[^"]*"|'[^']*'|[^'"<>])*?)(\/?)>/g;
  let need = count;
  for (let m = tag.exec(text); m; m = tag.exec(text)) {
    const [whole, closing, name, , single] = m;
    if (single) continue;
    if (!closing) {
      open.push({ name, start: m.index, inner: m.index + whole.length });
      continue;
    }
    let k = open.length - 1;
    while (k >= 0 && open[k].name !== name) k--;
    if (k < 0) continue;
    const from = open[k];
    open.length = k;
    const end = m.index + whole.length;
    if (from.start <= cursor && cursor < end && --need === 0) {
      const place = (o: number): Pos => {
        let lo = 0;
        let hi = starts.length - 1;
        while (lo < hi) {
          const mid = (lo + hi + 1) >> 1;
          if (starts[mid] <= o) lo = mid;
          else hi = mid - 1;
        }
        return pos(lo, o - starts[lo]);
      };
      return around ? { start: place(from.start), end: place(end) } : { start: place(from.inner), end: place(m.index) };
    }
  }
  return null;
}

const blank = (line: string) => line.trim() === "";

/** `ip` and `ap`: the run of lines around the cursor that are alike blank or not. */
export function paragraphObject(buffer: Buffer, at: Pos, around: boolean, count: number): TextRange {
  const last = buffer.lastLine;
  const kind = blank(buffer.line(at.line));
  let from = at.line;
  while (from > 0 && blank(buffer.line(from - 1)) === kind) from--;
  let to = at.line;
  const extend = () => {
    const now = blank(buffer.line(to));
    while (to < last && blank(buffer.line(to + 1)) === now) to++;
  };
  extend();
  if (around) {
    for (let i = 0; i < count; i++) {
      if (i > 0 && to < last) {
        to++;
        extend();
      }
      if (to < last) {
        to++;
        extend();
      } else if (!kind) {
        while (from > 0 && blank(buffer.line(from - 1))) from--;
      }
    }
  } else {
    for (let i = 1; i < count && to < last; i++) {
      to++;
      extend();
    }
  }
  return { start: pos(from, 0), end: pos(to, buffer.line(to).length), linewise: true };
}

/** `is` and `as`: the sentence around the cursor, with the blanks after it for `as`. */
export function sentenceObject(buffer: Buffer, at: Pos, around: boolean, count: number): TextRange {
  const first = paragraphStart(buffer, at.line);
  let to = at.line;
  while (to < buffer.lastLine && buffer.line(to + 1) !== "") to++;
  const starts = sentenceStarts(buffer, first, to);
  let i = starts.length - 1;
  while (i > 0 && compare(starts[i], at) > 0) i--;
  const start = starts[i] ?? pos(first, 0);
  const next = starts[i + count] ?? pos(to, buffer.line(to).length);
  let end = next;
  if (!around) {
    // Back over the blanks before the next sentence.
    let line = end.line;
    let column = end.column;
    for (;;) {
      while (column > 0 && /[ \t]/.test(buffer.line(line)[column - 1])) column--;
      if (column > 0 || line === start.line) break;
      line--;
      column = buffer.line(line).length;
    }
    end = pos(line, column);
  }
  return { start, end };
}

/** Whether `p` is inside `range`. */
export function inside(range: TextRange, p: Pos): boolean {
  return compare(range.start, p) <= 0 && compare(p, range.end) < 0;
}

export { forward, nextColumn };
