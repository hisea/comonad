// The commands of visual mode (characters, lines and blocks), and `gl`/`gL`,
// which add the next match as another cursor, as Zed's vim mode does.

import { Vim as Native } from "comonad-native";
import { compare, type Pos, pos, samePos } from "./buffer";
import { type Change, charOf, type Cursor, type Vim } from "./engine";
import { escapeRegex, highlightSearch } from "./motionKeys";
import { columnAt, firstNonBlank, nextColumn, prevColumn, virtualColumn } from "./motions";
import { move, textObject } from "./normal";
import {
  addToNumber,
  blockRanges,
  EDITING,
  indentLines,
  join,
  lineRange,
  operate,
  type Operator,
  put,
  readSurrounding,
  surround,
  textOf,
} from "./operators";
import type { TextRange } from "./objects";

/** The text the visual selection of each cursor covers. */
export function visualRanges(vim: Vim): TextRange[] {
  if (vim.mode === "vblock") return blockRanges(vim);
  return vim.cursors.map((cursor) => {
    const { start, end } = vim.selected(cursor);
    if (vim.mode === "vline") return lineRange(vim, start.line, end.line);
    const line = vim.buffer.line(end.line);
    // Selecting a line's end takes its newline.
    if (end.column >= line.length && end.line < vim.buffer.count - 1) return { start, end: pos(end.line + 1, 0) };
    return { start, end: pos(end.line, Math.min(line.length, nextColumn(line, end.column))) };
  });
}

/** How `.` finds an area of the same size again. */
function visualShape(vim: Vim): NonNullable<Change["visual"]> {
  const { start, end } = vim.selected();
  return { mode: vim.mode as NonNullable<Change["visual"]>["mode"], lines: end.line - start.line, column: end.line === start.line ? end.column - start.column : end.column };
}

/** `gl` (`step` 1) and `gL` (-1): another cursor on the next (or previous) match. */
export async function addMatch(vim: Vim, step: 1 | -1): Promise<void> {
  if (!vim.visual()) {
    const word = vim.wordAt(vim.head);
    if (!word) return vim.fail("No word under the cursor");
    vim.mode = "visual";
    vim.cursors = [{ anchor: word.start, head: pos(word.end.line, word.end.column - 1), goal: null }];
  }
  if (vim.mode !== "visual") return;
  const primary = vim.cursor;
  const { start, end } = vim.selected(primary);
  if (start.line !== end.line) return;
  const line = vim.buffer.line(start.line);
  const text = line.slice(start.column, nextColumn(line, end.column));
  if (!text) return;
  const whole = vim.wordAt(start);
  // A whole word matches whole words only, as the selection began.
  const isWord = whole !== null && samePos(whole.start, start) && whole.word === text;
  const pattern = isWord ? `\\b${escapeRegex(text)}\\b` : escapeRegex(text);
  const session = await vim.native();
  let from: Pos = start;
  for (let i = 0; i <= vim.cursors.length; i++) {
    const found = await Native.search(session, pattern, false, from.line, from.column, step === 1, 1);
    if (!found) return;
    from = pos(found.startLine, found.startColumn);
    if (vim.cursors.some((c) => samePos(vim.selected(c).start, from))) continue;
    const last = pos(found.endLine, prevColumn(vim.buffer.line(found.endLine), found.endColumn));
    vim.cursors = [...vim.cursors, { anchor: from, head: last, goal: null }];
    return;
  }
  vim.say("No more matches");
}

/** Leaves visual mode with cursors at the start of each range. */
function collapse(vim: Vim, ranges: readonly TextRange[]): void {
  vim.lastVisual = { mode: vim.mode, anchor: vim.cursor.anchor, head: vim.cursor.head };
  const block = vim.mode === "vblock";
  const heads = [...ranges].sort((a, b) => compare(a.start, b.start)).map((r) => r.start);
  vim.mode = "normal";
  const chosen = block ? heads.slice(0, 1) : heads;
  if (chosen.length) vim.cursors = chosen.map((head) => ({ head, anchor: head, goal: null }));
}

/** `I` and `A`: a cursor at one side of each row (or selection), then insert mode. */
function insertAtSides(vim: Vim, append: boolean, change: Change): void {
  const tab = vim.host.tabSize();
  let heads: Pos[];
  if (vim.mode === "vblock") {
    const { from, to, top, bottom } = vim.blockColumns();
    heads = [];
    for (let line = top; line <= bottom; line++) {
      let text = vim.buffer.line(line);
      const width = virtualColumn(text, text.length, tab);
      if (!append) {
        // A line that does not reach into the block is left alone.
        if (width <= from) continue;
        heads.push(pos(line, columnAt(text, from, tab)));
        continue;
      }
      if (to === Infinity) {
        heads.push(pos(line, text.length));
        continue;
      }
      // A short row is padded out to the block's edge.
      if (width < to + 1) {
        text += " ".repeat(to + 1 - width);
        vim.buffer.setLine(line, text);
      }
      heads.push(pos(line, columnAt(text, to + 1, tab)));
    }
  } else {
    heads = visualRanges(vim).map((r) => {
      if (!append) return r.start;
      if (r.linewise) return r.end;
      return r.end.column === 0 && r.end.line > r.start.line ? pos(r.end.line - 1, vim.buffer.line(r.end.line - 1).length) : r.end;
    });
  }
  vim.lastVisual = { mode: vim.mode, anchor: vim.cursor.anchor, head: vim.cursor.head };
  if (!heads.length) return void (vim.mode = "normal");
  heads.sort(compare);
  vim.mode = "insert";
  vim.cursors = heads.map((head) => ({ head, anchor: head, goal: null }));
  vim.startInsert({ change });
}

async function runOperator(vim: Vim, op: Operator, register: string, change: () => Change, levels = 1): Promise<void> {
  if (EDITING.has(op) && !(await vim.writable())) return;
  const shape = visualShape(vim);
  const block = vim.mode === "vblock";
  const { from: blockFrom } = block ? vim.blockColumns() : { from: 0 };
  let ranges = visualRanges(vim);
  const linewise = ranges.some((r) => r.linewise);
  vim.lastVisual = { mode: vim.mode, anchor: vim.cursor.anchor, head: vim.cursor.head };
  if (block && (op === "d" || op === "c" || op === "y")) {
    // A block is one text of rows.
    const text = ranges.map((r) => textOf(vim, r).text).join("\n");
    await (op === "y" ? vim.registers.yank(register, { text, type: "block" }) : vim.registers.remove(register, { text, type: "block" }));
    const first = ranges[0]?.start ?? vim.head;
    vim.mode = "normal";
    if (op === "y") return vim.setCursors([first]);
    if (op === "c") vim.group();
    const starts: Pos[] = [];
    for (let i = ranges.length - 1; i >= 0; i--) {
      vim.buffer.delete(ranges[i].start, ranges[i].end);
      starts.unshift(ranges[i].start);
    }
    if (op === "c") {
      vim.mode = "insert";
      vim.cursors = starts.map((head) => ({ head, anchor: head, goal: null }));
      vim.startInsert({ change: { ...change(), visual: shape } });
    } else {
      vim.setCursors([pos(first.line, columnAt(vim.buffer.line(first.line), blockFrom, vim.host.tabSize()))]);
      vim.lastChange = { ...change(), visual: shape };
    }
    return;
  }
  vim.mode = "normal";
  await operate(vim, op, ranges, register, levels);
  // A block is left at its top left corner.
  if (block && ranges.length) vim.setCursors([ranges[0].start]);
  if (op === "c") vim.startInsert({ change: { ...change(), visual: shape }, opened: linewise });
  else if (op !== "y") vim.lastChange = { ...change(), visual: shape };
}

export async function runVisual(vim: Vim, key: string, register: string, count: number | null): Promise<void> {
  const n = count ?? 1;
  const from = vim.recorded() - 1;
  const change = (): Change => ({ register, keys: vim.keysFrom(from), count: n });
  if (key === "g") key = "g" + (await vim.next());
  const buffer = vim.buffer;
  const operator = (op: Operator, levels = 1) => runOperator(vim, op, register, change, levels);
  const asLines = () => {
    if (vim.mode !== "vline") vim.mode = "vline";
  };

  switch (key) {
    case "<Esc>":
    case "<C-c>": {
      vim.lastVisual = { mode: vim.mode, anchor: vim.cursor.anchor, head: vim.cursor.head };
      const block = vim.mode === "vblock";
      vim.mode = "normal";
      if (block) vim.cursors = [vim.cursor];
      vim.setCursors(vim.cursors.map((c) => c.head));
      return;
    }
    case "v":
    case "V":
    case "<C-v>": {
      const mode = key === "v" ? "visual" : key === "V" ? "vline" : "vblock";
      if (vim.mode === mode) return runVisual(vim, "<Esc>", register, count);
      vim.mode = mode;
      if (mode === "vblock") vim.cursors = [vim.cursor];
      return;
    }
    case "o":
    case "O":
      for (const c of vim.cursors) {
        if (key === "O" && vim.mode === "vblock") {
          // The other corner of the same line.
          const head = pos(c.head.line, columnAt(buffer.line(c.head.line), virtualColumn(buffer.line(c.anchor.line), c.anchor.column, vim.host.tabSize()), vim.host.tabSize()));
          c.anchor = pos(c.anchor.line, columnAt(buffer.line(c.anchor.line), virtualColumn(buffer.line(c.head.line), c.head.column, vim.host.tabSize()), vim.host.tabSize()));
          c.head = head;
        } else [c.anchor, c.head] = [c.head, c.anchor];
        c.goal = null;
      }
      return;
    case "gv": {
      const last = vim.lastVisual;
      if (!last) return;
      vim.lastVisual = { mode: vim.mode, anchor: vim.cursor.anchor, head: vim.cursor.head };
      vim.mode = last.mode;
      vim.cursors = [{ anchor: last.anchor, head: last.head, goal: null }];
      return;
    }
    case "i":
    case "a": {
      const object = await vim.next();
      for (const c of vim.cursors) {
        const range = await textObject(vim, object, key === "a", c.head, n);
        if (!range || (!range.linewise && samePos(range.start, range.end))) continue;
        const end = range.end.column > 0 ? pos(range.end.line, prevColumn(buffer.line(range.end.line), range.end.column)) : range.linewise ? range.end : pos(range.end.line - 1, buffer.line(range.end.line - 1).length);
        c.anchor = range.start;
        c.head = end;
        c.goal = null;
        if (range.linewise) vim.mode = "vline";
        else if (vim.mode === "vline") vim.mode = "visual";
      }
      return;
    }
    case "d":
    case "x":
    case "<Del>":
      return operator("d");
    case "D":
    case "X":
      if (vim.mode === "vblock") {
        const c = vim.cursor;
        c.goal = Infinity;
      } else asLines();
      return operator("d");
    case "y":
      return operator("y");
    case "Y":
      asLines();
      return operator("y");
    case "c":
    case "s":
      return operator("c");
    case "C":
    case "R":
      if (vim.mode === "vblock") vim.cursor.goal = Infinity;
      else asLines();
      return operator("c");
    case "S": {
      // Surround: `S)`, `S"`, `S<p>`.
      const pair = await readSurrounding(vim, await vim.next());
      if (!pair || !(await vim.writable())) return;
      const ranges = visualRanges(vim);
      vim.lastVisual = { mode: vim.mode, anchor: vim.cursor.anchor, head: vim.cursor.head };
      vim.mode = "normal";
      for (const range of [...ranges].sort((a, b) => compare(b.start, a.start))) surround(vim, range, pair);
      vim.cursors = [vim.cursor];
      return;
    }
    case ">":
    case "<": {
      if (!(await vim.writable())) return;
      const ranges = visualRanges(vim);
      if (!ranges.length) return;
      const first = Math.min(...ranges.map((r) => r.start.line));
      const last = Math.max(...ranges.map((r) => (r.end.column === 0 && r.end.line > r.start.line && !r.linewise ? r.end.line - 1 : r.end.line)));
      const shape = visualShape(vim);
      vim.lastVisual = { mode: vim.mode, anchor: vim.cursor.anchor, head: vim.cursor.head };
      vim.mode = "normal";
      indentLines(vim, first, last, key === ">" ? n : -n);
      vim.setCursors([pos(first, firstNonBlank(buffer.line(first)))]);
      vim.lastChange = { register: "", keys: [key], count: n, visual: shape };
      return;
    }
    case "=":
      return operator("=");
    case "u":
    case "gu":
      return operator("gu");
    case "U":
    case "gU":
      return operator("gU");
    case "~":
    case "g~":
      return operator("g~");
    case "gq":
      return operator("gq");
    case "gc":
      return operator("gc");
    case "J":
    case "gJ": {
      if (!(await vim.writable())) return;
      const { start, end } = vim.selected();
      vim.mode = "normal";
      join(vim, start.line, end.line - start.line + 1, key === "J");
      return;
    }
    case "r": {
      const char = charOf(await vim.next());
      if (char === null || !(await vim.writable())) return;
      const ranges = visualRanges(vim);
      const shape = visualShape(vim);
      for (const range of [...ranges].sort((a, b) => compare(b.start, a.start))) {
        const text = buffer.slice(range.start, range.end).replace(/[^\n]/gu, char);
        buffer.replace(range.start, range.end, text);
      }
      collapse(vim, ranges);
      vim.lastChange = { register: "", keys: ["r", char], count: 1, visual: shape };
      return;
    }
    case "p":
    case "P": {
      if (!(await vim.writable())) return;
      const found = await vim.registers.get(register);
      if (!found) return vim.fail("Nothing to paste");
      const ranges = visualRanges(vim);
      const linewise = vim.mode === "vline";
      const removed = ranges.map((r) => textOf(vim, r).text.replace(/\n$/, "")).join("\n") + (linewise ? "\n" : "");
      vim.lastVisual = { mode: vim.mode, anchor: vim.cursor.anchor, head: vim.cursor.head };
      vim.mode = "normal";
      vim.group();
      const places: Cursor[] = [];
      for (const range of [...ranges].sort((a, b) => compare(b.start, a.start))) {
        let start = range.start;
        if (range.linewise) {
          const lines = found.text.replace(/\n$/, "");
          const all = Array.from({ length: n }, () => lines).join("\n").split("\n");
          buffer.splice(start.line, range.end.line - start.line + 1, all);
          start = pos(start.line, firstNonBlank(all[0]));
        } else {
          const text = found.type === "line" ? "\n" + found.text : found.text.repeat(n);
          const end = buffer.replace(range.start, range.end, text);
          if (found.type === "line") start = pos(range.start.line + 1, 0);
          else if (end.line === range.start.line) start = pos(end.line, Math.max(range.start.column, end.column - 1));
        }
        places.unshift({ head: start, anchor: start, goal: null });
      }
      vim.setCursors(places.map((c) => c.head));
      // `p` puts what was replaced in the unnamed register; `P` keeps it.
      if (key === "p") await vim.registers.remove("", { text: removed, type: linewise ? "line" : "char" });
      return;
    }
    case "I":
    case "A":
      if (!(await vim.writable())) return;
      return insertAtSides(vim, key === "A", change());
    case "gl":
    case "gL":
      return addMatch(vim, key === "gl" ? 1 : -1);
    case "<C-a>":
    case "<C-x>": {
      if (!(await vim.writable())) return;
      const { start, end } = vim.selected();
      vim.mode = "normal";
      for (let line = start.line; line <= end.line; line++) addToNumber(vim, pos(line, 0), key === "<C-a>" ? n : -n);
      vim.setCursor(start);
      return;
    }
    case ":": {
      const { start, end } = vim.selected();
      vim.marks.set("<", start);
      vim.marks.set(">", end);
      vim.normal();
      return vim.commandMode("'<,'>");
    }
    case "*":
    case "#": {
      // The selected text, not the word, is what is searched for.
      const { start, end } = vim.selected();
      if (start.line !== end.line) return;
      const line = buffer.line(start.line);
      const pattern = escapeRegex(line.slice(start.column, nextColumn(line, end.column)));
      vim.lastSearch = { pattern, forward: key === "*" };
      highlightSearch(vim, pattern, false);
      vim.normal();
      const found = await vim.search(pattern, key === "*", n, start);
      if (found) vim.setCursor(found);
      return;
    }
    case "m": {
      const name = charOf(await vim.next());
      if (name && /[a-zA-Z]/.test(name)) vim.marks.set(name, vim.head);
      return;
    }
    case "q":
    case "@":
      return;
  }
  const motion = await vim.motion(key, count, null);
  if (!motion) return;
  await move(vim, motion, true);
}
