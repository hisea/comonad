import { expect } from "nsh/test";
import { anchor, anchorAll } from "./anchor";
import { type Content, type Range, createAnnotation, createRemovedComment } from "./model";
import { test, bestOf, expectWithinBudget } from "../testing/testing";

const FILE = [
  "use std::fmt;", // 0
  "",
  "pub fn parse(input: &str) -> Result<u32, Error> {", // 2
  "    let n = input.trim().parse()?;",
  "    Ok(n)",
  "}",
  "",
  "pub fn render(n: u32) -> String {", // 7
  "    format!(\"{n}\")",
  "}",
  "",
].join("\n");

const comment: Content = { kind: "comment", text: "Why trim here?" };

function at(startLine: number, startColumn: number, endLine: number, endColumn: number): Range {
  return { start: { line: startLine, column: startColumn }, end: { line: endLine, column: endColumn } };
}

function make(range: Range, content: Content = comment, text = FILE) {
  return createAnnotation({ path: "src/lib.rs", text, range, content, id: "a1", now: new Date(0) });
}

test("createAnnotation records the quote and up to 32 characters of context", () => {
  const a = make(at(3, 12, 3, 24));
  expect(a.quote).toBe("input.trim()");
  expect(a.before).toBe("esult<u32, Error> {\n    let n = ");
  expect(a.before.length).toBe(32);
  expect(a.after).toBe(".parse()?;\n    Ok(n)\n}\n\npub fn r");
  expect(a.after.length).toBe(32);
  expect(a.status).toBe("pending");
  expect(a.createdAt).toBe("1970-01-01T00:00:00.000Z");
});

test("createAnnotation orders a backwards range and clamps it to the text", () => {
  const a = make(at(4, 99, 3, 4));
  expect(a.range).toEqual(at(3, 4, 4, 9));
  expect(a.quote).toBe("let n = input.trim().parse()?;\n    Ok(n)");
});

test("an unchanged file gives back the same annotation", () => {
  const a = make(at(3, 12, 3, 24));
  const r = anchor(a, FILE);
  expect(r.stale).toBe(false);
  expect(r.annotation).toBe(a);
});

test("lines inserted above move the annotation down", () => {
  const a = make(at(3, 12, 3, 24));
  const r = anchor(a, "// one\n// two\n// three\n" + FILE);
  expect(r.stale).toBe(false);
  expect(r.annotation.range).toEqual(at(6, 12, 6, 24));
  expect(r.annotation.quote).toBe("input.trim()");
});

test("a multi-line range moves with its lines", () => {
  const a = make(at(7, 0, 10, 0), { kind: "deletion" });
  const r = anchor(a, FILE.replace("use std::fmt;\n", ""));
  expect(r.stale).toBe(false);
  expect(r.annotation.range).toEqual(at(6, 0, 9, 0));
});

test("an annotation whose quote was removed is stale and keeps its place", () => {
  const a = make(at(3, 12, 3, 24));
  const r = anchor(a, FILE.replace("input.trim()", "input"));
  expect(r.stale).toBe(true);
  expect(r.annotation).toBe(a);
});

test("an edit inside the range makes the annotation stale", () => {
  const a = make(at(2, 0, 5, 1));
  const r = anchor(a, FILE.replace("Ok(n)", "Ok(n + 1)"));
  expect(r.stale).toBe(true);
  expect(r.annotation.range).toEqual(at(2, 0, 5, 1));
});

test("a stale annotation is found again when its quote comes back", () => {
  const a = make(at(3, 12, 3, 24));
  const gone = anchor(a, FILE.replace("input.trim()", "input"));
  const back = anchor(gone.annotation, "\n" + FILE);
  expect(back.stale).toBe(false);
  expect(back.annotation.range).toEqual(at(4, 12, 4, 24));
});

test("an edit next to the quote changes the context but keeps the annotation", () => {
  const a = make(at(3, 12, 3, 24));
  const r = anchor(a, FILE.replace("let n = ", "let value = "));
  expect(r.stale).toBe(false);
  expect(r.annotation.range).toEqual(at(3, 16, 3, 28));
  expect(r.annotation.before.endsWith("let value = ")).toBe(true);
});

test("a second copy of the quote elsewhere does not take the annotation: context decides", () => {
  const a = make(at(4, 4, 4, 9)); // "Ok(n)" in parse
  // A copy of the quote near the top, in other surroundings.
  const text = FILE.replace("use std::fmt;\n", "use std::fmt;\n\nfn first() -> Result<u32, ()> { Ok(n) }\n");
  const r = anchor(a, text);
  expect(r.stale).toBe(false);
  expect(r.annotation.range).toEqual(at(6, 4, 6, 9));
});

test("a second copy with the same context: the one nearest the old place wins", () => {
  const block = "fn f() {\n    todo!()\n}\n";
  const text = block + "\n" + block + "\n" + block;
  const a = make(at(5, 4, 5, 11), comment, text); // the middle copy's "todo!()"
  expect(a.quote).toBe("todo!()");
  // The same text with a copy added at the top: the old place (line 5) now
  // holds the second copy, and lines 1, 5, 9 and 13 all have the quote.
  const r = anchor(a, block + "\n" + text);
  expect(r.stale).toBe(false);
  expect(r.annotation.range.start.line).toBe(5);
});

test("an insertion at a position follows its context", () => {
  const point = at(4, 9, 4, 9); // the end of "    Ok(n)"
  const a = make(point, { kind: "insertion", text: " // the parsed value" });
  expect(a.quote).toBe("");
  const r = anchor(a, "// header\n" + FILE);
  expect(r.stale).toBe(false);
  expect(r.annotation.range).toEqual(at(5, 9, 5, 9));
});

test("an insertion at a position survives an edit that leaves part of its context", () => {
  const a = make(at(4, 9, 4, 9), { kind: "insertion", text: "?" });
  const r = anchor(a, FILE.replace("let n = input.trim().parse()?;", "let n = input.parse()?;"));
  expect(r.stale).toBe(false);
  expect(r.annotation.range).toEqual(at(4, 9, 4, 9));
});

test("an insertion at a position is stale when its surroundings are gone", () => {
  const a = make(at(4, 9, 4, 9), { kind: "insertion", text: "?" });
  const r = anchor(a, "something else entirely\n");
  expect(r.stale).toBe(true);
});

test("anchorAll anchors each annotation", async () => {
  const kept = make(at(8, 4, 8, 19));
  const lost = { ...make(at(3, 12, 3, 24)), id: "a2" };
  const results = await anchorAll([kept, lost], FILE.replace("input.trim()", "input"));
  expect(results.map((r) => r.stale)).toEqual([false, true]);
});

test("100 annotations are re-anchored in a 26,000-line file in under 100 ms", async () => {
  const lines = Array.from({ length: 26_000 }, (_, i) => `  pub fn feature_${i}(value: usize) -> usize { value + ${i} }`);
  const text = lines.join("\n");
  const annotations = Array.from({ length: 100 }, (_, i) =>
    createAnnotation({
      path: "big.rs",
      text,
      id: `a${i}`,
      now: new Date(0),
      range: { start: { line: i * 250 + 10, column: 2 }, end: { line: i * 250 + 10, column: 20 } },
      content: { kind: "comment", text: "note" },
    }),
  );
  const next = text + "\nextra\n";
  const { ms, result: found } = await bestOf(() => anchorAll(annotations, next), { within: 100 });
  expect(found.every((r) => !r.stale)).toBe(true);
  expectWithinBudget("anchorAll: 100 annotations in 26,000 lines", ms, 100);
});

test("an insertion and a removed comment with non-ASCII context do not panic when the full context is gone", async () => {
  const original = "é".repeat(40);
  const changed = "é".repeat(39) + "à";
  const at = { line: 0, column: original.length };
  const insertion = createAnnotation({
    path: "x.md",
    text: original,
    range: { start: at, end: at },
    content: { kind: "insertion", text: "?" },
    id: "i",
    now: new Date(0),
  });
  const removed = createRemovedComment({
    path: "x.md",
    text: original,
    at,
    removed: "old",
    comment: "?",
    id: "r",
    now: new Date(0),
  });
  const found = await anchorAll([insertion, removed], changed);
  expect(found.length).toBe(2);
});

// Made on a file with no text (a comment on the removed lines of a deleted
// file, an insertion into an empty one): no context at all. Looking for that
// empty context once looped without end, filling the memory. Text written there
// since is not what was annotated: nothing says the annotation belongs in it.
test("an annotation made in an empty text is found in an empty one only, and stale once there is text", async () => {
  const at = { line: 0, column: 0 };
  const removed = createRemovedComment({ path: "gone.md", text: "", at, removed: "| a | b |\n", comment: "why?", id: "r", now: new Date(0) });
  const insertion = createAnnotation({
    path: "gone.md",
    text: "",
    range: { start: at, end: at },
    content: { kind: "insertion", text: "x" },
    id: "i",
    now: new Date(0),
  });
  for (const [text, stale] of [["", false], ["written since\nand more\n", true]] as const) {
    for (const a of [removed, insertion]) {
      const found = anchor(a, text);
      expect(found.stale).toBe(stale);
      // Stale or not, nothing of the new text is taken as its context.
      expect(found.annotation).toEqual(a);
    }
    const found = await anchorAll([removed, insertion], text);
    expect(found.map((r) => r.stale)).toEqual([stale, stale]);
    expect(found.map((r) => r.annotation)).toEqual([removed, insertion]);
  }
});
