import { expect } from "nsh/test";
import { changedLines } from "./diff";
import { test } from "../testing/testing";

const text = (...lines: string[]) => lines.join("\n") + "\n";

test("changedLines gives nothing for the same text", async () => {
  expect(await changedLines(text("a", "b"), text("a", "b"))).toEqual([]);
});

test("changedLines marks a changed line", async () => {
  expect(await changedLines(text("a", "b", "c"), text("a", "B", "c"))).toEqual([{ from: 1, to: 2 }]);
});

test("changedLines marks inserted lines in the new text", async () => {
  expect(await changedLines(text("a", "b"), text("x", "y", "a", "b", "z"))).toEqual([
    { from: 0, to: 2 },
    { from: 4, to: 5 },
  ]);
});

test("changedLines marks where lines were deleted with an empty range", async () => {
  expect(await changedLines(text("a", "b", "c", "d"), text("a", "d"))).toEqual([{ from: 1, to: 1 }]);
});

test("changedLines keeps far-apart changes apart", async () => {
  const old = Array.from({ length: 100 }, (_, i) => `line ${i}`);
  const next = [...old];
  next[10] = "ten";
  next[90] = "ninety";
  next.splice(50, 1);
  expect(await changedLines(old.join("\n"), next.join("\n"))).toEqual([
    { from: 10, to: 11 },
    { from: 50, to: 50 },
    { from: 89, to: 90 },
  ]);
});

test("changedLines marks the whole changed middle past its edit limit", async () => {
  expect(await changedLines(text("a", "b", "c", "z"), text("a", "x", "y", "z"), 1)).toEqual([{ from: 1, to: 3 }]);
});

test("a 26,000-line file's changes are found in under 100 ms", async () => {
  const oldLines = Array.from({ length: 26_000 }, (_, i) => `  pub fn feature_${i}(value: usize) -> usize { value + ${i} }`);
  const next = [...oldLines];
  next[100] = "changed";
  next.splice(13_000, 3);
  next.splice(20_000, 0, "inserted a", "inserted b");
  const started = performance.now();
  const changes = await changedLines(oldLines.join("\n"), next.join("\n"));
  const elapsed = performance.now() - started;
  console.log(`changedLines: 26,000 lines in ${elapsed.toFixed(1)} ms`);
  expect(changes.length).toBe(3);
  expect(elapsed).toBeLessThan(100);
});
