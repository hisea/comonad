import { expect } from "nsh/test";
import type { DiffHunk } from "nsh/base";
import { collapsedRegions, foldRanges, gapLines } from "./diffRows";
import { test } from "../testing/testing";

// Two changes: new lines 10-11 replace old line 10, and new line 50 replaces
// old lines 49-50. The text has 100 lines, so the gaps are 0-9, 12-49 and
// 51-99.
const hunks: DiffHunk[] = [
  { index: 0, oldStart: 10, oldLines: 1, newStart: 10, newLines: 2, file: 0 },
  { index: 1, oldStart: 49, oldLines: 2, newStart: 50, newLines: 1, file: 0 },
];
const none = new Map<number, { up: number; down: number }>();

test("gaps are the unchanged lines between changes, before the first and after the last", () => {
  expect(gapLines(hunks, "new", 0, 100)).toEqual([0, 10]);
  expect(gapLines(hunks, "new", 1, 100)).toEqual([12, 50]);
  expect(gapLines(hunks, "new", 2, 100)).toEqual([51, 100]);
  expect(gapLines(hunks, "old", 1, 100)).toEqual([11, 49]);
  expect(gapLines(hunks, "old", 2, 100)).toEqual([51, 100]);
  expect(gapLines([], "new", 0, 100)).toEqual([0, 100]);
});

test("collapsed regions keep two unchanged lines around each change, with their numbers on both sides", () => {
  expect(collapsedRegions(hunks, "new", 100, none)).toEqual([
    // Before the first change: lines 0-7 hide, 8-9 stay as its context.
    { gap: 0, side: "new", start: 0, end: 7, count: 8, first: false, last: true, oldStart: 0, oldEnd: 7, newStart: 0, newEnd: 7 },
    // Between the changes: 14-47 hide, the two on either side stay.
    { gap: 1, side: "new", start: 14, end: 47, count: 34, first: true, last: true, oldStart: 13, oldEnd: 46, newStart: 14, newEnd: 47 },
    // After the last: the text's last line is not folded, so 53-98 hide.
    { gap: 2, side: "new", start: 53, end: 98, count: 46, first: true, last: false, oldStart: 53, oldEnd: 98, newStart: 53, newEnd: 98 },
  ]);
  expect(collapsedRegions(hunks, "old", 100, none).map((r) => [r.start, r.end, r.newStart, r.newEnd])).toEqual([
    [0, 7, 0, 7],
    [13, 46, 14, 47],
    [53, 98, 53, 98],
  ]);
});

test("folds hide the lines after each region's first, which carries the separator", () => {
  expect(foldRanges(hunks, "new", 100, none)).toEqual([
    { startLine: 0, endLine: 7 },
    { startLine: 14, endLine: 47 },
    { startLine: 53, endLine: 98 },
  ]);
});

test("a gap expanded wholly has no separator or fold; lines expanded from above or below shrink it", () => {
  const all = new Map([[1, { up: Infinity, down: Infinity }]]);
  expect(foldRanges(hunks, "new", 100, all)).toEqual([
    { startLine: 0, endLine: 7 },
    { startLine: 53, endLine: 98 },
  ]);

  const down = new Map([[1, { up: 0, down: 10 }]]);
  expect(collapsedRegions(hunks, "new", 100, down)).toContainEqual(
    { gap: 1, side: "new", start: 14, end: 37, count: 24, first: true, last: true, oldStart: 13, oldEnd: 36, newStart: 14, newEnd: 37 },
  );

  const up = new Map([[1, { up: 5, down: 0 }]]);
  expect(collapsedRegions(hunks, "new", 100, up)).toContainEqual(
    { gap: 1, side: "new", start: 19, end: 47, count: 29, first: true, last: true, oldStart: 18, oldEnd: 46, newStart: 19, newEnd: 47 },
  );

  const both = new Map([[1, { up: 5, down: 10 }]]);
  expect(collapsedRegions(hunks, "new", 100, both)).toContainEqual(
    { gap: 1, side: "new", start: 19, end: 37, count: 19, first: true, last: true, oldStart: 18, oldEnd: 36, newStart: 19, newEnd: 37 },
  );

  // More than it hides shows all of it.
  const tooMany = new Map([[1, { up: 20, down: 20 }]]);
  expect(collapsedRegions(hunks, "new", 100, tooMany).map((r) => r.gap)).toEqual([0, 2]);
});

test("a short text hides only what is past the kept context, and no changes hide nothing", () => {
  const close: DiffHunk[] = [{ index: 0, oldStart: 2, oldLines: 1, newStart: 2, newLines: 1, file: 0 }];
  // Line 5 is hidden; lines 3-4 are the change's context and line 6 is the final line.
  expect(collapsedRegions(close, "new", 7, none)).toEqual([
    { gap: 1, side: "new", start: 5, end: 5, count: 1, first: true, last: false, oldStart: 5, oldEnd: 5, newStart: 5, newEnd: 5 },
  ]);
  // A one-line region has no fold; its separator still covers the line.
  expect(foldRanges(close, "new", 7, none)).toEqual([]);
  expect(collapsedRegions([], "new", 100, none)).toEqual([]);
});

test("a pure deletion anchors its place without folding its line", () => {
  const deletion: DiffHunk[] = [
    { index: 0, oldStart: 10, oldLines: 2, newStart: 10, newLines: 0, file: 0 },
    { index: 1, oldStart: 50, oldLines: 1, newStart: 48, newLines: 1, file: 0 },
  ];
  // The gap after the deletion starts at its place in the new text; the
  // region starts after the kept context, not on the deleted lines' place.
  expect(foldRanges(deletion, "new", 100, none)).toEqual([
    { startLine: 0, endLine: 7 },
    { startLine: 12, endLine: 45 },
    { startLine: 51, endLine: 98 },
  ]);
});
