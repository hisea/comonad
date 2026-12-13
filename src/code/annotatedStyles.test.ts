import { expect } from "nsh/test";
import type { EditorDecoration } from "nsh/base";
import { bestOf, expectWithinBudget, test } from "../testing/testing";
import { withoutTokenStyles } from "./highlight";

const range = (line: number, from: number, to: number) => ({ start: { line, column: from }, end: { line, column: to } });

test("token styles give way to a deletion where it overlaps, and nowhere else", () => {
  const runs: EditorDecoration[] = [{ range: range(1, 0, 10) }, { range: range(2, 0, 10) }];
  const out = withoutTokenStyles(runs, [range(2, 3, 5), range(9, 0, 4)]);
  expect(out.map((d) => d.range)).toEqual([range(1, 0, 10), range(2, 0, 3), range(2, 5, 10)]);
  expect(out[0]).toBe(runs[0]);
});

test("a window of 4,000 runs over 100 deletions is cut within a frame", async () => {
  // Twice the annotated fixture's window and six times its deletions: the work
  // of one new window of colors while scrolling an annotated file.
  const runs: EditorDecoration[] = Array.from({ length: 4_000 }, (_, i) => ({
    range: range(Math.floor(i / 8), (i % 8) * 4, (i % 8) * 4 + 3),
  }));
  const deletions = Array.from({ length: 100 }, (_, i) => range(i * 28, 0, 20));
  const { ms, result } = await bestOf(() => withoutTokenStyles(runs, deletions));
  expect(result.length).toBeLessThan(runs.length);
  expectWithinBudget("token styles over deletions", ms, 16);
});

test("a deletion of a million lines costs no more than the window it covers", async () => {
  // A window of colored lines in the middle of one deletion, as a scroll through it meets.
  const runs: EditorDecoration[] = Array.from({ length: 1_600 }, (_, i) => ({
    range: range(500_000 + Math.floor(i / 8), (i % 8) * 4, (i % 8) * 4 + 3),
  }));
  const deletion = { start: { line: 0, column: 0 }, end: { line: 1_000_000, column: 0 } };
  const { ms, result } = await bestOf(() => withoutTokenStyles(runs, [deletion]));
  expect(result).toEqual([]);
  expectWithinBudget("token styles under a long deletion", ms, 16);
});
