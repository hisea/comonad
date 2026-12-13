// The command line: `:w :q :wq :x :e`, a line number, `:s`, `:g` with `d` and
// `normal`, `:sort`, `:noh`, `:set` and `:normal`. Every command acts on the
// open file alone: there is no `:cdo`, `:bufdo`, `:argdo`, `:windo` or any
// substitute over several files.

import { Vim as Native } from "comonad-native";
import { pos } from "./buffer";
import type { Vim } from "./engine";
import type { VimOptions } from "./host";
import { parseKeys } from "./keys";
import { caseOf, highlightSearch } from "./motionKeys";
import { firstNonBlank } from "./motions";
import { indentLines, join, lineRange, textOf } from "./operators";

/** A range of lines, both included, from 0. */
interface Lines {
  from: number;
  to: number;
}

/** One address: `12`, `.`, `$`, `'a`, each with `+n` and `-n` after it. */
function address(vim: Vim, text: string): { line: number; rest: string } | null {
  let line: number;
  let rest = text.trimStart();
  const number = /^\d+/.exec(rest);
  if (number) {
    line = Number(number[0]) - 1;
    rest = rest.slice(number[0].length);
  } else if (rest.startsWith(".")) {
    line = vim.head.line;
    rest = rest.slice(1);
  } else if (rest.startsWith("$")) {
    line = vim.buffer.lastLine;
    rest = rest.slice(1);
  } else if (/^'./.test(rest)) {
    const mark = vim.marks.get(rest[1]);
    if (!mark) throw new Error("Mark not set");
    line = mark.line;
    rest = rest.slice(2);
  } else if (/^[+-]/.test(rest)) line = vim.head.line;
  else return null;
  for (let offset = /^\s*([+-])(\d*)/.exec(rest); offset; offset = /^\s*([+-])(\d*)/.exec(rest)) {
    line += (offset[1] === "+" ? 1 : -1) * Number(offset[2] || "1");
    rest = rest.slice(offset[0].length);
  }
  return { line, rest };
}

/** The range a command begins with, and what follows it. */
function parseRange(vim: Vim, text: string): { range: Lines | null; rest: string } {
  const trimmed = text.replace(/^[\s:]+/, "");
  if (trimmed.startsWith("%")) return { range: { from: 0, to: vim.buffer.lastLine }, rest: trimmed.slice(1).trimStart() };
  const first = address(vim, trimmed);
  if (!first) return { range: null, rest: trimmed };
  let from = first.line;
  let to = from;
  let rest = first.rest.trimStart();
  if (rest.startsWith(",") || rest.startsWith(";")) {
    const second = address(vim, rest.slice(1));
    to = second ? second.line : vim.head.line;
    rest = (second ? second.rest : rest.slice(1)).trimStart();
  }
  if (from > to) [from, to] = [to, from];
  const clamp = (line: number) => Math.max(0, Math.min(line, vim.buffer.lastLine));
  return { range: { from: clamp(from), to: clamp(to) }, rest };
}

/** The text up to the next `delimiter` that is not escaped, and what is after it. */
function delimited(text: string, delimiter: string): [string, string] {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\\" && i + 1 < text.length) {
      // An escaped delimiter is the character itself.
      out += text[i + 1] === delimiter ? delimiter : "\\" + text[i + 1];
      i++;
    } else if (text[i] === delimiter) return [out, text.slice(i + 1)];
    else out += text[i];
  }
  return [out, ""];
}

function toCursor(vim: Vim, line: number): void {
  const at = Math.max(0, Math.min(line, vim.buffer.lastLine));
  vim.setCursor(pos(at, firstNonBlank(vim.buffer.line(at))));
}

async function substitute(vim: Vim, range: Lines, text: string): Promise<void> {
  let pattern = "";
  let replacement = "";
  let flags = "";
  const delimiter = text[0];
  if (delimiter && !/[\w\s\\"|]/.test(delimiter)) {
    const [first, after] = delimited(text.slice(1), delimiter);
    const [second, rest] = delimited(after, delimiter);
    pattern = first;
    replacement = second;
    flags = rest.trim();
    vim.lastSubstitute = `s${text}`;
  } else {
    // `:s` alone, or with flags only, is the last one again.
    const last = vim.lastSubstitute;
    if (!last) throw new Error("No previous substitute");
    const [first, after] = delimited(last.slice(2), last[1]);
    pattern = first;
    replacement = delimited(after, last[1])[0];
    flags = text.trim();
  }
  if (!/^[gciIn]*$/.test(flags)) throw new Error(`Trailing characters: ${flags}`);
  if (!pattern) pattern = vim.lastSearch?.pattern ?? "";
  if (!pattern) throw new Error("No previous regular expression");
  vim.lastSearch = { pattern, forward: true };
  const found = caseOf(vim, pattern);
  const source = found.pattern;
  const ignoreCase = flags.includes("i") ? true : flags.includes("I") ? false : found.ignoreCase;
  const global = flags.includes("g");
  const session = await vim.native();
  const missing = () => vim.fail(`Pattern not found: ${pattern}`);

  if (flags.includes("n")) {
    const result = await Native.substitute(session, source, "", ignoreCase, global, range.from, range.to);
    return vim.say(`${result.count} matches on ${result.lines} lines`);
  }
  if (!(await vim.writable())) return;
  if (flags.includes("c")) {
    const list = await Native.replacements(session, source, replacement, ignoreCase, global, range.from, range.to);
    if (!list.length) return missing();
    return confirm(vim, pattern, list);
  }
  const result = await Native.substitute(session, source, replacement, ignoreCase, global, range.from, range.to);
  if (result.count === 0) return missing();
  vim.buffer.splice(result.from, result.to - result.from + 1, result.text.split("\n"));
  toCursor(vim, result.lastLine);
  vim.marks.set(".", vim.head);
  if (result.lines > 1) vim.say(`${result.count} substitutions on ${result.lines} lines`);
}

/** `:s///c`: each match in turn, `y`es, `n`o, `a`ll the rest, `q`uit or `l`ast. */
async function confirm(
  vim: Vim,
  pattern: string,
  list: readonly { startLine: number; startColumn: number; endLine: number; endColumn: number; text: string }[],
): Promise<void> {
  highlightSearch(vim, pattern, false);
  vim.group();
  // How far the replacements so far moved what follows them.
  let lines = 0;
  let columns = 0;
  let line = -1;
  let all = false;
  let done = 0;
  for (const match of list) {
    const start = pos(match.startLine + lines, match.startColumn + (match.startLine === line ? columns : 0));
    const end = pos(match.endLine + lines, match.endColumn + (match.endLine === line ? columns : 0));
    let answer = "y";
    if (!all) {
      vim.setCursor(start);
      vim.commandLine = `replace with ${match.text}? (y/n/a/q/l)`;
      answer = await vim.next();
      vim.commandLine = null;
    }
    if (answer === "q" || answer === "<Esc>") break;
    if (answer === "a") all = true;
    if (answer === "n") continue;
    if (!["y", "a", "l"].includes(answer)) continue;
    const next = vim.buffer.replace(start, end, match.text);
    lines += next.line - end.line;
    columns = next.column - match.endColumn;
    line = match.endLine;
    done++;
    toCursor(vim, next.line);
    if (answer === "l") break;
  }
  vim.say(`${done} substitution${done === 1 ? "" : "s"}`);
}

/** `:g/pattern/cmd` and `:v`, where `cmd` is `d` or `normal`. */
async function global(vim: Vim, range: Lines, text: string, invert: boolean): Promise<void> {
  const delimiter = text[0];
  if (!delimiter || /[\w\s\\"|]/.test(delimiter)) throw new Error("Usage: g/pattern/cmd");
  let [pattern, command] = delimited(text.slice(1), delimiter);
  if (!pattern) pattern = vim.lastSearch?.pattern ?? "";
  if (!pattern) throw new Error("No previous regular expression");
  command = command.trim();
  const remove = /^d(e(l(e(t(e)?)?)?)?)?$/.test(command);
  const normal = /^norm(a(l)?)?!?\s(.*)$/s.exec(command);
  if (!remove && !normal) throw new Error("Only d and normal can follow :g");
  // The keys of `normal` ask for themselves: not all of them change the text.
  if (remove && !(await vim.writable())) return;
  const found = caseOf(vim, pattern);
  const session = await vim.native();
  const matching: number[] = await Native.matchingLines(session, found.pattern, found.ignoreCase, range.from, range.to, invert);
  if (!matching.length) return vim.fail(`Pattern not found: ${pattern}`);
  vim.lastSearch = { pattern, forward: true };
  vim.group();
  if (remove) {
    const gone = new Set(matching);
    const first = matching[0];
    const last = matching[matching.length - 1];
    const removed = vim.buffer.line(last) + "\n";
    const kept = vim.buffer.lines.slice(first, last + 1).filter((_, i) => !gone.has(first + i));
    vim.buffer.splice(first, last - first + 1, kept);
    await vim.registers.remove("", { text: removed, type: "line" });
    toCursor(vim, last - matching.length + 1);
    if (matching.length > 2) vim.say(`${matching.length} fewer lines`);
    return;
  }
  const keys = parseKeys(normal![3]);
  let shift = 0;
  for (const line of matching) {
    const at = line + shift;
    if (at < 0 || at >= vim.buffer.count) continue;
    const before = vim.buffer.count;
    vim.setCursor(pos(at, 0));
    await vim.runKeys(keys);
    shift += vim.buffer.count - before;
  }
}

async function sort(vim: Vim, range: Lines, args: string, reverse: boolean): Promise<void> {
  const flags = args.replace(/\s/g, "");
  if (!/^[inu]*$/.test(flags)) throw new Error(`Invalid argument: ${args}`);
  if (!(await vim.writable())) return;
  const text = vim.buffer.lines.slice(range.from, range.to + 1).join("\n");
  const sorted = await Native.sort(text, flags, reverse);
  vim.buffer.splice(range.from, range.to - range.from + 1, sorted.split("\n"));
  toCursor(vim, range.from);
}

const OPTIONS: Record<string, keyof VimOptions> = {
  number: "number",
  nu: "number",
  relativenumber: "relativenumber",
  rnu: "relativenumber",
  ignorecase: "ignorecase",
  ic: "ignorecase",
  smartcase: "smartcase",
  scs: "smartcase",
  wrap: "wrap",
};

function set(vim: Vim, args: string): void {
  const words = args.trim().split(/\s+/).filter(Boolean);
  const shown = (name: keyof VimOptions) => `${vim.options[name] ? "" : "no"}${name}`;
  if (!words.length) return vim.say((Object.keys(vim.options) as (keyof VimOptions)[]).map(shown).join("  "));
  for (const word of words) {
    const match = /^(no|inv)?([a-z]+?)([!?])?$/.exec(word);
    const plain = OPTIONS[word.replace(/[!?]$/, "")];
    const name = plain ?? (match ? OPTIONS[match[2]] : undefined);
    if (!name) throw new Error(`Unknown option: ${word}`);
    if (word.endsWith("?")) vim.say(shown(name));
    else if (word.endsWith("!") || (!plain && match?.[1] === "inv")) vim.options[name] = !vim.options[name];
    else vim.options[name] = plain !== undefined || match?.[1] !== "no";
  }
}

async function save(vim: Vim): Promise<boolean> {
  const why = await vim.host.save();
  if (why === null) vim.say("Written");
  else vim.fail(why);
  return why === null;
}

function quit(vim: Vim, discard: boolean): void {
  const why = vim.host.quit(discard);
  if (why) vim.fail(why);
}

/** Runs one command line, without its `:`. */
export async function runCommandLine(vim: Vim, text: string): Promise<void> {
  const { range, rest } = parseRange(vim, text);
  if (!rest) {
    if (range) {
      vim.marks.set("'", vim.head);
      const from = vim.head.line;
      toCursor(vim, range.to);
      if (from !== vim.head.line) vim.host.jumped(from, vim.head.line);
    }
    return;
  }
  const head = /^([A-Za-z]+|[<>&=])(!?)/.exec(rest);
  if (!head) throw new Error(`Not an editor command: ${rest}`);
  let [whole, name, bang] = head;
  // `:s/a/b/` runs into its delimiter.
  if (/^s(?![a-z])/.test(name)) name = "s";
  const args = rest.slice(whole.length);
  const here = range ?? { from: vim.head.line, to: vim.head.line };
  const all = range ?? { from: 0, to: vim.buffer.lastLine };
  /** Whether `name` is `full` or a shortening of it at least as long as `short`. */
  const is = (short: string, full: string) => name.startsWith(short) && full.startsWith(name);

  if (is("s", "substitute")) return substitute(vim, here, bang + args);
  if (name === "&") return substitute(vim, here, args);
  if (is("g", "global")) return global(vim, all, args, bang === "!");
  if (is("v", "vglobal")) return global(vim, all, bang + args, true);
  if (is("sor", "sort")) return sort(vim, all, args, bang === "!");
  if (is("norm", "normal")) {
    const keys = parseKeys(args.replace(/^\s/, ""));
    let shift = 0;
    vim.group();
    for (let line = here.from; line <= here.to; line++) {
      const before = vim.buffer.count;
      if (range) vim.setCursor(pos(Math.min(line + shift, vim.buffer.lastLine), 0));
      await vim.runKeys(keys);
      shift += vim.buffer.count - before;
    }
    return;
  }
  if (is("w", "write")) return void (await save(vim));
  if (name === "wq" || is("x", "xit") || is("exi", "exit")) {
    if (await save(vim)) quit(vim, false);
    return;
  }
  if (is("q", "quit")) return quit(vim, bang === "!");
  if (is("e", "edit")) {
    const file = args.trim();
    if (!file) {
      if (bang) vim.host.reload();
      return;
    }
    const why = await vim.host.openFile(file);
    if (why) vim.fail(why);
    return;
  }
  if (is("noh", "nohlsearch")) return vim.host.highlight(null);
  if (is("se", "set")) return set(vim, args);
  if (is("d", "delete") || is("y", "yank")) {
    const yank = name.startsWith("y");
    if (!yank && !(await vim.writable())) return;
    const [register, count] = (() => {
      const found = /^\s*([a-zA-Z"+*_])?\s*(\d+)?\s*$/.exec(args);
      if (!found) throw new Error(`Trailing characters: ${args}`);
      return [found[1] ?? "", found[2] ? Number(found[2]) : 0];
    })();
    const from = count ? here.to : here.from;
    const lines = lineRange(vim, from, count ? from + count - 1 : here.to);
    const taken = textOf(vim, lines);
    if (yank) return vim.registers.yank(register, taken);
    await vim.registers.remove(register, taken);
    vim.buffer.deleteLines(lines.start.line, lines.end.line);
    toCursor(vim, lines.start.line);
    return;
  }
  if (is("j", "join")) {
    if (!(await vim.writable())) return;
    return join(vim, here.from, here.to - here.from + 1, bang !== "!");
  }
  if (name === ">" || name === "<") {
    if (!(await vim.writable())) return;
    indentLines(vim, here.from, here.to, name === ">" ? 1 : -1);
    return toCursor(vim, here.from);
  }
  throw new Error(`Not an editor command: ${name}`);
}
