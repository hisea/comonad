// The commands of normal mode, operator-pending mode included.

import { type Pos, pos, samePos } from "./buffer";
import { type Change, charOf, type Vim } from "./engine";
import { runCommandLine } from "./ex";
import type { Motion } from "./motionKeys";
import { firstNonBlank, lastColumn, nextColumn, prevColumn } from "./motions";
import {
  bracketObject,
  paragraphObject,
  quoteObject,
  sentenceObject,
  tagObject,
  type TextRange,
  wordObject,
} from "./objects";
import {
  addToNumber,
  changeSurround,
  EDITING,
  join,
  lineRange,
  motionRange,
  operate,
  type Operator,
  put,
  readSurrounding,
  surround,
} from "./operators";
import { addMatch, runVisual } from "./visual";

/** The range of the text object `key` names at `at`, inside or around it. */
export async function textObject(vim: Vim, key: string, around: boolean, at: Pos, count: number): Promise<TextRange | null> {
  const buffer = vim.buffer;
  switch (key) {
    case "w":
      return wordObject(buffer, at, around, false, count);
    case "W":
      return wordObject(buffer, at, around, true, count);
    case "s":
      return sentenceObject(buffer, at, around, count);
    case "p":
      return paragraphObject(buffer, at, around, count);
    case '"':
    case "'":
    case "`":
      return quoteObject(buffer, at, key, around);
    case "(":
    case ")":
    case "b":
      return bracketObject(buffer, at, "(", around, count);
    case "[":
    case "]":
      return bracketObject(buffer, at, "[", around, count);
    case "{":
    case "}":
    case "B":
      return bracketObject(buffer, at, "{", around, count);
    case "<":
    case ">":
      return bracketObject(buffer, at, "<", around, count);
    case "t":
      return tagObject(buffer, at, around, count);
    case "f":
      return vim.host.textObject("function", around, at);
    case "c":
      return vim.host.textObject("class", around, at);
    case "a":
      return vim.host.textObject("argument", around, at);
    default:
      return null;
  }
}

/** Runs a motion from every cursor; a jump is remembered. */
export async function move(vim: Vim, motion: Motion, visual = false): Promise<void> {
  const from = vim.head;
  let moved = false;
  for (const cursor of vim.cursors) {
    const to = await motion.run(cursor.head, cursor);
    if (!to) continue;
    moved = true;
    cursor.head = vim.clamp(to, vim.mode);
    if (!motion.vertical) cursor.goal = motion.goal ?? null;
    // In visual mode `$` takes the line's end with it.
    if (visual && motion.goal === Infinity && vim.mode === "visual") cursor.head = pos(cursor.head.line, vim.buffer.line(cursor.head.line).length);
    if (!visual) cursor.anchor = cursor.head;
  }
  if (!visual) vim.setUnique();
  if (moved && motion.jump && !samePos(from, vim.head)) {
    vim.marks.set("'", from);
    if (from.line !== vim.head.line) vim.host.jumped(from.line, vim.head.line);
  }
}

/** Half a screen or a whole one down (`sign` 1) or up, the cursor with it. */
function scrollBy(vim: Vim, rows: number, cursorToo: boolean): void {
  const { top, bottom } = vim.host.visibleLines();
  const last = vim.buffer.lastLine;
  const nextTop = Math.max(0, Math.min(last, top + rows));
  const height = bottom - top;
  if (cursorToo) {
    const line = Math.max(0, Math.min(last, vim.head.line + rows));
    vim.setCursor(pos(line, firstNonBlank(vim.buffer.line(line))));
  } else if (vim.head.line < nextTop) {
    vim.setCursor(pos(nextTop, firstNonBlank(vim.buffer.line(nextTop))));
  } else if (vim.head.line > nextTop + height) {
    const line = Math.max(0, Math.min(last, nextTop + height));
    vim.setCursor(pos(line, firstNonBlank(vim.buffer.line(line))));
  }
  vim.host.scroll("top", nextTop);
}

const INDENTS = /[{([:]\s*$/;

/** `o` and `O`: a new line below or above each cursor, indented like its neighbour. */
function openLines(vim: Vim, above: boolean): void {
  vim.group();
  vim.atCursors((head) => {
    const line = vim.buffer.line(head.line);
    let indent = /^[ \t]*/.exec(line)![0];
    if (!above && INDENTS.test(line)) indent += vim.host.indentUnit();
    const at = above ? head.line : head.line + 1;
    vim.buffer.splice(at, 0, [indent]);
    return pos(at, indent.length);
  });
}

/** The commands that enter insert mode. */
async function enterInsert(vim: Vim, key: string, count: number, change: () => Change): Promise<boolean> {
  if (!"iaIAoO".includes(key) && key !== "gI" && key !== "gi") return false;
  if (!(await vim.writable())) return true;
  const buffer = vim.buffer;
  const place = (at: (head: Pos) => Pos) => {
    for (const c of vim.cursors) c.head = c.anchor = at(c.head);
  };
  if (key === "o" || key === "O") {
    openLines(vim, key === "O");
    vim.startInsert({ count, linewise: true, change: change(), opened: true });
    return true;
  }
  vim.mode = "insert";
  if (key === "a") place((h) => pos(h.line, buffer.line(h.line).length === 0 ? 0 : nextColumn(buffer.line(h.line), h.column)));
  else if (key === "A") place((h) => pos(h.line, buffer.line(h.line).length));
  else if (key === "I") place((h) => pos(h.line, /^[ \t]*/.exec(buffer.line(h.line))![0].length));
  else if (key === "gI") place((h) => pos(h.line, 0));
  else if (key === "gi") {
    const last = vim.marks.get("^");
    if (last) vim.cursors = [{ head: vim.clamp(last, "insert"), anchor: vim.clamp(last, "insert"), goal: null }];
  }
  vim.startInsert({ count, change: change() });
  return true;
}

/** The ranges `count` lines from each cursor cover. */
const lineRanges = (vim: Vim, count: number): TextRange[] =>
  vim.cursors.map((c) => lineRange(vim, c.head.line, c.head.line + count - 1));

/** The range from each cursor that `op` with `motion` covers. */
async function motionRanges(vim: Vim, motion: Motion): Promise<TextRange[] | null> {
  const out: TextRange[] = [];
  for (const cursor of vim.cursors) {
    const from = cursor.head;
    const to = await motion.run(from, { ...cursor });
    if (!to) continue;
    out.push(motionRange(vim, from, to, motion.type));
  }
  return out.length ? out : null;
}

/** Runs `op` on `ranges`, entering insert mode for `c`, and remembers it for `.`. */
export async function applyOperator(
  vim: Vim,
  op: Operator,
  ranges: TextRange[],
  register: string,
  change: () => Change,
  levels = 1,
): Promise<void> {
  if (EDITING.has(op) && !(await vim.writable())) return;
  const linewise = ranges.some((r) => r.linewise);
  await operate(vim, op, ranges, register, levels);
  if (op === "c") vim.startInsert({ change: change(), opened: linewise });
  else if (op !== "y") {
    vim.lastChange = change();
    vim.marks.set(".", vim.head);
  }
}

/** After an operator key: the motion, text object or doubled operator it takes. */
async function operatorPending(
  vim: Vim,
  op: Operator,
  register: string,
  count: number | null,
  change: () => Change,
): Promise<void> {
  vim.operatorPending = true;
  let key = await vim.next();
  let second: number | null = null;
  while (/^[1-9]$/.test(key) || (second !== null && key === "0")) {
    second = (second ?? 0) * 10 + Number(key);
    key = await vim.next();
  }
  const total = count === null && second === null ? null : (count ?? 1) * (second ?? 1);

  // Surround: `ds`, `cs` and `ys`.
  if (key === "s" && (op === "d" || op === "c")) {
    const old = charOf(await vim.next());
    if (old === null) return;
    let next: [string, string] | null = null;
    if (op === "c") {
      const typed = await vim.next();
      next = await readSurrounding(vim, typed);
      if (!next) return;
    }
    if (!(await vim.writable())) return;
    if (!changeSurround(vim, old, next)) return;
    vim.lastChange = change();
    return;
  }
  if (key === "s" && op === "y") {
    return surroundMotion(vim, change);
  }

  // Doubled: `dd`, `yy`, `>>`, `guu` and `gugu`.
  const last = op[op.length - 1];
  if (key === last || (key === "g" && op.length === 2)) {
    if (key === "g" && (await vim.next()) !== last) return;
    const ranges = lineRanges(vim, total ?? 1);
    return applyOperator(vim, op, ranges, register, change);
  }

  if (key === "i" || key === "a") {
    const object = await vim.next();
    const ranges: TextRange[] = [];
    for (const cursor of vim.cursors) {
      const range = await textObject(vim, object, key === "a", cursor.head, total ?? 1);
      if (range) ranges.push(range);
    }
    if (ranges.length) await applyOperator(vim, op, ranges, register, change);
    return;
  }
  const motion = await vim.motion(key, total, op);
  if (!motion) return;
  const from = vim.head;
  const ranges = await motionRanges(vim, motion);
  if (!ranges) return;
  if (motion.jump) vim.marks.set("'", from);
  await applyOperator(vim, op, ranges, register, change);
}

/** `ys{motion}{char}` and `yss{char}`. */
async function surroundMotion(vim: Vim, change: () => Change): Promise<void> {
  let key = await vim.next();
  let count: number | null = null;
  while (/^[1-9]$/.test(key)) {
    count = (count ?? 0) * 10 + Number(key);
    key = await vim.next();
  }
  let range: TextRange | null = null;
  if (key === "s") {
    // The line's text, not its indent.
    const at = vim.head.line;
    const line = vim.buffer.line(at);
    range = { start: pos(at, /^\s*/.exec(line)![0].length), end: pos(at, line.trimEnd().length) };
  } else if (key === "i" || key === "a") {
    range = await textObject(vim, await vim.next(), key === "a", vim.head, count ?? 1);
  } else {
    const motion = await vim.motion(key, count, "y");
    const ranges = motion ? await motionRanges(vim, motion) : null;
    range = ranges?.[0] ?? null;
  }
  if (range && !range.linewise && range.start.line === range.end.line) {
    // A word or a quote leaves the blanks after it outside.
    const trimmed = vim.buffer.slice(range.start, range.end).replace(/\s+$/, "");
    if (trimmed) range = { start: range.start, end: pos(range.end.line, range.start.column + trimmed.length) };
  }
  if (!range) return;
  const pair = await readSurrounding(vim, await vim.next());
  if (!pair || !(await vim.writable())) return;
  surround(vim, range, pair);
  vim.lastChange = change();
}

export async function runNormal(vim: Vim, first: string): Promise<void> {
  let key = first;
  let register = "";
  let count: number | null = null;
  for (;;) {
    if (key === '"') {
      register = charOf(await vim.next()) ?? "";
      key = await vim.next();
    } else if (/^[1-9]$/.test(key) || (count !== null && key === "0")) {
      count = Math.min(999999, (count ?? 0) * 10 + Number(key));
      key = await vim.next();
    } else break;
  }
  if (vim.visual()) return runVisual(vim, key, register, count);
  const n = count ?? 1;
  const from = vim.recorded() - 1;
  const change = (): Change => ({ register, keys: vim.keysFrom(from), count: n });
  const buffer = vim.buffer;

  if (key === "g") {
    const next = await vim.next();
    key = "g" + next;
  }
  if (await enterInsert(vim, key, n, change)) return;

  switch (key) {
    case "<Esc>":
    case "<C-c>":
      if (vim.cursors.length > 1) vim.cursors = [vim.cursor];
      else if (!count && !register) vim.host.escape();
      return;
    case "q":
    case "@":
      // Macros are out of scope.
      return;
    case "d":
    case "c":
    case "y":
    case ">":
    case "<":
    case "=":
    case "g~":
    case "gu":
    case "gU":
    case "gq":
    case "gc":
      return operatorPending(vim, key, register, count, change);
    case "v":
    case "V":
    case "<C-v>": {
      vim.mode = key === "v" ? "visual" : key === "V" ? "vline" : "vblock";
      const head = vim.head;
      if (vim.mode === "vblock") vim.cursors = [{ head, anchor: head, goal: null }];
      for (const c of vim.cursors) c.anchor = c.head;
      if (count && vim.mode === "vline") vim.cursor.head = vim.clamp(pos(head.line + n - 1, head.column));
      return;
    }
    case "gv": {
      const last = vim.lastVisual;
      if (!last) return;
      vim.mode = last.mode;
      vim.cursors = [{ anchor: vim.clamp(last.anchor, "insert"), head: vim.clamp(last.head, "insert"), goal: null }];
      return;
    }
    case "gl":
    case "gL":
      return addMatch(vim, key === "gl" ? 1 : -1);
    case "gd": {
      vim.marks.set("'", vim.head);
      vim.host.definition(vim.head);
      return;
    }
    case "x":
    case "<Del>":
    case "X":
    case "s": {
      if (!(await vim.writable())) return;
      const ranges = vim.cursors.map(({ head }) => {
        const line = buffer.line(head.line);
        let start = head.column;
        let end = head.column;
        for (let i = 0; i < n; i++) {
          if (key === "X") start = start > 0 ? prevColumn(line, start) : 0;
          else if (end < line.length) end = nextColumn(line, end);
        }
        return { start: pos(head.line, start), end: pos(head.line, end) };
      });
      if (key === "s") return applyOperator(vim, "c", ranges, register, change);
      const some = ranges.filter((r) => !samePos(r.start, r.end));
      if (some.length) await applyOperator(vim, "d", some, register, change);
      return;
    }
    case "S":
      if (!(await vim.writable())) return;
      return applyOperator(vim, "c", lineRanges(vim, n), register, change);
    case "C":
    case "D": {
      if (!(await vim.writable())) return;
      const ranges = vim.cursors.map(({ head }) => {
        const line = Math.min(buffer.lastLine, head.line + n - 1);
        return { start: head, end: pos(line, buffer.line(line).length) };
      });
      return applyOperator(vim, key === "C" ? "c" : "d", ranges, register, change);
    }
    case "Y":
      return applyOperator(vim, "y", lineRanges(vim, n), register, change);
    case "r": {
      const char = await vim.next();
      const text = char === "<CR>" ? "\n" : charOf(char);
      if (text === null || !(await vim.writable())) return;
      vim.atCursors((head) => {
        const line = buffer.line(head.line);
        let end = head.column;
        for (let i = 0; i < n; i++) {
          if (end >= line.length) return head;
          end = nextColumn(line, end);
        }
        const after = buffer.replace(head, pos(head.line, end), text === "\n" ? "\n" : text.repeat(n));
        return text === "\n" ? after : pos(after.line, Math.max(0, after.column - text.length));
      });
      vim.lastChange = change();
      return;
    }
    case "R":
      if (!(await vim.writable())) return;
      vim.cursors = [vim.cursor];
      return vim.startReplace(n);
    case "~": {
      if (!(await vim.writable())) return;
      vim.atCursors((head) => {
        const line = buffer.line(head.line);
        let end = head.column;
        for (let i = 0; i < n && end < line.length; i++) end = nextColumn(line, end);
        const old = line.slice(head.column, end);
        let next = "";
        for (const c of old) next += c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase();
        const after = buffer.replace(head, pos(head.line, end), next);
        return pos(after.line, Math.min(after.column, lastColumn(buffer.line(after.line))));
      });
      vim.lastChange = change();
      return;
    }
    case "J":
    case "gJ":
      if (!(await vim.writable())) return;
      join(vim, vim.head.line, n, key === "J");
      vim.lastChange = change();
      return;
    case "p":
    case "P": {
      if (!(await vim.writable())) return;
      const found = await vim.registers.get(register);
      if (!found) return vim.fail("Nothing to paste");
      put(vim, found, key === "P", n);
      vim.lastChange = change();
      return;
    }
    case "<C-a>":
    case "<C-x>": {
      if (!(await vim.writable())) return;
      let changed = false;
      vim.atCursors((head) => {
        const at = addToNumber(vim, head, key === "<C-a>" ? n : -n);
        changed ||= at !== null;
        return at ?? head;
      });
      if (changed) vim.lastChange = change();
      return;
    }
    case "u":
    case "<C-r>":
      if (!(await vim.writable())) return;
      vim.done();
      return vim.undo(key === "<C-r>", n);
    case ".":
      if (!(await vim.writable())) return;
      return vim.repeat(count);
    case "m": {
      const name = charOf(await vim.next());
      if (name && /[a-zA-Z'`]/.test(name)) vim.marks.set(name === "`" ? "'" : name, vim.head);
      return;
    }
    case ":":
      return vim.commandMode(count === null ? "" : `.,.+${n - 1}`);
    case "&":
      if (vim.lastSubstitute) await runCommandLine(vim, vim.lastSubstitute);
      return;
    case "<C-o>":
      return vim.host.history(-1);
    case "<C-i>":
    case "<Tab>":
      return vim.host.history(1);
    case "<C-d>":
    case "<C-u>":
    case "<C-f>":
    case "<C-b>": {
      const { top, bottom } = vim.host.visibleLines();
      const page = Math.max(1, bottom - top);
      const rows = key === "<C-d>" || key === "<C-u>" ? (count ?? Math.max(1, page >> 1)) : page * n;
      return scrollBy(vim, key === "<C-d>" || key === "<C-f>" ? rows : -rows, true);
    }
    case "<C-e>":
    case "<C-y>":
      return scrollBy(vim, key === "<C-e>" ? n : -n, false);
    case "z": {
      const next = await vim.next();
      const line = vim.head.line;
      if (next === "z" || next === ".") vim.host.scroll("center", line);
      else if (next === "t" || next === "<CR>") vim.host.scroll("top", line);
      else if (next === "b" || next === "-") vim.host.scroll("bottom", line);
      else if (next === "o") vim.host.fold("unfold", line);
      else if (next === "c") vim.host.fold("fold", line);
      else if (next === "a") vim.host.fold("toggle", line);
      else if (next === "R") vim.host.fold("unfoldAll", line);
      else if (next === "M") vim.host.fold("foldAll", line);
      return;
    }
    case "Z": {
      const next = await vim.next();
      if (next === "Z") await runCommandLine(vim, "x");
      else if (next === "Q") await runCommandLine(vim, "q!");
      return;
    }
  }
  const motion = await vim.motion(key, count, null);
  if (motion) await move(vim, motion);
}
