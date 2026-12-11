import { expect, test } from "nsh/test";
import type { DiffHunk } from "nsh/base";
import { foldRanges, gapLines } from "./diffRows";

// Two changes: new lines 10-11 replace old line 10, and new line 50 replaces
// old lines 49-50. The text has 100 lines, so the gaps are 0-9, 12-49 and
// 51-99.
const hunks: DiffHunk[] = [
  { index: 0, oldStart: 10, oldLines: 1, newStart: 10, newLines: 2, file: 0 },
  { index: 1, oldStart: 49, oldLines: 2, newStart: 50, newLines: 1, file: 0 },
];
const none = new Set<number>();

test("gaps are the unchanged lines between changes, before the first and after the last", () => {
  expect(gapLines(hunks, "new", 0, 100)).toEqual([0, 10]);
  expect(gapLines(hunks, "new", 1, 100)).toEqual([12, 50]);
  expect(gapLines(hunks, "new", 2, 100)).toEqual([51, 100]);
  expect(gapLines(hunks, "old", 1, 100)).toEqual([11, 49]);
  expect(gapLines(hunks, "old", 2, 100)).toEqual([51, 100]);
  expect(gapLines([], "new", 0, 100)).toEqual([0, 100]);
});

test("folds keep three unchanged lines around each change and leave the last line whole", () => {
  expect(foldRanges(hunks, "new", 100, none)).toEqual([
    // Before the first change: line 0 stays visible, 1-6 hide.
    { startLine: 0, endLine: 6 },
    // Between the changes: 15-46 hide, the three on either side stay.
    { startLine: 14, endLine: 46 },
    // After the last: the text's last line is not folded, so 54-98 hide.
    { startLine: 53, endLine: 98 },
  ]);
});

test("an expanded gap shows whole", () => {
  expect(foldRanges(hunks, "new", 100, new Set([1]))).toEqual([
    { startLine: 0, endLine: 6 },
    { startLine: 53, endLine: 98 },
  ]);
});

test("a short text folds only the lines past the kept context, and no changes fold nothing", () => {
  const close: DiffHunk[] = [{ index: 0, oldStart: 2, oldLines: 1, newStart: 2, newLines: 1, file: 0 }];
  // Lines 5 and 6 are two past the three kept after the change and the final line.
  expect(foldRanges(close, "new", 8, none)).toEqual([{ startLine: 5, endLine: 6 }]);
  expect(foldRanges([], "new", 100, none)).toEqual([]);
});

test("a pure deletion anchors its place without folding its line", () => {
  const deletion: DiffHunk[] = [
    { index: 0, oldStart: 10, oldLines: 2, newStart: 10, newLines: 0, file: 0 },
    { index: 1, oldStart: 50, oldLines: 1, newStart: 48, newLines: 1, file: 0 },
  ];
  // The gap between them starts at the deletion's place in the new text; the
  // fold starts after the kept context, not on the deleted lines' place.
  expect(foldRanges(deletion, "new", 100, none)).toEqual([
    { startLine: 0, endLine: 6 },
    { startLine: 12, endLine: 44 },
    { startLine: 51, endLine: 98 },
  ]);
});
