import { expect, test } from "nsh/test";
import type { DiffHunk, DiffHunkBounds } from "nsh/base";
import { diffLineY } from "./diffFind";

// Two changes: new lines 10-11 replace old line 10 (rows 200 to 260, unified),
// and new line 50 replaces old lines 49-50 (rows 600 to 660).
const hunks: DiffHunk[] = [
  { index: 0, oldStart: 10, oldLines: 1, newStart: 10, newLines: 2, file: 0 },
  { index: 1, oldStart: 49, oldLines: 2, newStart: 50, newLines: 1, file: 0 },
];
const box = (index: number, y: number, height: number): DiffHunkBounds => ({
  index,
  bounds: { origin: { x: 0, y }, size: { width: 800, height } },
});
const bounds = [box(0, 200, 60), box(1, 600, 60)];
const none = new Set<number>();

test("a line of a change: its row, the deleted lines first when unified", () => {
  expect(diffLineY(hunks, bounds, "new", 10, "unified", none)).toEqual({ y: 220 });
  expect(diffLineY(hunks, bounds, "new", 11, "unified", none)).toEqual({ y: 240 });
  expect(diffLineY(hunks, bounds, "new", 11, "split", none)).toEqual({ y: 220 });
  expect(diffLineY(hunks, bounds, "old", 10, "unified", none)).toEqual({ y: 200 });
  expect(diffLineY(hunks, bounds, "old", 50, "unified", none)).toEqual({ y: 620 });
});

test("a line near a change is shown with it: found from that change", () => {
  // Just after the first change.
  expect(diffLineY(hunks, bounds, "new", 12, "unified", none)).toEqual({ y: 260 });
  expect(diffLineY(hunks, bounds, "new", 14, "unified", none)).toEqual({ y: 300 });
  // Just before the second.
  expect(diffLineY(hunks, bounds, "new", 47, "unified", none)).toEqual({ y: 540 });
  // Before the first.
  expect(diffLineY(hunks, bounds, "new", 8, "unified", none)).toEqual({ y: 160 });
});

test("a collapsed line asks for its gap to be expanded, then is found from the change before it", () => {
  expect(diffLineY(hunks, bounds, "new", 30, "unified", none)).toEqual({ expand: 1 });
  expect(diffLineY(hunks, bounds, "new", 30, "unified", new Set([1]))).toEqual({ y: 260 + 18 * 20 });
  expect(diffLineY(hunks, bounds, "new", 2, "unified", none)).toEqual({ expand: 0 });
  expect(diffLineY(hunks, bounds, "new", 2, "unified", new Set([0]))).toEqual({ y: 200 - 8 * 20 });
  expect(diffLineY(hunks, bounds, "new", 90, "unified", none)).toEqual({ expand: 2 });
  expect(diffLineY(hunks, bounds, "new", 90, "unified", new Set([2]))).toEqual({ y: 660 + 39 * 20 });
});

test("without changes, every line is in the one gap", () => {
  expect(diffLineY([], [], "new", 7, "unified", none)).toEqual({ expand: 0 });
  expect(diffLineY([], [], "new", 7, "unified", new Set([0]))).toEqual({ y: 140 });
});

test("rows follow the code font's line height, which the zoom scales", () => {
  expect(diffLineY(hunks, bounds, "new", 10, "unified", none, 22)).toEqual({ y: 222 });
  expect(diffLineY(hunks, bounds, "new", 30, "unified", new Set([1]), 22)).toEqual({ y: 260 + 18 * 22 });
  expect(diffLineY([], [], "new", 7, "unified", new Set([0]), 22)).toEqual({ y: 154 });
});
