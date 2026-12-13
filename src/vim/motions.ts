// Vim's motions over the lines: where each one goes from a position. They are
// pure, and look only at the lines they pass, so a long file costs no more
// than a short one.

import { type Buffer, compare, type Pos, pos } from "./buffer";

/** How an operator takes a motion: up to its end, through it, or whole lines. */
export type MotionType = "exclusive" | "inclusive" | "line";

/** The class of a character: blank, punctuation or part of a word. */
export function charClass(char: string, big: boolean): number {
  if (char === "" || char === " " || char === "\t" || char === "\n" || char === " ") return 0;
  if (big) return 2;
  return /[\p{L}\p{N}\p{M}_]/u.test(char) ? 2 : 1;
}

/** The column after the character at `column`: a surrogate pair is one character. */
export function nextColumn(line: string, column: number): number {
  const code = line.codePointAt(column);
  return column + (code !== undefined && code > 0xffff ? 2 : 1);
}

export function prevColumn(line: string, column: number): number {
  const code = column >= 2 ? line.codePointAt(column - 2) : undefined;
  return column - (code !== undefined && code > 0xffff ? 2 : 1);
}

/** The column of a line's last character (0 on an empty line). */
export function lastColumn(line: string): number {
  return line.length === 0 ? 0 : prevColumn(line, line.length);
}

export function firstNonBlank(line: string): number {
  const at = line.search(/[^ \t]/);
  return at < 0 ? lastColumn(line) : at;
}

/** The screen column of `column`, tabs taken to the next stop. */
export function virtualColumn(line: string, column: number, tabSize: number): number {
  let v = 0;
  for (let i = 0; i < column && i < line.length; i = nextColumn(line, i)) v += line[i] === "\t" ? tabSize - (v % tabSize) : 1;
  return v;
}

/** The column of the character that covers screen column `target`; the end of the line when it is shorter. */
export function columnAt(line: string, target: number, tabSize: number): number {
  let v = 0;
  for (let i = 0; i < line.length; i = nextColumn(line, i)) {
    const width = line[i] === "\t" ? tabSize - (v % tabSize) : 1;
    if (v + width > target) return i;
    v += width;
  }
  return line.length;
}

// Positions as a stream of characters: a line's end (column === length) is a
// newline, which is blank.

function charAt(buffer: Buffer, p: Pos): string {
  const line = buffer.line(p.line);
  return p.column >= line.length ? "\n" : line[p.column];
}

/** The next position, or `null` at the end of the text. */
export function forward(buffer: Buffer, p: Pos): Pos | null {
  const line = buffer.line(p.line);
  if (p.column < line.length) return pos(p.line, nextColumn(line, p.column));
  return p.line < buffer.lastLine ? pos(p.line + 1, 0) : null;
}

export function backward(buffer: Buffer, p: Pos): Pos | null {
  if (p.column > 0) return pos(p.line, prevColumn(buffer.line(p.line), p.column));
  return p.line > 0 ? pos(p.line - 1, buffer.line(p.line - 1).length) : null;
}

function emptyLine(buffer: Buffer, p: Pos): boolean {
  return p.column === 0 && buffer.line(p.line).length === 0;
}

/** `w` and `W`: the start of the next word; an empty line is one. */
export function wordForward(buffer: Buffer, from: Pos, big: boolean): Pos {
  let p = from;
  const start = charClass(charAt(buffer, p), big);
  if (start !== 0) {
    while (charClass(charAt(buffer, p), big) === start) p = forward(buffer, p) ?? p;
  } else if (emptyLine(buffer, p)) {
    const next = forward(buffer, p);
    if (!next) return p;
    p = next;
  }
  while (charClass(charAt(buffer, p), big) === 0) {
    if (emptyLine(buffer, p) && p.line !== from.line) return p;
    const next = forward(buffer, p);
    if (!next) return p;
    p = next;
  }
  return p;
}

/** `e` and `E`: the end of the word, moving on at least one character. */
export function wordEnd(buffer: Buffer, from: Pos, big: boolean, stay = false): Pos {
  let p = stay ? from : (forward(buffer, from) ?? from);
  while (charClass(charAt(buffer, p), big) === 0) {
    const next = forward(buffer, p);
    if (!next) return p;
    p = next;
  }
  const cls = charClass(charAt(buffer, p), big);
  for (;;) {
    const next = forward(buffer, p);
    if (!next || charClass(charAt(buffer, next), big) !== cls) return p;
    p = next;
  }
}

/** `b` and `B`: the start of the word, moving back at least one character. */
export function wordBackward(buffer: Buffer, from: Pos, big: boolean): Pos {
  let p = backward(buffer, from);
  if (!p) return from;
  while (charClass(charAt(buffer, p), big) === 0) {
    if (emptyLine(buffer, p)) return p;
    const previous = backward(buffer, p);
    if (!previous) return p;
    p = previous;
  }
  const cls = charClass(charAt(buffer, p), big);
  for (;;) {
    const previous: Pos | null = p.column > 0 ? backward(buffer, p) : null;
    if (!previous || charClass(charAt(buffer, previous), big) !== cls) return p;
    p = previous;
  }
}

/** `ge` and `gE`: the end of the word before. */
export function wordEndBackward(buffer: Buffer, from: Pos, big: boolean): Pos {
  let p: Pos = from;
  const start = charClass(charAt(buffer, p), big);
  if (start !== 0) {
    while (charClass(charAt(buffer, p), big) === start) {
      const previous = backward(buffer, p);
      if (!previous) return pos(0, 0);
      p = previous;
    }
  } else {
    const previous = backward(buffer, p);
    if (!previous) return p;
    p = previous;
  }
  while (charClass(charAt(buffer, p), big) === 0) {
    if (emptyLine(buffer, p)) return p;
    const previous = backward(buffer, p);
    if (!previous) return p;
    p = previous;
  }
  return p;
}

/** `f`, `F`, `t`, `T`: the `count`th `char` in the line, or `null`. */
export function findChar(line: string, column: number, char: string, kind: string, count: number, again: boolean): number | null {
  const ahead = kind === "f" || kind === "t";
  const till = kind === "t" || kind === "T";
  let at = column;
  // Repeating `t` next to its character goes on to the one after.
  if (again && till) at += ahead ? 1 : -1;
  for (let i = 0; i < count; i++) {
    at = ahead ? line.indexOf(char, at + 1) : at > 0 ? line.lastIndexOf(char, at - 1) : -1;
    if (at < 0) return null;
  }
  return till ? (ahead ? prevColumn(line, at) : at + char.length) : at;
}

/** `}`: the next empty line, after any the cursor is in. */
export function paragraphForward(buffer: Buffer, from: Pos, count: number): Pos {
  let line = from.line;
  const last = buffer.lastLine;
  for (let i = 0; i < count; i++) {
    while (line < last && buffer.line(line) === "") line++;
    while (line < last && buffer.line(line) !== "") line++;
  }
  return buffer.line(line) === "" ? pos(line, 0) : pos(line, lastColumn(buffer.line(line)));
}

export function paragraphBackward(buffer: Buffer, from: Pos, count: number): Pos {
  let line = from.line;
  for (let i = 0; i < count; i++) {
    while (line > 0 && buffer.line(line) === "") line--;
    while (line > 0 && buffer.line(line) !== "") line--;
  }
  return pos(line, 0);
}

/**
 * Where sentences start between `from` and `to` (both line numbers): after
 * `.`, `!` or `?` and any closing brackets and quotes followed by a blank, and
 * at paragraphs' edges.
 */
export function sentenceStarts(buffer: Buffer, from: number, to: number): Pos[] {
  const out: Pos[] = [];
  let pending = true;
  for (let i = from; i <= to; i++) {
    const line = buffer.line(i);
    if (line.length === 0) {
      out.push(pos(i, 0));
      pending = true;
      continue;
    }
    let at = 0;
    const ends = /[.!?][)\]"']*(?=\s|$)/g;
    for (;;) {
      if (pending) {
        const start = line.slice(at).search(/\S/);
        if (start >= 0) {
          out.push(pos(i, at + start));
          pending = false;
        }
      }
      ends.lastIndex = at;
      const end = ends.exec(line);
      if (!end) break;
      at = end.index + end[0].length;
      pending = true;
    }
  }
  return out;
}

export function sentenceForward(buffer: Buffer, from: Pos, count: number): Pos {
  let p = from;
  for (let i = 0; i < count; i++) {
    let next: Pos | undefined;
    for (let to = Math.min(buffer.lastLine, p.line + 50); !next; to = Math.min(buffer.lastLine, to + 200)) {
      next = sentenceStarts(buffer, paragraphStart(buffer, p.line), to).find((s) => compare(s, p) > 0);
      if (to >= buffer.lastLine) break;
    }
    if (!next) return pos(buffer.lastLine, lastColumn(buffer.line(buffer.lastLine)));
    p = next;
  }
  return p;
}

/** The first line of the run of non-empty lines holding `line`, or the line itself when empty. */
export function paragraphStart(buffer: Buffer, line: number): number {
  let at = line;
  while (at > 0 && buffer.line(at - 1) !== "") at--;
  return at;
}

export function sentenceBackward(buffer: Buffer, from: Pos, count: number): Pos {
  let p = from;
  for (let i = 0; i < count; i++) {
    let start = paragraphStart(buffer, p.line);
    let found: Pos | undefined;
    for (;;) {
      found = sentenceStarts(buffer, start, p.line).filter((s) => compare(s, p) < 0).pop();
      if (found || start === 0) break;
      start = paragraphStart(buffer, start - 1);
    }
    if (!found) return pos(0, 0);
    p = found;
  }
  return p;
}

const PAIRS: Record<string, [string, string]> = {
  "(": ["(", ")"],
  ")": ["(", ")"],
  "[": ["[", "]"],
  "]": ["[", "]"],
  "{": ["{", "}"],
  "}": ["{", "}"],
  "<": ["<", ">"],
  ">": ["<", ">"],
};

/**
 * The bracket that closes (`direction` 1) or opens (-1) the pair `open`/`close`
 * from `from`, not counting `from` itself: the first one that is unmatched.
 */
export function findUnmatched(
  buffer: Buffer,
  from: Pos,
  open: string,
  close: string,
  direction: 1 | -1,
  count = 1,
): Pos | null {
  const target = direction === 1 ? close : open;
  const other = direction === 1 ? open : close;
  let depth = 0;
  let need = count;
  for (let l = from.line; l >= 0 && l <= buffer.count - 1; l += direction) {
    const line = buffer.lines[l];
    let at = l === from.line ? from.column + direction : direction === 1 ? 0 : line.length - 1;
    for (;;) {
      if (at < 0 || at >= line.length) break;
      // The next of either bracket, found by `indexOf`: quicker than by character.
      const a = direction === 1 ? line.indexOf(target, at) : line.lastIndexOf(target, at);
      const b = direction === 1 ? line.indexOf(other, at) : line.lastIndexOf(other, at);
      if (a < 0 && b < 0) break;
      const found = a < 0 ? b : b < 0 ? a : direction === 1 ? Math.min(a, b) : Math.max(a, b);
      if (line[found] === other) depth++;
      else if (depth > 0) depth--;
      else if (--need === 0) return pos(l, found);
      at = found + direction;
    }
  }
  return null;
}

/** `%`: the match of the bracket at or after the cursor in its line. */
export function matchBracket(buffer: Buffer, from: Pos): Pos | null {
  const line = buffer.line(from.line);
  const rest = line.slice(from.column).search(/[()[\]{}]/);
  if (rest < 0) return null;
  const at = pos(from.line, from.column + rest);
  const char = line[at.column];
  const [open, close] = PAIRS[char];
  return findUnmatched(buffer, at, open, close, char === open ? 1 : -1);
}

export function bracketPair(char: string): [string, string] | null {
  return PAIRS[char] ?? null;
}
