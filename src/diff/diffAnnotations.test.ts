import { expect } from "nsh/test";
import type { DiffHunk } from "nsh/base";
import { anchor } from "../annotations/anchor";
import { createAnnotation, createRemovedComment } from "../annotations/model";
import { type DiffTarget, diffPlace, diffTarget, hiddenGaps, lineFate, unifiedReveal } from "./diffAnnotations";
import { test } from "../testing/testing";

// The base has 31 lines: line 2 changed and line 20 ("gone") removed since.
const lines = Array.from({ length: 30 }, (_, i) => `line ${i}`);
const OLD = [...lines.slice(0, 2), "old two", ...lines.slice(3, 20), "gone", ...lines.slice(20)].join("\n") + "\n";
const NEW = [...lines.slice(0, 2), "new two", ...lines.slice(3)].join("\n") + "\n";
const HUNKS: DiffHunk[] = [
  { index: 0, oldStart: 2, oldLines: 1, newStart: 2, newLines: 1, file: 0 },
  { index: 1, oldStart: 20, oldLines: 1, newStart: 20, newLines: 0, file: 0 },
];

const range = (l1: number, c1: number, l2: number, c2: number) => ({ start: { line: l1, column: c1 }, end: { line: l2, column: c2 } });

test("lineFate maps a kept line to the other side, and a changed one to its change", () => {
  expect(lineFate(HUNKS, "old", 0)).toEqual({ kind: "kept", line: 0 });
  expect(lineFate(HUNKS, "old", 2)).toEqual({ kind: "changed", hunk: 0 });
  expect(lineFate(HUNKS, "old", 19)).toEqual({ kind: "kept", line: 19 });
  expect(lineFate(HUNKS, "old", 20)).toEqual({ kind: "changed", hunk: 1 });
  expect(lineFate(HUNKS, "old", 25)).toEqual({ kind: "kept", line: 24 });
  expect(lineFate(HUNKS, "new", 24)).toEqual({ kind: "kept", line: 25 });
  expect(lineFate(HUNKS, "new", 2)).toEqual({ kind: "changed", hunk: 0 });
  // A line added at the top shifts the old lines down.
  const added: DiffHunk[] = [{ index: 0, oldStart: 0, oldLines: 0, newStart: 0, newLines: 2, file: 0 }];
  expect(lineFate(added, "old", 0)).toEqual({ kind: "kept", line: 2 });
  expect(lineFate(added, "new", 1)).toEqual({ kind: "changed", hunk: 0 });
  expect(lineFate(added, "new", 2)).toEqual({ kind: "kept", line: 0 });
});

test("diffTarget: new lines and kept old lines are lines of the file, whole lines", () => {
  expect(diffTarget(HUNKS, OLD, NEW, { side: "new", start: 3, end: 4 })).toEqual({ kind: "lines", range: range(3, 0, 5, 0) });
  // Backwards, as a drag upward gives it.
  expect(diffTarget(HUNKS, OLD, NEW, { side: "new", start: 4, end: 3 })).toEqual({ kind: "lines", range: range(3, 0, 5, 0) });
  // Old lines 25 and 26 are the file's 24 and 25.
  expect(diffTarget(HUNKS, OLD, NEW, { side: "old", start: 25, end: 26 })).toEqual({ kind: "lines", range: range(24, 0, 26, 0) });
  // The file's last line has no line break after it.
  const noBreak = "a\nb";
  expect(diffTarget([], noBreak, noBreak, { side: "new", start: 1, end: 1 })).toEqual({ kind: "lines", range: range(1, 0, 1, 1) });
  expect(diffTarget(HUNKS, OLD, NEW, { side: "new", start: 400, end: 401 })).toBe(null);
});

test("diffTarget: removed lines are removed code, at the place in the file where they were", () => {
  const gone: DiffTarget = { kind: "removed", removed: "gone\n", at: { line: 20, column: 0 } };
  expect(diffTarget(HUNKS, OLD, NEW, { side: "old", start: 20, end: 20 })).toEqual(gone);
  // Kept lines around removed ones are left out.
  expect(diffTarget(HUNKS, OLD, NEW, { side: "old", start: 18, end: 22 })).toEqual(gone);
  // A changed line's old version: its place is the line that replaced it.
  expect(diffTarget(HUNKS, OLD, NEW, { side: "old", start: 2, end: 2 })).toEqual({
    kind: "removed",
    removed: "old two\n",
    at: { line: 2, column: 0 },
  });
  // Across two changes: the first one's.
  expect(diffTarget(HUNKS, OLD, NEW, { side: "old", start: 1, end: 21 })).toEqual({
    kind: "removed",
    removed: "old two\n",
    at: { line: 2, column: 0 },
  });
});

test("an annotation made from lines of the diff shows under the same lines", () => {
  // New side: lines 10 and 11 of the file.
  const made = diffTarget(HUNKS, OLD, NEW, { side: "new", start: 10, end: 11 });
  if (made?.kind !== "lines") throw new Error("not lines");
  const comment = createAnnotation({ path: "f.txt", text: NEW, range: made.range, content: { kind: "comment", text: "x" } });
  expect(diffPlace(comment, HUNKS, OLD)).toEqual({ side: "new", line: 11 });

  // Old side, removed: under the removed line, on the old side.
  const removed = diffTarget(HUNKS, OLD, NEW, { side: "old", start: 20, end: 20 });
  if (removed?.kind !== "removed") throw new Error("not removed");
  const onRemoved = createRemovedComment({ path: "f.txt", text: NEW, at: removed.at, removed: removed.removed, comment: "Keep it" });
  expect(onRemoved.range).toEqual(range(20, 0, 20, 0));
  expect(onRemoved.quote).toBe("gone\n");
  expect(diffPlace(onRemoved, HUNKS, OLD)).toEqual({ side: "old", line: 20 });

  // The file changes above it: found again by its context, and still under the removed line.
  const moved = "top\n" + NEW;
  const found = anchor(onRemoved, moved);
  expect(found.stale).toBe(false);
  expect(found.annotation.range).toEqual(range(21, 0, 21, 0));
  expect(found.annotation.quote).toBe("gone\n");
  const shifted: DiffHunk[] = [{ index: 0, oldStart: 0, oldLines: 0, newStart: 0, newLines: 1, file: 0 }, ...HUNKS.map((h) => ({ ...h, index: h.index + 1, newStart: h.newStart + 1 }))];
  expect(diffPlace(found.annotation, shifted, OLD)).toEqual({ side: "old", line: 20 });
});

test("diffPlace: of a removed text that occurs more than once, the one removed nearest its place", () => {
  // "x" is kept at line 1, and removed at lines 4 and 9.
  const old = "a\nx\nb\nc\nx\nd\ne\nf\ng\nx\nh\n";
  const now = "a\nx\nb\nc\nd\ne\nf\ng\nh\n";
  const hunks: DiffHunk[] = [
    { index: 0, oldStart: 4, oldLines: 1, newStart: 4, newLines: 0, file: 0 },
    { index: 1, oldStart: 9, oldLines: 1, newStart: 8, newLines: 0, file: 0 },
  ];
  const second = createRemovedComment({ path: "f", text: now, at: { line: 8, column: 0 }, removed: "x\n", comment: "" });
  expect(diffPlace(second, hunks, old)).toEqual({ side: "old", line: 9 });
  const first = createRemovedComment({ path: "f", text: now, at: { line: 4, column: 0 }, removed: "x\n", comment: "" });
  expect(diffPlace(first, hunks, old)).toEqual({ side: "old", line: 4 });
  // Removed no longer (the base changed): at its place in the file, under the line before it.
  expect(diffPlace(first, [], now)).toEqual({ side: "new", line: 3 });
});

test("hiddenGaps: the gaps whose collapsed lines hold an annotation", () => {
  // The first change ends at new line 3 and the second is at 20: lines 5 to 17 are collapsed between them.
  expect(hiddenGaps(HUNKS, [{ side: "new", line: 11 }])).toEqual([1]);
  expect(hiddenGaps(HUNKS, [{ side: "new", line: 4 }, { side: "new", line: 18 }])).toEqual([]);
  expect(hiddenGaps(HUNKS, [{ side: "new", line: 5 }, { side: "new", line: 17 }])).toEqual([1]);
  // Before the first change and after the last.
  const late: DiffHunk[] = [{ index: 0, oldStart: 10, oldLines: 1, newStart: 10, newLines: 1, file: 0 }];
  expect(hiddenGaps(late, [{ side: "new", line: 2 }, { side: "new", line: 7 }])).toEqual([0]);
  expect(hiddenGaps(HUNKS, [{ side: "new", line: 28 }, { side: "new", line: 22 }])).toEqual([2]);
  // In a change, on the old side, or with no changes: nothing to expand.
  expect(hiddenGaps(HUNKS, [{ side: "new", line: 2 }, { side: "old", line: 11 }])).toEqual([]);
  expect(hiddenGaps([], [{ side: "new", line: 11 }])).toEqual([]);
  // Less context, more collapsed.
  expect(hiddenGaps(HUNKS, [{ side: "new", line: 4 }], 1)).toEqual([1]);
});

test("unifiedReveal maps an old line to its place in the new text, and selects the right side", () => {
  // New lines are the new text's.
  expect(unifiedReveal(HUNKS, "new", 12)).toEqual({ line: 12, selected: { side: "new", start: 12, end: 12 } });
  // Old line 25 is kept as new line 24: reveal and select it there.
  expect(unifiedReveal(HUNKS, "old", 25)).toEqual({ line: 24, selected: { side: "new", start: 24, end: 24 } });
  // Old line 20 was removed: reveal its change in the new text, and select the old line there.
  expect(unifiedReveal(HUNKS, "old", 20)).toEqual({ line: 20, selected: { side: "old", start: 20, end: 20 } });
  // A changed old line shows above the new line that replaced it.
  expect(unifiedReveal(HUNKS, "old", 2)).toEqual({ line: 2, selected: { side: "old", start: 2, end: 2 } });
  // An insertion above shifts the kept old line: old 0 is new 0, old 3 is new 5.
  const inserted: DiffHunk[] = [{ index: 0, oldStart: 0, oldLines: 0, newStart: 0, newLines: 2, file: 0 }];
  expect(unifiedReveal(inserted, "old", 0)).toEqual({ line: 2, selected: { side: "new", start: 2, end: 2 } });
  expect(unifiedReveal(inserted, "old", 3)).toEqual({ line: 5, selected: { side: "new", start: 5, end: 5 } });
});
