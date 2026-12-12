import { expect } from "nsh/test";
import { compileQuery, EMPTY_QUERY, findMatches, firstFrom, lineOf, lineStarts, matchCount, selectionQuery } from "./find";
import { test } from "../testing/testing";

const q = (text: string, more: Partial<typeof EMPTY_QUERY> = {}) => ({ ...EMPTY_QUERY, text, ...more });

function all(text: string, query: ReturnType<typeof q>): string[] {
  const re = compileQuery(query);
  if (!(re instanceof RegExp)) throw new Error("not a regex");
  return findMatches(text, re).map((m) => text.slice(m.start, m.end));
}

test("plain text, any case unless asked; regex characters are themselves", () => {
  expect(all("Greet greet GREET", q("greet"))).toEqual(["Greet", "greet", "GREET"]);
  expect(all("Greet greet GREET", q("greet", { caseSensitive: true }))).toEqual(["greet"]);
  expect(all("a.b axb (a.b)", q("a.b"))).toEqual(["a.b", "a.b"]);
  expect(compileQuery(q(""))).toBe(null);
});

test("whole words: letters, digits and _ are a word's, in any script", () => {
  expect(all("gree greet gree_t gree.", q("gree", { wholeWord: true }))).toEqual(["gree", "gree"]);
  expect(all("café cafés", q("café", { wholeWord: true }))).toEqual(["café"]);
  expect(all("a.b xa.b", q("a.b", { wholeWord: true }))).toEqual(["a.b"]);
});

test("regex: matches as written; an invalid one is an error, not a throw; empty matches are skipped", () => {
  expect(all("greet(name) gr8et(x)", q("gr.et\\(", { regex: true }))).toEqual(["greet(", "gr8et("]);
  const bad = compileQuery(q("(", { regex: true }));
  expect(bad instanceof RegExp).toBe(false);
  expect(typeof (bad as { error: string }).error).toBe("string");
  expect(all("aaa b", q("a*", { regex: true }))).toEqual(["aaa"]);
  expect(all("x😀y", q("^|y", { regex: true }))).toEqual(["y"]);
});

test("at most the limit is found", () => {
  const re = compileQuery(q("a"));
  expect(findMatches("a".repeat(50), re as RegExp, 7).length).toBe(7);
});

test("the count", () => {
  expect(matchCount(null, "x")).toBe("");
  expect(matchCount({ count: 3, current: null }, "")).toBe("");
  expect(matchCount({ count: 0, current: null }, "x")).toBe("No matches");
  expect(matchCount({ count: 17, current: null }, "x")).toBe("17 matches");
  expect(matchCount({ count: 17, current: 2 }, "x")).toBe("3 of 17");
  expect(matchCount({ count: 10_000, current: 0 }, "x")).toBe("1 of 10,000+");
  expect(matchCount({ count: 0, current: null, error: "bad" }, "x")).toBe("Invalid regex");
});

test("the first match from a place wraps around; lines of offsets", () => {
  const at = [2, 5, 9];
  expect(firstFrom(at, 0, (x) => x)).toBe(0);
  expect(firstFrom(at, 5, (x) => x)).toBe(1);
  expect(firstFrom(at, 6, (x) => x)).toBe(2);
  expect(firstFrom(at, 10, (x) => x)).toBe(0);
  expect(firstFrom([], 0, (x: number) => x)).toBe(null);
  const starts = lineStarts("ab\ncd\n\nef");
  expect(starts).toEqual([0, 3, 6, 7]);
  expect([0, 2, 3, 6, 7, 8].map((o) => lineOf(starts, o))).toEqual([0, 0, 1, 2, 3, 3]);
});

test("a selection is a query when it is one line", () => {
  expect(selectionQuery("greet")).toBe("greet");
  expect(selectionQuery("greet\n")).toBe("greet");
  expect(selectionQuery("a\nb")).toBe(null);
  expect(selectionQuery("")).toBe(null);
  expect(selectionQuery(null)).toBe(null);
});
