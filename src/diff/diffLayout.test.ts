import { expect } from "nsh/test";
import type { DiffAnnotation, DiffHunk } from "nsh/base";
import { blockAt, buildRowTable, removedRows, topLineAt, visibleRows } from "./diffLayout";
import { collapsedRegions, foldRanges } from "./diffRows";
import { test } from "../testing/testing";

const hunk = (index: number, oldStart: number, oldLines: number, newStart: number, newLines: number): DiffHunk => ({
  index,
  oldStart,
  oldLines,
  newStart,
  newLines,
  file: 0,
});

test("a row table numbers context on both sides, added only new and removed only old", () => {
  const hunks = [hunk(0, 1, 2, 1, 1)];
  const table = buildRowTable({
    side: "new",
    lines: 4,
    empty: false,
    folds: [],
    regions: [],
    blocks: [removedRows(hunks[0], [], () => 0, 10, 4)],
    lineHeight: 10,
    numbers: (line) => {
      const old = line === 0 ? 0 : line === 3 ? 3 : null;
      return { oldNumber: old === null ? null : old + 1, newNumber: line + 1 };
    },
  });
  expect(table.rows.map((r) => [r.kind, r.line, r.oldNumber, r.newNumber, r.top])).toEqual([
    ["line", 0, 1, 1, 0],
    ["removed", 1, 2, null, 10],
    ["removed", 2, 3, null, 20],
    ["line", 1, null, 2, 30],
    ["line", 2, null, 3, 40],
    ["line", 3, 4, 4, 50],
  ]);
  expect(table.height).toBe(60);
});

test("a separator replaces the region's first row and its fold hides the rest", () => {
  const hunks = [hunk(0, 30, 1, 30, 1)];
  const regions = collapsedRegions(hunks, "new", 100);
  const folds = foldRanges(hunks, "new", 100);
  const table = buildRowTable({
    side: "new",
    lines: 100,
    empty: false,
    folds,
    regions,
    blocks: [],
    lineHeight: 20,
    numbers: (line) => ({ oldNumber: line + 1, newNumber: line + 1 }),
  });
  const separators = table.rows.filter((r) => r.kind === "separator");
  expect(separators.map((r) => [r.line, r.region?.gap])).toEqual(regions.map((r) => [r.start, r.gap]));
  // The first region's lines are folded away; its first row carries the separator.
  expect(table.rows.some((r) => r.kind === "line" && r.line === 1)).toBe(false);
  expect(table.rows.some((r) => r.kind === "line" && r.line === regions[0].end + 1)).toBe(true);
  // Expanding the gap puts its lines back and removes its separator.
  const shown = new Map([[0, { up: Infinity, down: Infinity }]]);
  const expanded = collapsedRegions(hunks, "new", 100, shown);
  const expandedTable = buildRowTable({
    side: "new",
    lines: 100,
    empty: false,
    folds: foldRanges(hunks, "new", 100, shown),
    regions: expanded,
    blocks: [],
    lineHeight: 20,
    numbers: (line) => ({ oldNumber: line + 1, newNumber: line + 1 }),
  });
  expect(expandedTable.rows.some((r) => r.kind === "separator" && r.region?.gap === 0)).toBe(false);
  expect(expandedTable.rows.some((r) => r.kind === "line" && r.line === 1)).toBe(true);
});

test("removed rows and their annotations fill a block above the next new line", () => {
  const annotations: DiffAnnotation[] = [
    { id: "a", side: "old", line: 1, kind: "comment", comment: "x", created: 0 } as unknown as DiffAnnotation,
  ];
  const block = removedRows(hunk(0, 1, 3, 4, 1), annotations, () => 25, 10, 8);
  expect(block).toMatchObject({ line: 4, placement: "above", height: 55 });
  expect(block.rows?.map((r) => [r.line, r.offset, r.height])).toEqual([
    [1, 0, 10],
    [2, 35, 10],
    [3, 45, 10],
  ]);
  expect(blockAt(8, 8)).toEqual({ line: 7, placement: "below" });
});

test("the line at the top of a 20,000-row removed block is found without scanning it", () => {
  const table = buildRowTable({
    side: "new",
    lines: 21_000,
    empty: false,
    folds: [],
    regions: [],
    blocks: [removedRows(hunk(0, 0, 20_000, 1_000, 1_000), [], () => 0, 10, 21_000)],
    lineHeight: 10,
    numbers: (line) => ({ oldNumber: null, newNumber: line + 1 }),
  });
  const removed = table.rows.filter((row) => row.removed);
  expect(removed.length).toBe(20_000);

  let elapsed = Infinity;
  for (let attempt = 0; attempt < 5; attempt++) {
    const started = performance.now();
    for (let i = 0; i < 2_000; i++) {
      const row = removed[(i * 7_919) % removed.length];
      expect(topLineAt(table, row.top)).toBe(1_000);
    }
    elapsed = Math.min(elapsed, performance.now() - started);
    if (elapsed < 100) break;
  }
  console.log(`diff topLineAt: 2000 calls inside a 20,000-row removed block in ${elapsed.toFixed(1)} ms (best of 5)`);
  expect([elapsed < 100]).toEqual([true]);
});

test("visible rows come from a binary search, not the whole table", () => {
  const table = buildRowTable({
    side: "new",
    lines: 10,
    empty: false,
    folds: [],
    regions: [],
    blocks: [],
    lineHeight: 10,
    numbers: (line) => ({ oldNumber: null, newNumber: line + 1 }),
  });
  expect(visibleRows(table, 35, 55).map((r) => r.line)).toEqual([3, 4, 5]);
  expect(visibleRows(table, 35, 55, 10).map((r) => r.line)).toEqual([2, 3, 4, 5, 6]);
  expect(visibleRows(table, 1000, 1200)).toEqual([]);
  expect(topLineAt(table, 35)).toBe(3);
  // Past the end, where the editor can scroll with its last screen of room.
  expect(topLineAt(table, 1000)).toBe(9);
});
