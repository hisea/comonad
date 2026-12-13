// What the editor is handed as one types: nothing, while it carries its
// decorations to where the new list has them.

import { computed, effect, signal } from "nsh";
import type { EditorDecoration } from "nsh/base";
import { expect } from "nsh/test";
import { elapse, expectWithinBudget, median, open, stopwatch, test, waitFor } from "../testing/testing";
import { EditorPlaces, followDecorations } from "./editorDecorations";
import { highlightDecorations, type HighlightRun, type HighlightStyle } from "./highlight";
import { shiftRuns } from "./highlightShift";

const STYLES: HighlightStyle[] = Array.from({ length: 4 }, (_, i) => ({
  light: `#00000${i}`,
  dark: `#fffff${i}`,
  bold: false,
  italic: false,
  underline: false,
  strikethrough: false,
}));

const run = (line: number, start: number, end: number, style: number): HighlightRun => ({ line, start, end, style });

/** A keyword, a name and a string on each line of the window. */
const runsOf = (from: number, to: number) => {
  const runs: HighlightRun[] = [];
  for (let line = from; line < to; line++) runs.push(run(line, 0, 5, 0), run(line, 6, 12, 1), run(line, 15, 22, 2));
  return runs;
};

/** `lines` with `text` put into line `line` at `column`. */
const typed = (lines: readonly string[], line: number, column: number, text: string) =>
  lines.map((old, i) => (i === line ? old.slice(0, column) + text + old.slice(column) : old));

for (const [what, lines] of [
  ["a 260-line note", Array.from({ length: 260 }, (_, i) => `## h${i} heading 标题 ${"x".repeat(20)}`)],
  ["a 26,000-line .ts file", Array.from({ length: 26_000 }, (_, i) => `const v${String(i).padStart(5, "0")} = "s${String(i).padStart(5, "0")}";`)],
] as const) {
  test(`ten characters typed in ${what} hand the editor no new decorations`, async () => {
    const runs = runsOf(0, 160);
    // In a line's middle, inside a token, at a token's end and at the line's.
    for (const column of [13, 8, 5, lines[3].length]) {
      const text = signal<readonly string[]>(lines);
      const decorations = computed(() => highlightDecorations(shiftRuns(runs, lines, text()), STYLES, true));
      const sent = followDecorations(decorations, () => text());
      let updates = 0;
      effect(() => {
        sent();
        updates++;
      });
      await elapse(0);
      const first = updates;
      expect(sent().length).toBe(runs.length);
      let now: readonly string[] = lines;
      for (let key = 0; key < 10; key++) {
        now = typed(now, 3, column + key, "qwertyuiop"[key]);
        text.set(now);
        await elapse(0);
      }
      expect(updates).toBe(first);
    }
  });
}

test("a run carried over an edit gives the decoration it gave before", () => {
  const before = ["const a = 1;", "const b = 2;"];
  const runs = [run(0, 0, 5, 0), run(1, 0, 5, 0)];
  const first = highlightDecorations(runs, STYLES, true);
  const next = highlightDecorations(shiftRuns(runs, before, ["const ab = 1;", "const b = 2;"]), STYLES, true);
  expect(next[1]).toBe(first[1]);
});

const mark = (line: number, start: number, end: number, color = "red"): EditorDecoration => ({
  range: { start: { line, column: start }, end: { line, column: end } },
  style: { color } as EditorDecoration["style"],
});

/** Whether an editor given `held` still has `next` once its text is `after`. */
const holds = (held: EditorDecoration[], before: readonly string[], after: readonly string[], next: EditorDecoration[]) => {
  const places = new EditorPlaces();
  places.update(held, before, before);
  return places.update(next, before, after) === null;
};

test("the editor holds what an edit leaves, and no more than that", () => {
  const at = (before: string, after: string, held: EditorDecoration[], next: EditorDecoration[]) =>
    holds(held, before.split("\n"), after.split("\n"), next);
  // Typed before, inside and at the ends of a mark.
  expect(at("abc def", "xabc def", [mark(0, 4, 7)], [mark(0, 5, 8)])).toBe(true);
  expect(at("abc def", "abc dxef", [mark(0, 4, 7)], [mark(0, 4, 8)])).toBe(true);
  expect(at("abc def", "abc defx", [mark(0, 4, 7)], [mark(0, 4, 7)])).toBe(true);
  expect(at("abc def", "abc defx", [mark(0, 4, 7)], [mark(0, 4, 8)])).toBe(false);
  // A new color, a mark more or a mark less.
  expect(at("abc def", "abc defx", [mark(0, 4, 7)], [mark(0, 4, 7, "blue")])).toBe(false);
  expect(at("abc def", "abc defx", [mark(0, 4, 7)], [mark(0, 0, 3), mark(0, 4, 7)])).toBe(false);
  expect(at("abc def", "abc defx", [mark(0, 4, 7)], [])).toBe(false);
  // A line typed above: the marks below move down with their text.
  expect(at("a\nabc", "a\n\nabc", [mark(1, 0, 3)], [mark(2, 0, 3)])).toBe(true);
  expect(at("abc def", "abc\n def", [mark(0, 4, 7)], [mark(1, 1, 4)])).toBe(true);
  // In a run of one character the editor may have typed at either end of it.
  expect(at("aaaa", "aaaaa", [mark(0, 0, 2)], [mark(0, 0, 2)])).toBe(false);
  expect(at("aaaa b", "aaaaa b", [mark(0, 5, 6)], [mark(0, 6, 7)])).toBe(true);
  // Text replaced by other text may have been more than one edit.
  expect(at("a b c", "x b y", [mark(0, 2, 3)], [mark(0, 2, 3)])).toBe(false);
  // A token removed whole leaves a color over nothing, which shows nothing.
  expect(at("ab cd", "ab ", [mark(0, 0, 2), mark(0, 3, 5)], [mark(0, 0, 2)])).toBe(true);
});

test("a place in the list keeps one look, and the entries that stay keep theirs", () => {
  const places = new EditorPlaces();
  const lines = ["one two", "three four", "five six"];
  const give = (next: EditorDecoration[]) => places.update(next, lines, lines);
  const [a, b, c] = [mark(0, 0, 3), mark(1, 0, 5), mark(2, 0, 4, "green")];
  expect(give([a, b, c])).toEqual([a, b, c]);
  // A new color takes a new place: the row over it is drawn again.
  const blue = mark(1, 0, 5, "blue");
  const recolored = give([a, blue, c])!;
  expect(recolored[0]).toBe(a);
  expect(recolored[2]).toBe(c);
  expect(recolored[3]).toBe(blue);
  expect(recolored[1].style).toBeUndefined();
  // One more before them moves none, and takes the empty place of its look.
  const early = mark(0, 4, 7);
  const more = give([early, a, blue, c])!;
  expect([more[0], more[1], more[2], more[3]]).toEqual([a, early, c, blue]);
  expect(give([early, a, blue, c])).toBeNull();
});

test("a color that alone changes is drawn", async () => {
  const app = await open("../../fixtures/highlight/DecorationsHarness.tsx", { platform: "macos", width: 600, height: 900 });
  await app.waitFor("id:placed");
  const color = () => app.spanStyle("id:placed >> text:word3 >> nth=0").color;
  expect(color()).toBe("#ff0000ff");
  await app.press("id:recolor");
  await waitFor(() => color() === "#0000ffff");
  app.dispose();
});

test("decorations with classes stay in the order they are given", () => {
  const places = new EditorPlaces();
  const lines = ["one two"];
  const of = (name: string): EditorDecoration => ({ range: { start: { line: 0, column: 0 }, end: { line: 0, column: 3 } }, class: name });
  places.update([of("under"), of("over")], lines, lines);
  const names = (list: EditorDecoration[] | null) => list!.flatMap((d) => d.class ?? []);
  expect(names(places.update([of("over"), of("under")], lines, lines))).toEqual(["over", "under"]);
  expect(names(places.update([of("new"), of("over"), of("under")], lines, lines))).toEqual(["new", "over", "under"]);
});

test("what a key costs in 26,000 lines, the comparison with it, is under 5 ms", () => {
  const before = Array.from({ length: 26_000 }, (_, i) => `const v${i} = "s${i}"; // note`);
  const runs = runsOf(13_000, 13_240);
  const places = new EditorPlaces();
  places.update(highlightDecorations(runs, STYLES, true), before, before);
  const times: number[] = [];
  for (let i = 0; i < 12; i++) {
    // A text's lines are new strings at every key.
    const after = typed(before, 13_010, 13, "x").join("\n").split("\n");
    places.update(highlightDecorations(runs, STYLES, true), before, before);
    const elapsed = stopwatch();
    const give = places.update(highlightDecorations(shiftRuns(runs, before, after), STYLES, true), before, after);
    times.push(elapsed());
    expect(give).toBe(null);
  }
  expectWithinBudget("colors and their comparison after a key in 26,000 lines (median)", median(times.slice(2)), 5);
});

test("a cursor moved over 2,000 colors in 26,000 lines is under 5 ms", () => {
  const lines = Array.from({ length: 26_000 }, (_, i) => `const v${i} = "s${i}"; // note`);
  // Eight runs a line of the window: more than code has.
  const runs: HighlightRun[] = [];
  for (let line = 13_000; line < 13_250; line++) {
    for (let i = 0; i < 8; i++) runs.push(run(line, i * 3, i * 3 + 2, i % 4));
  }
  const colors = highlightDecorations(runs, STYLES, true);
  const places = new EditorPlaces();
  places.update([...colors, mark(13_100, 0, 1, "gray")], lines, lines);
  const times: number[] = [];
  for (let i = 1; i < 13; i++) {
    const next = [...colors, mark(13_100, i, i + 1, "gray")];
    const elapsed = stopwatch();
    const give = places.update(next, lines, lines);
    times.push(elapsed());
    expect(give).not.toBeNull();
  }
  expectWithinBudget("a moved cursor's list among 2,000 colors (median)", median(times.slice(2)), 5);
});
