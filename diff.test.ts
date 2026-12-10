import { expect, test } from "nsh/test";
import { changedLines } from "./diff";

const text = (...lines: string[]) => lines.join("\n") + "\n";

test("changedLines gives nothing for the same text", () => {
  expect(changedLines(text("a", "b"), text("a", "b"))).toEqual([]);
});

test("changedLines marks a changed line", () => {
  expect(changedLines(text("a", "b", "c"), text("a", "B", "c"))).toEqual([{ from: 1, to: 2 }]);
});

test("changedLines marks inserted lines in the new text", () => {
  expect(changedLines(text("a", "b"), text("x", "y", "a", "b", "z"))).toEqual([
    { from: 0, to: 2 },
    { from: 4, to: 5 },
  ]);
});

test("changedLines marks where lines were deleted with an empty range", () => {
  expect(changedLines(text("a", "b", "c", "d"), text("a", "d"))).toEqual([{ from: 1, to: 1 }]);
});

test("changedLines keeps far-apart changes apart", () => {
  const old = Array.from({ length: 100 }, (_, i) => `line ${i}`);
  const next = [...old];
  next[10] = "ten";
  next[90] = "ninety";
  next.splice(50, 1);
  expect(changedLines(old.join("\n"), next.join("\n"))).toEqual([
    { from: 10, to: 11 },
    { from: 50, to: 50 },
    { from: 89, to: 90 },
  ]);
});

test("changedLines marks the whole changed middle past its edit limit", () => {
  expect(changedLines(text("a", "b", "c", "z"), text("a", "x", "y", "z"), 1)).toEqual([{ from: 1, to: 3 }]);
});
