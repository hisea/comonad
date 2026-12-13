import { expect } from "nsh/test";
import {
  cellColumn,
  continueList,
  formatTable,
  indentListLine,
  inList,
  linkMarkdown,
  listItem,
  looksLikeUrl,
  makeTask,
  setTaskChecked,
  tableAt,
  tableTab,
  toggleTask,
  wrapSelection,
} from "./editing";
import { splitMarkdown, splitMarkdownIncremental } from "./blocks";
import { test, median, expectWithinBudget } from "../testing/testing";

test("Return continues a bullet, a numbered item and a task with an unchecked box", () => {
  expect(continueList("- one", "  ")?.text).toBe("- ");
  expect(continueList("  * two", "  ")?.text).toBe("  * ");
  expect(continueList("1. first", "  ")?.text).toBe("2. ");
  expect(continueList("9) ninth", "  ")?.text).toBe("10) ");
  expect(continueList("- [x] done", "  ")?.text).toBe("- [ ] ");
  expect(continueList("  - [ ] / partial", "  ")?.text).toBe("  - [ ] ");
  // Not a list item: the editor's own Return.
  expect(continueList("plain text", "  ")).toBe(null);
  expect(continueList("---", "  ")).toBe(null);
});

test("Return on an empty item ends the list, outdenting one level", () => {
  expect(continueList("-", "  ")).toEqual({ text: "", ended: true });
  expect(continueList("  -   ", "  ")).toEqual({ text: "", ended: true });
  expect(continueList("    - ", "  ")).toEqual({ text: "  ", ended: true });
  // An empty task item ends it too: its box is not content.
  expect(continueList("- [ ]", "  ")).toEqual({ text: "", ended: true });
});

test("Tab and Shift+Tab indent and outdent by the file's unit", () => {
  expect(indentListLine("- item", 1, "  ")).toBe("  - item");
  expect(indentListLine("    - item", -1, "  ")).toBe("  - item");
  expect(indentListLine("\t- item", -1, "  ")).toBe("- item");
  expect(indentListLine("text", -1, "  ")).toBe(null);
  expect(indentListLine("", 1, "  ")).toBe(null);
});

test("wrapping and links put the markup around the selected text", () => {
  expect(wrapSelection("bold", "**", "**")).toBe("**bold**");
  expect(wrapSelection("code", "`", "`")).toBe("`code`");
  expect(wrapSelection("gone", "~~", "~~")).toBe("~~gone~~");
  expect(linkMarkdown("the guide", "https://example.com/a b")).toBe("[the guide](https://example.com/a b)");
});

test("only addresses a paste can make a link", () => {
  expect(looksLikeUrl("https://example.com")).toBe(true);
  expect(looksLikeUrl("http://example.com/x?y=1")).toBe(true);
  expect(looksLikeUrl("www.example.com")).toBe(true);
  expect(looksLikeUrl("example.com/path")).toBe(true);
  expect(looksLikeUrl("mailto:a@example.com")).toBe(true);
  expect(looksLikeUrl("not a url")).toBe(false);
  expect(looksLikeUrl("")).toBe(false);
});

test("a task's box toggles, and text becomes a task", () => {
  expect(toggleTask("- [ ] one")).toBe("- [x] one");
  expect(toggleTask("- [x] one")).toBe("- [ ] one");
  expect(toggleTask("- [X] one")).toBe("- [ ] one");
  expect(toggleTask("- [ ] / partial")).toBe("- [x] / partial");
  expect(toggleTask("not a task")).toBe(null);
  expect(setTaskChecked("- [ ] one", true)).toBe("- [x] one");
  expect(setTaskChecked("- [x] one", false)).toBe("- [ ] one");
  expect(makeTask("- one")).toBe("- [ ] one");
  expect(makeTask("  * one")).toBe("  * [ ] one");
  expect(makeTask("text")).toBe("- [ ] text");
});

const TABLE = [
  "| Name | Value |",
  "| --- | ---: |",
  "| a | 1 |",
  "| longer | 22 |",
];

test("a table is found from any of its rows", () => {
  expect(tableAt(TABLE, 0)).toEqual({ start: 0, end: 3 });
  expect(tableAt(TABLE, 2)).toEqual({ start: 0, end: 3 });
  expect(tableAt(["text", "| a | b |", "| - | - |", "| c | d |", ""], 3)).toEqual({ start: 1, end: 3 });
  expect(tableAt(TABLE, 9)).toBe(null);
  expect(tableAt(["no table"], 0)).toBe(null);
});

test("formatting aligns every column and keeps the alignment row", () => {
  expect(formatTable(TABLE, 0, 3)).toEqual([
    "| Name   | Value |",
    "| ------ | ----: |",
    "| a      |     1 |",
    "| longer |    22 |",
  ]);
});

test("Tab moves to the next cell, adds a row after the last, and Shift+Tab goes back", () => {
  const lines = ["| Name | Value |", "| --- | --- |", "| a | 1 |"];
  const next = tableTab(lines, 2, 2, false)!;
  expect(next.line).toBe(2);
  // The formatted cell: "| a     | 1     |", the second cell starts after "| a     | ".
  expect(next.column).toBe(cellColumn(next.lines[1], 1));
  const end = tableTab(lines, 2, next.lines[1].length - 2, false)!;
  expect(end.line).toBe(3);
  expect(end.lines[3].split("|").length - 2).toBe(2);
  expect(end.lines[3]).toContain("|");
  const back = tableTab(lines, 2, 9, true)!;
  expect(back.line).toBe(2);
  expect(back.column).toBe(cellColumn(back.lines[1], 0));
  expect(tableTab(["plain"], 0, 0, false)).toBe(null);
});

test("the incremental split matches a full split through edits", () => {  const lines = Array.from({ length: 60 }, (_, i) =>
    i % 4 === 0 ? `## Heading ${i}` : i % 4 === 1 ? `Paragraph ${i} with some text.` : i % 4 === 2 ? "" : `- item ${i}`,
  );
  let text = lines.join("\n");
  let state = splitMarkdownIncremental(null, text);
  const same = () => {
    const full = splitMarkdown(state.text);
    expect(state.blocks.map((b) => [b.kind, b.startLine, b.endLine, b.source, b.key])).toEqual(
      full.map((b) => [b.kind, b.startLine, b.endLine, b.source, b.key]),
    );
  };
  same();
  const edits: [number, string][] = [
    [1, "Paragraph 1, edited."],
    [2, "## Not blank"],
    [5, "- [ ] a task"],
    [8, "```"],
    [9, "code"],
    [12, ""],
    [13, "after"],
    [20, "| a | b |"],
    [21, "| - | - |"],
    [55, "more text"],
    [0, "# New first"],
  ];
  let next = [...lines];
  for (const [at, value] of edits) {
    next = [...next.slice(0, at), value, ...next.slice(at + 1)];
    state = splitMarkdownIncremental(state, next.join("\n"));
    same();
  }
  // Lines added and removed shift the blocks after them.
  const added = ["A new line", ...next];
  state = splitMarkdownIncremental(state, added.join("\n"));
  same();
  const removed = next.filter((_, i) => i !== 6 && i !== 7);
  state = splitMarkdownIncremental(state, removed.join("\n"));
  same();
});

test("a keystroke in a 26,000-line note splits only around it, under 20 ms", () => {
  const lines: string[] = [];
  for (let i = 0; i < 6500; i++) lines.push(`## Section ${i}`, "", `A paragraph of section ${i}.`, "");
  const text = `${lines.join("\n")}\nThe end line.`;
  let state = splitMarkdownIncremental(null, text);
  const times: number[] = [];
  let typed = "";
  // The first keystroke warms the splitter up and is not counted.
  state = splitMarkdownIncremental(state, `${text}0`);
  for (const mark of ["1", "2", "3", "4", "5"]) {
    typed += mark;
    const started = performance.now();
    state = splitMarkdownIncremental(state, `${text}${typed}`);
    times.push(performance.now() - started);
  }
  console.log(`incremental split: ${times.map((t) => t.toFixed(1)).join("/")} ms at 26,000 lines`);
  expect(state.blocks.some((block) => block.source.endsWith("The end line.12345"))).toBe(true);
  // The preview's own split work: the rest of a keystroke's budget is the
  // editor and the list (the timing test in Split.test.tsx holds 150 ms).
  expectWithinBudget("incremental split per keystroke (median)", median(times), 20);
});

test("a list's lines are its items and what is indented under them", () => {
  const lines = ["- item", "  more", "", "  and more", "prose", "  indented prose", "1. one", "| a |"];
  expect(lines.map((_, i) => inList(lines, i))).toEqual([true, true, false, true, false, false, true, false]);
});
