// The keys of each motion, and searching. A motion is parsed once, with the
// further keys it takes (the character of `f`, the line of `/`), and then run
// from each cursor.

import { Vim as Native } from "comonad-native";
import { type Pos, pos } from "./buffer";
import { charOf, type Cursor, type Vim } from "./engine";
import {
  charClass,
  columnAt,
  findChar,
  findUnmatched,
  firstNonBlank,
  lastColumn,
  matchBracket,
  type MotionType,
  nextColumn,
  paragraphBackward,
  paragraphForward,
  prevColumn,
  sentenceBackward,
  sentenceForward,
  virtualColumn,
  wordBackward,
  wordEnd,
  wordEndBackward,
  wordForward,
} from "./motions";

export interface Motion {
  type: MotionType;
  /** It leaves a place worth coming back to: the jump list takes it. */
  jump?: boolean;
  /** `j` and `k`: the column they keep to. */
  vertical?: boolean;
  /** The column `j` and `k` keep to after this motion (`$`: the line's end). */
  goal?: number;
  /** Where it goes from `from`, or `null` when it cannot. */
  run(from: Pos, cursor: Cursor): Pos | null | Promise<Pos | null>;
}

const exclusive = (run: Motion["run"], more: Partial<Motion> = {}): Motion => ({ type: "exclusive", run, ...more });
const inclusive = (run: Motion["run"], more: Partial<Motion> = {}): Motion => ({ type: "inclusive", run, ...more });
const linewise = (run: Motion["run"], more: Partial<Motion> = {}): Motion => ({ type: "line", run, ...more });

/** `n` times `step`, for the motions that move by one. */
function times(n: number, from: Pos, step: (p: Pos) => Pos): Pos {
  let p = from;
  for (let i = 0; i < n; i++) p = step(p);
  return p;
}

export async function parseMotion(vim: Vim, key: string, count: number | null, operator: string | null): Promise<Motion | null> {
  const buffer = vim.buffer;
  const n = count ?? 1;
  const last = () => buffer.lastLine;
  const clampLine = (line: number) => Math.max(0, Math.min(line, last()));
  const nonBlankOf = (line: number) => pos(line, firstNonBlank(buffer.line(line)));
  const toLine = (line: number) => nonBlankOf(clampLine(line));
  const tab = vim.host.tabSize();

  /** Up or down by `delta` lines, keeping the screen column. */
  const vertical = (delta: number): Motion =>
    linewise(
      (from, cursor) => {
        const line = clampLine(from.line + delta);
        if (line === from.line) return null;
        const goal = cursor.goal ?? virtualColumn(buffer.line(from.line), from.column, tab);
        cursor.goal = goal;
        const text = buffer.line(line);
        return pos(line, goal === Infinity ? lastColumn(text) : columnAt(text, goal, tab));
      },
      { vertical: true },
    );

  if (key === "g") key = "g" + (await vim.next());
  switch (key) {
    case "h":
    case "<Left>":
      return exclusive((from) => (from.column === 0 ? null : times(n, from, (p) => pos(p.line, p.column > 0 ? prevColumn(buffer.line(p.line), p.column) : 0))));
    case "<BS>":
      return exclusive((from) =>
        times(n, from, (p) => {
          if (p.column > 0) return pos(p.line, prevColumn(buffer.line(p.line), p.column));
          return p.line > 0 ? pos(p.line - 1, lastColumn(buffer.line(p.line - 1))) : p;
        }),
      );
    case "l":
    case "<Right>":
      return exclusive((from) => {
        const line = buffer.line(from.line);
        const to = times(n, from, (p) => pos(p.line, p.column < line.length ? nextColumn(line, p.column) : p.column));
        // Without an operator it stays on the last character.
        if (!operator && to.column > lastColumn(line)) return from.column < lastColumn(line) ? pos(from.line, lastColumn(line)) : null;
        return to.column === from.column ? null : to;
      });
    case " ":
      return exclusive((from) =>
        times(n, from, (p) => {
          const line = buffer.line(p.line);
          const next = nextColumn(line, p.column);
          if (next < line.length || (operator && p.column < line.length)) return pos(p.line, next);
          return p.line < last() ? pos(p.line + 1, 0) : p;
        }),
      );
    case "j":
    case "<Down>":
      return vertical(n);
    case "k":
    case "<Up>":
      return vertical(-n);
    case "+":
    case "<CR>":
      return linewise((from) => (from.line >= last() ? null : toLine(from.line + n)));
    case "-":
      return linewise((from) => (from.line === 0 ? null : toLine(from.line - n)));
    case "_":
      return linewise((from) => toLine(from.line + n - 1));
    case "0":
    case "<Home>":
      return exclusive((from) => pos(from.line, 0), { goal: 0 });
    case "^":
      return exclusive((from) => nonBlankOf(from.line));
    case "$":
    case "<End>":
      return inclusive(
        (from) => {
          const line = clampLine(from.line + n - 1);
          return pos(line, lastColumn(buffer.line(line)));
        },
        { goal: Infinity },
      );
    case "g_":
      return inclusive((from) => {
        const line = clampLine(from.line + n - 1);
        const text = buffer.line(line);
        return pos(line, Math.max(0, text.replace(/\s+$/, "").length - 1));
      });
    case "|":
      return exclusive((from) => pos(from.line, columnAt(buffer.line(from.line), n - 1, tab)));
    case "gg":
      return linewise(() => toLine(n - 1), { jump: true });
    case "G":
      return linewise(() => toLine(count === null ? last() : count - 1), { jump: true });
    case "w":
    case "W": {
      const big = key === "W";
      // `cw` changes to the word's end, not the blanks after it.
      if (operator === "c" && charClass(buffer.line(vim.head.line)[vim.head.column] ?? "", big) !== 0) {
        return inclusive((from) => {
          const line = buffer.line(from.line);
          let p = wordEnd(buffer, from, big, true);
          // Already on a word's last character: that is the whole of it.
          if (p.line !== from.line || charClass(line[from.column + 1] ?? "", big) !== charClass(line[from.column], big)) p = from;
          return times(n - 1, p, (q) => wordEnd(buffer, q, big));
        });
      }
      return exclusive((from) => {
        let p = from;
        for (let i = 0; i < n; i++) {
          let next = wordForward(buffer, p, big);
          // The last word of a line ends an operator's text there.
          if (operator && i === n - 1 && next.line > p.line && buffer.line(p.line).length > 0) next = pos(p.line, buffer.line(p.line).length);
          p = next;
        }
        return p;
      });
    }
    case "e":
    case "E":
      return inclusive((from) => times(n, from, (p) => wordEnd(buffer, p, key === "E")));
    case "b":
    case "B":
      return exclusive((from) => times(n, from, (p) => wordBackward(buffer, p, key === "B")));
    case "ge":
    case "gE":
      return inclusive((from) => times(n, from, (p) => wordEndBackward(buffer, p, key === "gE")));
    case "f":
    case "F":
    case "t":
    case "T":
    case ";":
    case ",": {
      let kind: string = key;
      let char: string | null;
      let again = false;
      if (key === ";" || key === ",") {
        if (!vim.lastFind) return null;
        kind = vim.lastFind.kind;
        char = vim.lastFind.char;
        if (key === ",") kind = kind === kind.toLowerCase() ? kind.toUpperCase() : kind.toLowerCase();
        again = true;
      } else {
        char = charOf(await vim.next());
        if (char === null) return null;
        vim.lastFind = { kind, char };
      }
      const found = char;
      const motion = (from: Pos) => {
        const column = findChar(buffer.line(from.line), from.column, found, kind, n, again);
        return column === null ? null : pos(from.line, column);
      };
      return kind === "f" || kind === "t" ? inclusive(motion) : exclusive(motion);
    }
    case "%":
      if (count !== null) return linewise(() => toLine(Math.ceil((Math.min(count, 100) * (last() + 1)) / 100) - 1), { jump: true });
      return inclusive((from) => matchBracket(buffer, from), { jump: true });
    case "{":
      return exclusive((from) => paragraphBackward(buffer, from, n), { jump: true });
    case "}":
      return exclusive((from) => paragraphForward(buffer, from, n), { jump: true });
    case "(":
      return exclusive((from) => sentenceBackward(buffer, from, n), { jump: true });
    case ")":
      return exclusive((from) => sentenceForward(buffer, from, n), { jump: true });
    case "[":
    case "]": {
      const bracket = await vim.next();
      const pairs: Record<string, [string, string]> = { "[(": ["(", ")"], "[{": ["{", "}"], "])": ["(", ")"], "]}": ["{", "}"] };
      const pair = pairs[key + bracket];
      return pair ? exclusive((from) => findUnmatched(buffer, from, pair[0], pair[1], key === "[" ? -1 : 1, n), { jump: true }) : null;
    }
    case "H":
    case "M":
    case "L":
      return linewise(
        () => {
          const { top, bottom } = vim.host.visibleLines();
          const end = Math.min(bottom, last());
          const line = key === "H" ? Math.min(top + n - 1, end) : key === "L" ? Math.max(end - n + 1, top) : (top + end) >> 1;
          return toLine(line);
        },
        { jump: true },
      );
    case "'":
    case "`": {
      const name = charOf(await vim.next());
      const mark = name === null ? undefined : vim.marks.get(name === "`" ? "'" : name);
      if (!mark) {
        vim.fail("Mark not set");
        return null;
      }
      const at = vim.clamp(mark, "insert");
      return key === "`" ? exclusive(() => at, { jump: true }) : linewise(() => toLine(at.line), { jump: true });
    }
    case "/":
    case "?": {
      const ahead = key === "/";
      const start = vim.head;
      // The matches show as the pattern is typed.
      const preview = (text: string) => highlightSearch(vim, text, false);
      const pattern = await vim.readLine(key, "", preview);
      if (pattern === null) {
        vim.host.highlight(null);
        vim.setCursor(start);
        return null;
      }
      const used = pattern || vim.lastSearch?.pattern || "";
      if (!used) return null;
      const wholeWord = pattern ? false : (vim.lastSearch?.wholeWord ?? false);
      vim.lastSearch = { pattern: used, forward: ahead, wholeWord };
      highlightSearch(vim, used, wholeWord);
      return exclusive((from) => searchFor(vim, used, ahead, n, from, wholeWord), { jump: true });
    }
    case "n":
    case "N": {
      // A query typed into the find bar is the one to repeat.
      const bar = vim.host.findQuery();
      const set = vim.setQuery;
      if (bar && (!set || bar.text !== set.text || bar.regex !== set.regex)) {
        vim.lastSearch = { pattern: bar.regex ? bar.text : escapeRegex(bar.text), forward: true, wholeWord: bar.wholeWord };
        vim.setQuery = bar;
      }
      const search = vim.lastSearch;
      if (!search) {
        vim.fail("No previous search");
        return null;
      }
      const ahead = key === "n" ? search.forward : !search.forward;
      highlightSearch(vim, search.pattern, search.wholeWord ?? false);
      return exclusive((from) => searchFor(vim, search.pattern, ahead, n, from, search.wholeWord), { jump: true });
    }
    case "*":
    case "#":
    case "g*":
    case "g#": {
      const word = vim.wordAt(vim.head);
      if (!word) {
        vim.fail("No word under the cursor");
        return null;
      }
      const ahead = key.endsWith("*");
      const wholeWord = key.length === 1;
      const pattern = escapeRegex(word.word);
      vim.lastSearch = { pattern, forward: ahead, wholeWord };
      highlightSearch(vim, pattern, wholeWord);
      // From the word's start, so `#` does not find the word the cursor is in.
      return exclusive((from) => searchFor(vim, pattern, ahead, n, pos(from.line, Math.min(from.column, word.start.column)), wholeWord), { jump: true });
    }
    default:
      return null;
  }
}

export function escapeRegex(text: string): string {
  return text.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
}

/** The pattern without `\c` and `\C`, and whether it ignores case. */
export function caseOf(vim: Vim, pattern: string): { pattern: string; ignoreCase: boolean } {
  let ignoreCase = vim.options.ignorecase && !(vim.options.smartcase && /[A-Z]/.test(pattern.replace(/\\./g, "")));
  const out = pattern.replace(/\\\\|\\([cC])/g, (whole, flag) => {
    if (!flag) return whole;
    ignoreCase = flag === "c";
    return "";
  });
  return { pattern: out, ignoreCase };
}

export function highlightSearch(vim: Vim, pattern: string, wholeWord: boolean): void {
  const { pattern: source, ignoreCase } = caseOf(vim, pattern);
  if (!source) return vim.host.highlight(null);
  const query = { text: source, regex: true, caseSensitive: !ignoreCase, wholeWord };
  vim.setQuery = query;
  vim.host.highlight(query);
}

/** The `count`th match of `pattern` from `from`, saying when the search wraps or finds nothing. */
export async function searchFor(
  vim: Vim,
  pattern: string,
  ahead: boolean,
  count: number,
  from: Pos,
  wholeWord = false,
): Promise<Pos | null> {
  const { pattern: source, ignoreCase } = caseOf(vim, pattern);
  const regex = wholeWord ? `\\b(?:${source})\\b` : source;
  const session = await vim.native();
  const found = await Native.search(session, regex, ignoreCase, from.line, from.column, ahead, count);
  if (!found) {
    vim.fail(`Pattern not found: ${pattern}`);
    return null;
  }
  if (found.wrapped) vim.say(ahead ? "Search hit the bottom, continuing at the top" : "Search hit the top, continuing at the bottom");
  return pos(found.startLine, found.startColumn);
}
