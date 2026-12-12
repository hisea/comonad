import { expect } from "nsh/test";
import { markdownBlocks, splitBlocks } from "./mdBlocks";
import { test } from "../testing/testing";

const text = (...lines: string[]) => lines.join("\n") + "\n";

test("splitBlocks splits at blank lines and keeps a fenced code block whole", () => {
  const md = text("# Title", "", "One", "two", "", "```rust", "fn a() {}", "", "fn b() {}", "```", "", "- x", "- y");
  expect(splitBlocks(md)).toEqual([
    { from: 0, to: 1 },
    { from: 2, to: 4 },
    { from: 5, to: 10 },
    { from: 11, to: 13 },
  ]);
});

test("markdownBlocks marks the blocks a change touched", async () => {
  const before = text("# Title", "", "Kept.", "", "Old words.", "", "End.");
  const after = text("# Title", "", "Kept.", "", "New words.", "", "End.");
  const blocks = await markdownBlocks(before, after);
  expect(blocks.map((b) => b.text)).toEqual(["# Title", "Kept.", "New words.", "End."]);
  expect(blocks.map((b) => b.changed)).toEqual([false, false, true, false]);
});

test("markdownBlocks marks a block that lost lines, and the next one after a block removed", async () => {
  const lostLine = await markdownBlocks(text("A", "", "b1", "b2", "", "C"), text("A", "", "b1", "", "C"));
  expect(lostLine.map((b) => b.changed)).toEqual([false, true, false]);
  const lostBlock = await markdownBlocks(text("A", "", "B", "", "C"), text("A", "", "C"));
  expect(lostBlock.map((b) => b.changed)).toEqual([false, true]);
});

test("markdownBlocks marks nothing when nothing changed, and everything in a new file", async () => {
  const md = text("A", "", "B");
  expect((await markdownBlocks(md, md)).some((b) => b.changed)).toBe(false);
  expect((await markdownBlocks("", md)).every((b) => b.changed)).toBe(true);
});
