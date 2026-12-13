// What the operators do to the text they are given: delete, change, yank,
// indent, change case, reflow, comment and surround, and putting a register
// back, joining lines and adding to numbers.

import { Vim as Native } from "comonad-native";
import { compare, type Pos, pos, samePos } from "./buffer";
import type { Vim } from "./engine";
import { columnAt, firstNonBlank, lastColumn, type MotionType, nextColumn, virtualColumn } from "./motions";
import { bracketObject, quoteObject, tagObject, type TextRange } from "./objects";
import type { Register } from "./registers";

/** `d`, `c`, `y`, `>`, `<`, `=`, `gu`, `gU`, `g~`, `gq` and `gc`. */
export type Operator = "d" | "c" | "y" | ">" | "<" | "=" | "gu" | "gU" | "g~" | "gq" | "gc";

export const EDITING: ReadonlySet<Operator> = new Set<Operator>(["d", "c", ">", "<", "=", "gu", "gU", "g~", "gq", "gc"]);

/** The text a motion from `from` to `to` covers. */
export function motionRange(vim: Vim, from: Pos, to: Pos, type: MotionType): TextRange {
  const buffer = vim.buffer;
  let [start, end] = compare(from, to) <= 0 ? [from, to] : [to, from];
  if (type === "line") return lineRange(vim, start.line, end.line);
  if (type === "inclusive") {
    const line = buffer.line(end.line);
    return { start, end: pos(end.line, Math.min(line.length, nextColumn(line, end.column))) };
  }
  // An exclusive motion ending at a line's start stops before that line.
  if (end.column === 0 && end.line > start.line) {
    if (start.column <= firstNonBlank(buffer.line(start.line))) return lineRange(vim, start.line, end.line - 1);
    end = pos(end.line - 1, buffer.line(end.line - 1).length);
  }
  return { start, end };
}

export function lineRange(vim: Vim, from: number, to: number): TextRange {
  const last = Math.max(0, Math.min(to, vim.buffer.lastLine));
  const first = Math.max(0, Math.min(from, last));
  return { start: pos(first, 0), end: pos(last, vim.buffer.line(last).length), linewise: true };
}

/** A range's text, as a register holds it. */
export function textOf(vim: Vim, range: TextRange): Register {
  if (!range.linewise) return { text: vim.buffer.slice(range.start, range.end), type: "char" };
  return { text: vim.buffer.lines.slice(range.start.line, range.end.line + 1).join("\n") + "\n", type: "line" };
}

function joined(registers: Register[]): Register {
  if (registers.length === 1) return registers[0];
  const type = registers.some((r) => r.type === "line") ? "line" : "char";
  return { type, text: registers.map((r) => r.text.replace(/\n$/, "")).join("\n") + (type === "line" ? "\n" : "") };
}

function recase(text: string, how: "gu" | "gU" | "g~"): string {
  if (how === "gu") return text.toLowerCase();
  if (how === "gU") return text.toUpperCase();
  let out = "";
  for (const char of text) {
    const lower = char.toLowerCase();
    out += char === lower ? char.toUpperCase() : lower;
  }
  return out;
}

export function indentLines(vim: Vim, from: number, to: number, levels: number): void {
  const buffer = vim.buffer;
  const unit = vim.host.indentUnit();
  const tab = vim.host.tabSize();
  const next = buffer.lines.slice(from, to + 1).map((line) => {
    if (levels > 0) return line === "" ? line : unit.repeat(levels) + line;
    const blanks = /^[ \t]*/.exec(line)![0];
    const width = virtualColumn(blanks, blanks.length, tab) + levels * virtualColumn(unit, unit.length, tab);
    const keep = Math.max(0, width);
    const indent = unit === "\t" ? "\t".repeat(Math.floor(keep / tab)) + " ".repeat(keep % tab) : " ".repeat(keep);
    return indent + line.slice(blanks.length);
  });
  buffer.splice(from, next.length, next);
}

/** Lines `from`..`to` without their comment marks when all have them, else with them. */
export function toggleComment(vim: Vim, from: number, to: number): void {
  const buffer = vim.buffer;
  const tokens = vim.host.comments();
  const lines = buffer.lines.slice(from, to + 1);
  const code = lines.filter((line) => line.trim() !== "");
  if (code.length === 0) return;
  if (tokens.line) {
    const token = tokens.line;
    const commented = code.every((line) => line.trimStart().startsWith(token));
    const indent = Math.min(...code.map((line) => /^[ \t]*/.exec(line)![0].length));
    buffer.splice(
      from,
      lines.length,
      lines.map((line) => {
        if (line.trim() === "") return line;
        if (!commented) return `${line.slice(0, indent)}${token} ${line.slice(indent)}`;
        const at = line.indexOf(token);
        const rest = line.slice(at + token.length);
        return line.slice(0, at) + (rest.startsWith(" ") ? rest.slice(1) : rest);
      }),
    );
    return;
  }
  if (!tokens.block) return vim.fail("No comment style for this file");
  const [open, close] = tokens.block;
  const trimmed = lines.map((line) => line.trim());
  if (trimmed[0].startsWith(open) && trimmed[trimmed.length - 1].endsWith(close)) {
    const next = [...lines];
    next[0] = next[0].replace(new RegExp(escape(open) + " ?"), "");
    const last = next.length - 1;
    const at = next[last].lastIndexOf(close);
    next[last] = next[last].slice(0, at).replace(/ $/, "") + next[last].slice(at + close.length);
    buffer.splice(from, lines.length, next);
    return;
  }
  const next = [...lines];
  const indent = /^[ \t]*/.exec(next[0])![0];
  next[0] = `${indent}${open} ${next[0].slice(indent.length)}`;
  next[next.length - 1] += ` ${close}`;
  buffer.splice(from, lines.length, next);
}

const escape = (text: string) => text.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");

/** `gq`: the lines' paragraphs refilled to 79 columns, keeping indent and comment mark. */
export function reflow(vim: Vim, from: number, to: number): number {
  const lines = vim.buffer.lines.slice(from, to + 1);
  const token = vim.host.comments().line;
  const prefixOf = (line: string) => {
    const indent = /^[ \t]*/.exec(line)![0];
    const rest = line.slice(indent.length);
    const mark = token && rest.startsWith(token) ? /^(\S+)[ \t]*/.exec(rest)![0] : rest.startsWith("> ") ? "> " : "";
    return indent + mark;
  };
  const out: string[] = [];
  let words: string[] = [];
  let prefix = "";
  const end = () => {
    let line = "";
    for (const word of words) {
      if (line && prefix.length + line.length + 1 + word.length > 79) {
        out.push(prefix + line);
        line = word;
      } else line = line ? `${line} ${word}` : word;
    }
    if (words.length) out.push(prefix + line);
    words = [];
  };
  for (const line of lines) {
    const mark = prefixOf(line);
    const text = line.slice(mark.length).trim();
    if (!text) {
      end();
      out.push(line.trimEnd());
      continue;
    }
    if (words.length && mark.trimEnd() !== prefix.trimEnd()) end();
    if (!words.length) prefix = mark;
    words.push(...text.split(/\s+/));
  }
  end();
  vim.buffer.splice(from, lines.length, out);
  return from + out.length - 1;
}

async function reindent(vim: Vim, from: number, to: number): Promise<void> {
  const session = await vim.native();
  const text = await Native.reindent(session, from, to, vim.host.indentUnit());
  vim.buffer.splice(from, to - from + 1, text.split("\n"));
}

/**
 * Applies `op` to the ranges, one per cursor, from the last to the first so the
 * earlier ones stay where they are. `levels` is how often `>` and `<` indent.
 */
export async function operate(
  vim: Vim,
  op: Operator,
  ranges: readonly TextRange[],
  register: string,
  levels = 1,
): Promise<void> {
  if (ranges.length === 0) return;
  const buffer = vim.buffer;
  const order = [...ranges].sort((a, b) => compare(a.start, b.start));
  if (op === "y") {
    await vim.registers.yank(register, joined(order.map((r) => textOf(vim, r))));
    if (order.length) {
      const heads = order.map((r) => (r.linewise ? pos(r.start.line, Math.min(vim.head.column, lastColumn(buffer.line(r.start.line)))) : r.start));
      const count = order.reduce((n, r) => n + r.end.line - r.start.line + (r.linewise ? 1 : 0), 0);
      if (order[0].linewise && count > 2) vim.say(`${count} lines yanked`);
      vim.setCursors(heads);
    }
    return;
  }
  if (!(await vim.writable())) return;
  if (op === "d" || op === "c") await vim.registers.remove(register, joined(order.map((r) => textOf(vim, r))));
  if (op === "c") vim.group();
  // Where each cursor lands, kept as lines from the end and columns from the
  // line's end, which the edits before them do not change.
  const landed: { line: number; column: number; fromEnd: boolean }[] = [];
  for (let i = order.length - 1; i >= 0; i--) {
    const range = order[i];
    const { start, end } = range;
    let at = start;
    if (op === "d") {
      if (range.linewise) {
        buffer.deleteLines(start.line, end.line);
        const line = Math.max(0, Math.min(start.line, buffer.lastLine));
        at = pos(line, firstNonBlank(buffer.line(line)));
      } else buffer.delete(start, end);
    } else if (op === "c") {
      if (range.linewise) {
        const indent = /^[ \t]*/.exec(buffer.line(start.line))![0];
        buffer.splice(start.line, end.line - start.line + 1, [indent]);
        at = pos(start.line, indent.length);
      } else buffer.delete(start, end);
    } else if (op === "gu" || op === "gU" || op === "g~") {
      buffer.replace(start, end, recase(buffer.slice(start, end), op));
    } else {
      const from = start.line;
      let to = end.line;
      if (op === ">" || op === "<") indentLines(vim, from, to, op === ">" ? levels : -levels);
      else if (op === "=") await reindent(vim, from, to);
      else if (op === "gq") to = reflow(vim, from, to);
      else if (op === "gc") toggleComment(vim, from, to);
      const line = op === "gq" ? Math.min(to, buffer.lastLine) : from;
      at = pos(line, firstNonBlank(buffer.line(line)));
    }
    landed.push({ line: buffer.count - at.line, column: buffer.line(at.line).length - at.column, fromEnd: at.column > 0 });
    if (!landed[landed.length - 1].fromEnd) landed[landed.length - 1].column = 0;
  }
  const heads = landed.reverse().map(({ line, column, fromEnd }) => {
    const l = Math.max(0, buffer.count - line);
    return pos(l, fromEnd ? Math.max(0, buffer.line(l).length - column) : 0);
  });
  if (op === "c") {
    const out = heads.map((head) => ({ head, anchor: head, goal: null }));
    vim.mode = "insert";
    vim.cursors = out;
    return;
  }
  vim.setCursors(heads);
  const changed = order.reduce((n, r) => n + r.end.line - r.start.line + 1, 0);
  if (changed > 2 && (op === ">" || op === "<")) vim.say(`${changed} lines ${op}ed`);
}

/** The rows of a visual block, as ranges. */
export function blockRanges(vim: Vim): TextRange[] {
  const { from, to, top, bottom } = vim.blockColumns();
  const tab = vim.host.tabSize();
  const out: TextRange[] = [];
  for (let line = top; line <= bottom; line++) {
    const text = vim.buffer.line(line);
    if (virtualColumn(text, text.length, tab) <= from) continue;
    const start = columnAt(text, from, tab);
    const last = to === Infinity ? text.length : columnAt(text, to, tab);
    out.push({ start: pos(line, start), end: pos(line, last < text.length ? nextColumn(text, last) : text.length) });
  }
  return out;
}

// ---- Putting.

function padded(line: string, column: number, tab: number): { line: string; at: number } {
  const width = virtualColumn(line, line.length, tab);
  if (width < column) return { line: line + " ".repeat(column - width), at: line.length + column - width };
  return { line, at: columnAt(line, column, tab) };
}

/** `p` and `P`: a register after (or before) each cursor, `count` times. */
export function put(vim: Vim, register: Register, before: boolean, count: number): void {
  const buffer = vim.buffer;
  const tab = vim.host.tabSize();
  if (register.type === "block") {
    const rows = register.text.split("\n");
    const head = vim.head;
    const line = buffer.line(head.line);
    const column = virtualColumn(line, head.column, tab) + (before || line.length === 0 ? 0 : 1);
    const width = Math.max(...rows.map((r) => r.length));
    rows.forEach((row, i) => {
      const target = head.line + i;
      if (target >= buffer.count) buffer.splice(buffer.count, 0, [""]);
      const at = padded(buffer.line(target), column, tab);
      const piece = count > 1 || at.at < at.line.length ? row.padEnd(width).repeat(count) : row.repeat(count);
      buffer.setLine(target, at.line.slice(0, at.at) + piece + at.line.slice(at.at));
    });
    const first = buffer.line(head.line);
    vim.setCursor(pos(head.line, columnAt(first, column, tab)));
    return;
  }
  // One line of the register for each of as many cursors.
  const parts = vim.cursors.length > 1 ? register.text.replace(/\n$/, "").split("\n") : [];
  const each = parts.length === vim.cursors.length ? parts : null;
  const order = [...vim.cursors].sort((a, b) => compare(a.head, b.head));
  let index = order.length;
  vim.atCursors((head) => {
    index--;
    const text = each ? each[index] + (register.type === "line" ? "\n" : "") : register.text;
    if (register.type === "line") {
      const lines = text.replace(/\n$/, "").split("\n");
      const all: string[] = [];
      for (let i = 0; i < count; i++) all.push(...lines);
      let at = before ? head.line : head.line + 1;
      // After the last line, before the final newline's empty one.
      at = Math.min(at, buffer.count);
      buffer.splice(at, 0, all);
      return pos(at, firstNonBlank(all[0]));
    }
    const line = buffer.line(head.line);
    const at = pos(head.line, before || line.length === 0 ? head.column : nextColumn(line, head.column));
    const end = buffer.insert(at, text.repeat(count));
    return end.line === at.line ? pos(end.line, Math.max(0, end.column - 1)) : at;
  });
}

/** `J` and `gJ`: `count` lines (at least two) as one, from line `at`. */
export function join(vim: Vim, at: number, count: number, spaces: boolean): void {
  const buffer = vim.buffer;
  if (at >= buffer.lastLine) return;
  let line = buffer.line(at);
  let column = 0;
  const to = Math.min(buffer.lastLine, at + Math.max(2, count) - 1);
  for (let i = at + 1; i <= to; i++) {
    let next = buffer.line(i);
    column = line.length;
    if (spaces) {
      next = next.replace(/^[ \t]+/, "");
      if (line && next && !/[ \t]$/.test(line) && !next.startsWith(")")) line += " ";
      else if (column > 0 && !next) column--;
    }
    line += next;
  }
  buffer.splice(at, to - at + 1, [line]);
  vim.setCursor(pos(at, column));
}

/** `ctrl+a` and `ctrl+x`: adds to the number under or after the cursor. */
export function addToNumber(vim: Vim, at: Pos, delta: number): Pos | null {
  const line = vim.buffer.line(at.line);
  const numbers = /0[xX][0-9a-fA-F]+|-?\d+/g;
  for (let m = numbers.exec(line); m; m = numbers.exec(line)) {
    if (m.index + m[0].length <= at.column) continue;
    const old = m[0];
    let next: string;
    if (/^0[xX]/.test(old)) {
      const digits = old.slice(2);
      next = old.slice(0, 2) + Math.max(0, parseInt(digits, 16) + delta).toString(16).padStart(digits.length, "0");
      if (/[A-F]/.test(digits)) next = next.slice(0, 2) + next.slice(2).toUpperCase();
    } else {
      const digits = old.replace("-", "");
      const value = BigInt(old) + BigInt(delta);
      const sign = value < 0n ? "-" : "";
      let body = (value < 0n ? -value : value).toString();
      if (digits.length > 1 && digits.startsWith("0")) body = body.padStart(digits.length, "0");
      next = sign + body;
    }
    vim.buffer.setLine(at.line, line.slice(0, m.index) + next + line.slice(m.index + old.length));
    return pos(at.line, m.index + next.length - 1);
  }
  return null;
}

// ---- Surround.

/** What surrounds text for the character typed: `(` adds blanks inside, `)` does not. */
export function surrounding(char: string): [string, string] | null {
  switch (char) {
    case "(":
      return ["( ", " )"];
    case ")":
    case "b":
      return ["(", ")"];
    case "[":
      return ["[ ", " ]"];
    case "]":
    case "r":
      return ["[", "]"];
    case "{":
      return ["{ ", " }"];
    case "}":
    case "B":
      return ["{", "}"];
    case ">":
    case "a":
      return ["<", ">"];
    default:
      return char.length === 1 && !/[A-Za-z0-9\s]/.test(char) ? [char, char] : null;
  }
}

/** A tag typed after `<` or `t` in a surround, up to `>`. */
export async function readTag(vim: Vim): Promise<[string, string] | null> {
  let text = "";
  for (;;) {
    vim.commandLine = "<" + text;
    const key = await vim.next();
    if (key === "<Esc>") break;
    if (key === ">" || key === "<CR>") {
      vim.commandLine = null;
      const name = /^[^\s>]+/.exec(text)?.[0];
      return name ? [`<${text}>`, `</${name}>`] : null;
    }
    if (key === "<BS>") text = text.slice(0, -1);
    else if (key.length === 1) text += key;
  }
  vim.commandLine = null;
  return null;
}

export async function readSurrounding(vim: Vim, key: string): Promise<[string, string] | null> {
  return key === "t" || key === "<" ? readTag(vim) : surrounding(key);
}

/** `ys` and visual `S`: puts `pair` around a range; whole lines get lines of their own. */
export function surround(vim: Vim, range: TextRange, pair: [string, string]): void {
  const buffer = vim.buffer;
  const [open, close] = pair;
  if (range.linewise) {
    const indent = /^[ \t]*/.exec(buffer.line(range.start.line))![0];
    const unit = vim.host.indentUnit();
    const body = buffer.lines.slice(range.start.line, range.end.line + 1).map((l) => (l ? unit + l : l));
    buffer.splice(range.start.line, body.length, [indent + open.trim(), ...body, indent + close.trim()]);
    vim.setCursor(pos(range.start.line, indent.length));
    return;
  }
  buffer.insert(range.end, close);
  buffer.insert(range.start, open);
  vim.setCursor(range.start);
}

/** The pair `char` names around the cursor: its opening and closing text. */
function enclosing(vim: Vim, at: Pos, char: string): { open: [Pos, Pos]; close: [Pos, Pos] } | null {
  const buffer = vim.buffer;
  if (char === "t") {
    const outer = tagObject(buffer, at, true, 1);
    const inner = tagObject(buffer, at, false, 1);
    return outer && inner ? { open: [outer.start, inner.start], close: [inner.end, outer.end] } : null;
  }
  if (`"'\``.includes(char)) {
    const range = quoteObject(buffer, at, char, false);
    if (!range) return null;
    const before = pos(range.start.line, range.start.column - 1);
    const after = pos(range.end.line, range.end.column + 1);
    return { open: [before, range.start], close: [range.end, after] };
  }
  const bracket = { b: "(", r: "[", B: "{", a: "<" }[char] ?? char;
  const range = bracketObject(buffer, at, bracket, true, 1);
  if (!range) return null;
  const inside = pos(range.start.line, range.start.column + 1);
  const last = pos(range.end.line, range.end.column - 1);
  let open = inside;
  let close = last;
  // The opening bracket's form takes the blanks inside with it.
  if ("([{<".includes(char)) {
    while (buffer.line(open.line)[open.column] === " ") open = pos(open.line, open.column + 1);
    while (close.column > 0 && buffer.line(close.line)[close.column - 1] === " " && !samePos(close, open)) close = pos(close.line, close.column - 1);
  }
  return { open: [range.start, open], close: [close, range.end] };
}

/** `ds{char}` and `cs{old}{new}`: removes or changes the pair around the cursor. */
export function changeSurround(vim: Vim, old: string, next: [string, string] | null): boolean {
  const found = enclosing(vim, vim.head, old);
  if (!found) return false;
  const [open, close] = next ?? ["", ""];
  vim.buffer.replace(found.close[0], found.close[1], close);
  vim.buffer.replace(found.open[0], found.open[1], open);
  vim.setCursor(found.open[0]);
  return true;
}
