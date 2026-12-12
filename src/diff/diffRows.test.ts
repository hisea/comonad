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

test("collapsed regions keep three unchanged lines around each change, with their numbers on both sides", () => {
  expect(collapsedRegions(hunks, "new", 100, none)).toEqual([
    // Before the first change: lines 0-6 hide, 7-9 stay as its context.
    { gap: 0, side: "new", start: 0, end: 6, count: 7, first: false, last: true, oldStart: 0, oldEnd: 6, newStart: 0, newEnd: 6 },
    // Between the changes: 15-46 hide, the three on either side stay.
    { gap: 1, side: "new", start: 15, end: 46, count: 32, first: true, last: true, oldStart: 14, oldEnd: 45, newStart: 15, newEnd: 46 },
    // After the last: the text's last line is not folded, so 54-98 hide.
    { gap: 2, side: "new", start: 54, end: 98, count: 45, first: true, last: false, oldStart: 54, oldEnd: 98, newStart: 54, newEnd: 98 },
  ]);
  expect(collapsedRegions(hunks, "old", 100, none).map((r) => [r.start, r.end, r.newStart, r.newEnd])).toEqual([
    [0, 6, 0, 6],
    [14, 45, 15, 46],
    [54, 98, 54, 98],
  ]);
});

test("folds hide the lines after each region's first, which carries the separator", () => {
  expect(foldRanges(hunks, "new", 100, none)).toEqual([
    { startLine: 0, endLine: 6 },
    { startLine: 15, endLine: 46 },
    { startLine: 54, endLine: 98 },
  ]);
});

test("a gap expanded wholly has no separator or fold; lines expanded from above or below shrink it", () => {
  const all = new Map([[1, { up: Infinity, down: Infinity }]]);
  expect(foldRanges(hunks, "new", 100, all)).toEqual([
    { startLine: 0, endLine: 6 },
    { startLine: 54, endLine: 98 },
  ]);

  const down = new Map([[1, { up: 0, down: 10 }]]);
  expect(collapsedRegions(hunks, "new", 100, down)).toContainEqual(
    { gap: 1, side: "new", start: 15, end: 36, count: 22, first: true, last: true, oldStart: 14, oldEnd: 35, newStart: 15, newEnd: 36 },
  );

  const up = new Map([[1, { up: 5, down: 0 }]]);
  expect(collapsedRegions(hunks, "new", 100, up)).toContainEqual(
    { gap: 1, side: "new", start: 20, end: 46, count: 27, first: true, last: true, oldStart: 19, oldEnd: 45, newStart: 20, newEnd: 46 },
  );

  const both = new Map([[1, { up: 5, down: 10 }]]);
  expect(collapsedRegions(hunks, "new", 100, both)).toContainEqual(
    { gap: 1, side: "new", start: 20, end: 36, count: 17, first: true, last: true, oldStart: 19, oldEnd: 35, newStart: 20, newEnd: 36 },
  );

  // More than it hides shows all of it.
  const tooMany = new Map([[1, { up: 20, down: 20 }]]);
  expect(collapsedRegions(hunks, "new", 100, tooMany).map((r) => r.gap)).toEqual([0, 2]);
});

test("a short text hides only what is past the kept context, and no changes hide nothing", () => {
  const close: DiffHunk[] = [{ index: 0, oldStart: 2, oldLines: 1, newStart: 2, newLines: 1, file: 0 }];
  // Line 6 is hidden; lines 3-5 are the change's context and line 7 is the final line.
  expect(collapsedRegions(close, "new", 8, none)).toEqual([
    { gap: 1, side: "new", start: 6, end: 6, count: 1, first: true, last: false, oldStart: 6, oldEnd: 6, newStart: 6, newEnd: 6 },
  ]);
  // A one-line region has no fold; its separator still covers the line.
  expect(foldRanges(close, "new", 8, none)).toEqual([]);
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
    { startLine: 0, endLine: 6 },
    { startLine: 13, endLine: 44 },
    { startLine: 52, endLine: 98 },
  ]);
});
