import { expect } from "nsh/test";
import { median, stopwatch, test, expectWithinBudget } from "../testing/testing";
import { highlightDecorations, type HighlightRun } from "./highlight";
import { shiftRuns } from "./highlightShift";

const run = (line: number, start: number, end: number, style: number): HighlightRun => ({ line, start, end, style });
const shifted = (runs: HighlightRun[], before: string, after: string) =>
  shiftRuns(runs, before.split("\n"), after.split("\n")).map((r) => [r.line, r.start, r.end, r.style]);

// `const a = "x";` as giallo would cut it.
const LINE = 'const a = "x";';
const RUNS = (line: number) => [run(line, 0, 5, 1), run(line, 8, 9, 2), run(line, 10, 13, 3)];
const PLAIN = (line: number) => [[line, 0, 5, 1], [line, 8, 9, 2], [line, 10, 13, 3]];

test("typing moves the runs after it and leaves the other lines' as they are", () => {
  const runs = [...RUNS(0), ...RUNS(1)];
  const before = [LINE, LINE];
  const after = ['const ab = "x";', LINE];
  const out = shiftRuns(runs, before, after);
  expect(out.map((r) => [r.line, r.start, r.end])).toEqual([
    [0, 0, 5], [0, 9, 10], [0, 11, 14], [1, 0, 5], [1, 8, 9], [1, 10, 13],
  ]);
  // The untouched line's runs are the same objects.
  expect(out[3]).toBe(runs[3]);
});

test("a token grows with what is typed inside it, not at its ends", () => {
  expect(shifted(RUNS(0), LINE, 'const a = "xy";')).toEqual([[0, 0, 5, 1], [0, 8, 9, 2], [0, 10, 14, 3]]);
  expect(shifted(RUNS(0), LINE, 'const a = "x"y;')).toEqual(PLAIN(0));
  expect(shifted(RUNS(0), LINE, 'consts a = "x";')).toEqual([[0, 0, 5, 1], [0, 9, 10, 2], [0, 11, 14, 3]]);
  expect(shifted(RUNS(0), LINE, 'const a = "x";yz')).toEqual([[0, 0, 5, 1], [0, 8, 9, 2], [0, 10, 13, 3]]);
});

test("deleting shortens a token", () => {
  expect(shifted(RUNS(0), LINE, 'cont a = "x";')).toEqual([[0, 0, 4, 1], [0, 7, 8, 2], [0, 9, 12, 3]]);
});

test("a split line keeps both halves' colors, and a join puts them back", () => {
  const before = `${LINE}\n${LINE}`;
  const after = `const a \n= "x";\n${LINE}`;
  expect(shifted([...RUNS(0), ...RUNS(1)], before, after)).toEqual([[0, 0, 5, 1], [1, 0, 1, 2], [1, 2, 5, 3], ...PLAIN(2)]);
  expect(shifted([run(0, 0, 5, 1), run(1, 0, 1, 2), run(1, 2, 5, 3)], `const a \n= "x";`, LINE)).toEqual(PLAIN(0));
});

test("new, removed and moved lines take the colored lines along", () => {
  const other = "let b = 2;";
  const runs = [...RUNS(0), run(1, 0, 3, 4)];
  expect(shifted(runs, `${LINE}\n${other}`, `\n${LINE}\n\n${other}`)).toEqual([...PLAIN(1), [3, 0, 3, 4]]);
  expect(shifted(runs, `${LINE}\n${other}`, other)).toEqual([[0, 0, 3, 4]]);
  expect(shifted(runs, `${LINE}\n${other}`, `${other}\n${LINE}`)).toEqual([[0, 0, 3, 4], ...PLAIN(1)]);
});

test("several carets typing at once leave every line colored", () => {
  const runs = [...RUNS(0), ...RUNS(1), ...RUNS(2)];
  const after = ['const ax = "x";', 'const ax = "x";', 'const ax = "x";'].join("\n");
  const out = shifted(runs, [LINE, LINE, LINE].join("\n"), after);
  expect(out.filter((r) => r[3] === 1)).toEqual([[0, 0, 5, 1], [1, 0, 5, 1], [2, 0, 5, 1]]);
  expect(out.length).toBe(9);
});

// What a key costs beside the editor's own work: the runs of a window of 240
// lines carried over a 26,000-line text, and their decorations made.
test("the colors follow a key in a 26,000-line file under 5 ms", () => {
  const before = Array.from({ length: 26_000 }, (_, i) => `const v${i} = "s${i}";`);
  const runs: HighlightRun[] = [];
  for (let line = 13_000; line < 13_240; line++) for (let k = 0; k < 6; k++) runs.push(run(line, k * 3, k * 3 + 2, k));
  const styles = Array.from({ length: 6 }, () => ({ light: "#000", dark: "#fff", bold: false, italic: false, underline: false, strikethrough: false }));
  const typed = before.slice();
  typed[13_010] = `${typed[13_010]}x`;
  const entered = before.slice();
  entered.splice(13_010, 1, "const", before[13_010].slice(5));
  for (const [what, after] of [["a character", typed], ["a new line", entered]] as const) {
    const times: number[] = [];
    for (let i = 0; i < 12; i++) {
      // A text's lines are new strings at every key.
      const lines = after.join("\n").split("\n");
      const elapsed = stopwatch();
      const out = highlightDecorations(shiftRuns(runs, before, lines), styles, true);
      times.push(elapsed());
      expect(out.length).toBeGreaterThan(1_400);
    }
    expectWithinBudget(`colors after ${what} in 26,000 lines (median)`, median(times.slice(2)), 5);
  }
});
