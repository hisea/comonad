import { expect, test } from "nsh/test";
import fs from "fs/promises";
import { MARKDOWN_FIXTURE } from "../testing";
import { blockAtLine, followBlock, type MdBlock, splitMarkdown, sourceLines } from "./blocks";

/** Each block as `kind start-end` (source lines from 0, inclusive). */
function spans(md: string): string[] {
  return splitMarkdown(md).map((b) => `${b.kind} ${b.startLine}-${b.endLine}`);
}

const md = (...lines: string[]) => lines.join("\n");

test("headings, paragraphs and rules, with the blank lines between them in no block", () => {
  const text = md("# Title", "", "First line", "second line.", "", "---", "", "## Next", "Right after.");
  expect(spans(text)).toEqual(["heading 0-0", "paragraph 2-3", "rule 5-5", "heading 7-7", "paragraph 8-8"]);
  const blocks = splitMarkdown(text);
  expect(blocks[1].source).toBe("First line\nsecond line.");
});

test("setext headings take their underline; a rule after a blank line stays a rule", () => {
  expect(spans(md("Title", "=====", "", "Sub", "title", "---", "", "---"))).toEqual([
    "heading 0-1",
    "heading 3-5",
    "rule 7-7",
  ]);
  // `- - -` is a rule, not an underline: it ends the paragraph.
  expect(spans(md("Text", "- - -"))).toEqual(["paragraph 0-0", "rule 1-1"]);
  // `***` and `___` are rules.
  expect(spans(md("***", "___"))).toEqual(["rule 0-0", "rule 1-1"]);
});

test("ATX headings need a space after the hashes", () => {
  expect(spans(md("#hashtag", "#", "####### seven"))).toEqual(["paragraph 0-0", "heading 1-1", "paragraph 2-2"]);
});

test("a heading or a fence ends a paragraph without a blank line", () => {
  expect(spans(md("Text", "# Heading", "More", "```", "code", "```"))).toEqual([
    "paragraph 0-0",
    "heading 1-1",
    "paragraph 2-2",
    "code 3-5",
  ]);
});

test("fenced code keeps blank lines and Markdown-looking lines; longer or other fences do not close it", () => {
  const text = md("```md", "# not a heading", "", "- not a list", "``", "~~~", "``` not a close", "```", "after");
  expect(spans(text)).toEqual(["code 0-7", "paragraph 8-8"]);
  expect(spans(md("````", "```", "````"))).toEqual(["code 0-2"]);
  // A longer closing fence closes.
  expect(spans(md("```", "a", "`````", "b"))).toEqual(["code 0-2", "paragraph 3-3"]);
  expect(spans(md("~~~", "```", "~~~", "x"))).toEqual(["code 0-2", "paragraph 3-3"]);
});

test("an unclosed fence runs to the end", () => {
  expect(spans(md("Text", "", "```js", "let a;", "", "# b"))).toEqual(["paragraph 0-0", "code 2-5"]);
});

test("a backtick fence's info string has no backticks", () => {
  expect(spans(md("``` a`b", "text"))).toEqual(["paragraph 0-1"]);
});

test("mermaid fences are code blocks like any other", () => {
  const blocks = splitMarkdown(md("```mermaid", "graph TD", "  A --> B", "```"));
  expect(blocks.map((b) => b.kind)).toEqual(["code"]);
});

test("indented code, not after a paragraph", () => {
  expect(spans(md("    code", "", "    more", "", "Text", "    lazy"))).toEqual(["code 0-2", "paragraph 4-5"]);
});

test("a list runs across blank lines and indented content", () => {
  const text = md(
    "- one",
    "- two",
    "",
    "  still two",
    "",
    "- three",
    "  - nested",
    "    - deeper",
    "",
    "      deeper text",
    "- four",
    "",
    "After the list.",
  );
  expect(spans(text)).toEqual(["list 0-10", "paragraph 12-12"]);
});

test("nested ordered and bullet lists", () => {
  const text = md("1. one", "   - a", "   - b", "2. two", "   1) x", "", "10. ten", "    text", "", "x");
  expect(spans(text)).toEqual(["list 0-7", "paragraph 9-9"]);
});

test("a fence inside a list item keeps its blank lines and list-looking lines", () => {
  const text = md(
    "- item:",
    "",
    "  ```sh",
    "  echo one",
    "",
    "- not an item",
    "  echo two",
    "  ```",
    "- next item",
    "",
    "Paragraph.",
  );
  // `- not an item` is less indented than the item, so CommonMark ends the fence there.
  expect(spans(text)).toEqual(["list 0-8", "paragraph 10-10"]);

  const inside = md("- item:", "", "  ```", "  # code", "", "  - code", "  ```", "", "Paragraph.");
  expect(spans(inside)).toEqual(["list 0-6", "paragraph 8-8"]);
});

test("a fence opened on the item's own line", () => {
  expect(spans(md("- ```", "  code", "", "  more code", "  ```", "", "x"))).toEqual(["list 0-4", "paragraph 6-6"]);
});

test("a list ends at an unindented line after a blank line, and at another bullet kind", () => {
  expect(spans(md("- a", "", "text"))).toEqual(["list 0-0", "paragraph 2-2"]);
  expect(spans(md("- a", "* b", "+ c"))).toEqual(["list 0-0", "list 1-1", "list 2-2"]);
  expect(spans(md("1. a", "2) b"))).toEqual(["list 0-0", "list 1-1"]);
});

test("lazy continuation lines stay in their item", () => {
  expect(spans(md("- a long", "line, lazily", "- b", "# Heading"))).toEqual(["list 0-2", "heading 3-3"]);
  expect(spans(md("> quoted", "lazy", "", "text"))).toEqual(["blockquote 0-1", "paragraph 3-3"]);
});

test("an empty item takes no content after a blank line", () => {
  expect(spans(md("-", "", "  text"))).toEqual(["list 0-0", "paragraph 2-2"]);
  expect(spans(md("-", "  text"))).toEqual(["list 0-1"]);
});

test("only a list starting at 1 ends a paragraph", () => {
  expect(spans(md("The year", "2024. was long"))).toEqual(["paragraph 0-1"]);
  expect(spans(md("Steps:", "1. first"))).toEqual(["paragraph 0-0", "list 1-1"]);
  expect(spans(md("Items:", "- first"))).toEqual(["paragraph 0-0", "list 1-1"]);
});

test("a rule made of list markers is a rule", () => {
  expect(spans(md("- a", "* * *", "- b"))).toEqual(["list 0-0", "rule 1-1", "list 2-2"]);
});

test("tables: a header, a delimiter row of as many cells, and rows until a blank line", () => {
  const text = md("| a | b |", "|---|:-:|", "| 1 | 2 |", "| 3 | 4 |", "", "a | b", "--|--", "1 | 2", "# After");
  expect(spans(text)).toEqual(["table 0-3", "table 5-7", "heading 8-8"]);
  // A cell count that does not match: a paragraph.
  expect(spans(md("| a | b |", "|---|", "| 1 | 2 |"))).toEqual(["paragraph 0-2"]);
  // An escaped pipe is not a cell boundary.
  expect(spans(md("| a \\| b |", "|---|"))).toEqual(["table 0-1"]);
});

test("a table interrupts a paragraph; a dashed line without pipes is a setext underline", () => {
  expect(spans(md("Intro", "| a | b |", "|---|---|", "| 1 | 2 |"))).toEqual(["paragraph 0-0", "table 1-3"]);
  expect(spans(md("a | b", "---"))).toEqual(["heading 0-1"]);
});

test("block quotes, with fences and blank `>` lines inside", () => {
  const text = md("> # Quote", ">", "> ```", "> code", ">", "> ```", "> end", "", "> second");
  expect(spans(text)).toEqual(["blockquote 0-6", "blockquote 8-8"]);
  expect(spans(md("> a", "- b"))).toEqual(["blockquote 0-0", "list 1-1"]);
  expect(spans(md("> [!NOTE]", "> An alert."))).toEqual(["blockquote 0-1"]);
});

test("HTML blocks end at a blank line, or at their end marker", () => {
  const text = md(
    "<div>",
    "*not emphasis*",
    "</div>",
    "",
    "<!-- a comment",
    "",
    "still the comment -->",
    "Text",
    "<pre>",
    "",
    "keep",
    "</pre>",
  );
  expect(spans(text)).toEqual(["html 0-2", "html 4-6", "paragraph 7-7", "html 8-11"]);
  // The line with the end marker ends it.
  expect(spans(md("<!-- one line -->", "text"))).toEqual(["html 0-0", "paragraph 1-1"]);
  expect(spans(md("<details>", "<summary>More</summary>", "", "Hidden text", "", "</details>"))).toEqual([
    "html 0-1",
    "paragraph 3-3",
    "html 5-5",
  ]);
});

test("inline HTML at the start of a line is a paragraph; a lone tag starts a block but does not end a paragraph", () => {
  expect(spans(md("<span>inline</span> text", "more"))).toEqual(["paragraph 0-1"]);
  expect(spans(md("<custom-tag>", "body"))).toEqual(["html 0-1"]);
  expect(spans(md("Text", "<custom-tag>"))).toEqual(["paragraph 0-1"]);
  expect(spans(md("Text", "<div>"))).toEqual(["paragraph 0-0", "html 1-1"]);
});

test("front matter: YAML or TOML, at the very top only", () => {
  expect(spans(md("---", "title: A", "tags: [x]", "---", "", "# A"))).toEqual(["frontMatter 0-3", "heading 5-5"]);
  expect(spans(md("+++", "title = 'A'", "+++", "Text"))).toEqual(["frontMatter 0-2", "paragraph 3-3"]);
  expect(spans(md("---", "a: 1", "...", "Text"))).toEqual(["frontMatter 0-2", "paragraph 3-3"]);
  // Not closed: a rule and text.
  expect(spans(md("---", "title: A"))).toEqual(["rule 0-0", "paragraph 1-1"]);
  // Not at the top: a rule, then a setext heading.
  expect(spans(md("", "---", "a: 1", "---"))).toEqual(["rule 1-1", "heading 2-3"]);
});

test("CRLF and CR line ends count as one line end, and are dropped from the sources", () => {
  const lf = md("---", "a: 1", "---", "# T", "", "- x", "  ```", "  y", "  ```", "", "| a |", "|---|");
  const crlf = lf.replace(/\n/g, "\r\n");
  expect(splitMarkdown(crlf)).toEqual(splitMarkdown(lf));
  expect(splitMarkdown(lf.replace(/\n/g, "\r"))).toEqual(splitMarkdown(lf));
  expect(splitMarkdown(crlf).every((b) => !b.source.includes("\r"))).toBe(true);
  expect(sourceLines("a\r\nb\rc\n")).toEqual(["a", "b", "c", ""]);
});

test("tabs count to the next multiple of 4", () => {
  expect(spans(md("\tcode", "", "-\titem", "\tmore"))).toEqual(["code 0-0", "list 2-3"]);
});

test("empty and blank documents have no blocks", () => {
  expect(splitMarkdown("")).toEqual([]);
  expect(splitMarkdown("\n\n  \n")).toEqual([]);
});

test("keys follow the source, not the place; repeated blocks get a count", () => {
  const a = splitMarkdown(md("# A", "", "Text", "", "Text"));
  const b = splitMarkdown(md("New first", "", "# A", "", "Text", "", "Text"));
  expect(a.map((x) => x.key)).toEqual(b.slice(1).map((x) => x.key));
  expect(new Set(b.map((x) => x.key)).size).toBe(b.length);
  expect(a[1].key).not.toBe(a[2].key);
  // The same text as a different kind is another key.
  const c = splitMarkdown(md("Text", "", "    Text"));
  expect(c[0].key).not.toBe(splitMarkdown("    Text")[0].key);
});

test("every non-blank line is in exactly one block, and blocks are in order", () => {
  const text = md(
    "---",
    "t: 1",
    "---",
    "# H",
    "p",
    "> q",
    "- l",
    "  ```",
    "  c",
    "",
    "  ```",
    "| a |",
    "|---|",
    "<div>",
    "</div>",
    "***",
    "    ind",
  );
  const blocks = splitMarkdown(text);
  const lines = sourceLines(text);
  const covered = new Array(lines.length).fill(0);
  for (const b of blocks) for (let l = b.startLine; l <= b.endLine; l++) covered[l]++;
  lines.forEach((l, k) => expect(covered[k]).toBe(l.trim() === "" && covered[k] === 0 ? 0 : 1));
  for (let k = 1; k < blocks.length; k++) expect(blocks[k].startLine).toBeGreaterThan(blocks[k - 1].endLine);
});

test("followBlock finds an unchanged block by its key, wherever it moved", () => {
  const before = splitMarkdown(md("# A", "", "one", "", "two", "", "three"));
  const after = splitMarkdown(md("new", "", "new too", "", "# A", "", "one", "", "two", "", "three"));
  expect(followBlock(before, after, before[2].key)).toBe(4);
});

test("followBlock finds a changed block after the unchanged one before it, not by its old line", () => {
  const before = splitMarkdown(md("# A", "", "one", "", "two", "", "three", "", "four"));
  // Blocks added above, and the block itself ("two") changed.
  const after = splitMarkdown(
    md("x1", "", "x2", "", "x3", "", "# A", "", "one", "", "two, changed", "", "three", "", "four"),
  );
  expect(followBlock(before, after, before[2].key)).toBe(5);
  expect(after[5].source).toBe("two, changed");
  // Blocks removed above, and it changed.
  const removed = splitMarkdown(md("one", "", "two, changed", "", "three", "", "four"));
  expect(removed[followBlock(before, removed, before[2].key)].source).toBe("two, changed");
});

test("followBlock is not misled by repeated blocks whose counts shift", () => {
  const dup = "| a | b |\n|---|---|";
  // Two copies above the top block, which changes while a third copy is added at the top.
  const before = splitMarkdown(md("Intro", "", dup, "", dup, "", "Top block.", "", "End"));
  const after = splitMarkdown(md(dup, "", "Intro", "", dup, "", dup, "", "Top block, edited.", "", "End"));
  expect(after[followBlock(before, after, before[3].key)].source).toBe("Top block, edited.");

  // A copy added right above the changed block, after the copies.
  const after2 = splitMarkdown(md("Intro", "", dup, "", dup, "", dup, "", "Top block, edited.", "", "End"));
  expect(after2[followBlock(before, after2, before[3].key)].source).toBe("Top block, edited.");

  // The top block is itself one of the copies, unchanged, and a copy is added above all of them.
  const copies = splitMarkdown(md("Intro", "", dup, "", dup, "", "Text"));
  const more = splitMarkdown(md(dup, "", "Intro", "", dup, "", dup, "", "Text"));
  expect(followBlock(copies, more, copies[2].key)).toBe(3);
  expect(followBlock(copies, more, copies[1].key)).toBe(2);
});

/** The 5,000-line fixture, its blocks, and the index of the block whose source starts with `prefix`. */
async function big() {
  const text = await fs.readFile(`${MARKDOWN_FIXTURE}/big.md`, "utf8");
  const blocks = splitMarkdown(text);
  const find = (bs: readonly MdBlock[], prefix: string) => bs.findIndex((b) => b.source.startsWith(prefix));
  return { text, blocks, find };
}

test("followBlock follows a lower block of the 5,000-line fixture when blocks are added or removed above it", async () => {
  const { text, blocks, find } = await big();
  const at = find(blocks, "This section describes step 150 ");
  expect(at).toBeGreaterThan(1000);
  const key = blocks[at].key;

  const added = splitMarkdown(`Added one.\n\nAdded two.\n\n| x |\n|---|\n\n${text}`);
  expect(added[followBlock(blocks, added, key)].source).toBe(blocks[at].source);
  expect(followBlock(blocks, added, key)).toBe(at + 3);

  // Section 1 removed: about 15 blocks fewer above it.
  const cut = text.slice(0, text.indexOf("## Section 1:")) + text.slice(text.indexOf("## Section 2:"));
  const removed = splitMarkdown(cut);
  const i = followBlock(blocks, removed, key);
  expect(removed[i].source).toBe(blocks[at].source);
  expect(i).toBeLessThan(at);
});

test("followBlock follows an edited block far down a 10,000-line file with blocks added above", async () => {
  const { text, find } = await big();
  const doubled = text + "\n" + text.replace(/step (\d+)/g, "stage $1");
  const blocks = splitMarkdown(doubled);
  const at = find(blocks, "This section describes stage 150 ");
  expect(at).toBeGreaterThan(2400);
  const edited = splitMarkdown(
    `Added one.\n\nAdded two.\n\n${doubled.replace("describes stage 150 of", "describes stage 150 (edited) of")}`,
  );
  const i = followBlock(blocks, edited, blocks[at].key);
  expect(edited[i].source).toContain("describes stage 150 (edited) of");
});

test("followBlock follows a lower block of the 5,000-line fixture that is edited, in place or with blocks added above", async () => {
  const { text, blocks, find } = await big();
  const at = find(blocks, "This section describes step 150 ");
  const key = blocks[at].key;
  const edit = (t: string) => t.replace("describes step 150 of the plan", "describes step 150 of the plan (edited)");

  const inPlace = splitMarkdown(edit(text));
  expect(followBlock(blocks, inPlace, key)).toBe(at);

  const both = splitMarkdown(`Added.\n\n${edit(text.slice(text.indexOf("## Section 3:")))}`);
  const i = followBlock(blocks, both, key);
  expect(both[i].source).toContain("describes step 150 of the plan (edited)");
});

test("followBlock follows one of many identical blocks of the 5,000-line fixture", async () => {
  const { text, blocks, find } = await big();
  // The rule closing section 150: one of about 160 identical `---` blocks.
  const at = find(blocks, "## Section 151:") - 1;
  expect(blocks[at].source).toBe("---");
  const key = blocks[at].key;
  const after150 = (bs: readonly MdBlock[], i: number) => bs[i + 1].source.startsWith("## Section 151:");

  // Another rule added at the top: the copies' counts all shift.
  const ruled = splitMarkdown(`---\n\n${text}`);
  const i = followBlock(blocks, ruled, key);
  expect(ruled[i].source).toBe("---");
  expect(after150(ruled, i)).toBe(true);

  // Rules removed above it.
  const fewer = splitMarkdown(text.replace("\n---\n", "\n").replace("\n---\n", "\n"));
  const j = followBlock(blocks, fewer, key);
  expect(fewer[j].source).toBe("---");
  expect(after150(fewer, j)).toBe(true);

  // An edited block next to it, and a rule added above: still the same rule.
  const mixed = splitMarkdown(`---\n\n${text.replace("Then write it down.", "Then write it down, twice.")}`);
  const k = followBlock(blocks, mixed, key);
  expect(after150(mixed, k)).toBe(true);
});

test("followBlock does not take a block with a copy in the common start or end for a sure neighbour", () => {
  // `P` once in the changed middle, but its copy is in the common start.
  const before = splitMarkdown(md("A", "", "P", "", "P", "", "Target", "", "End"));
  const after = splitMarkdown(md("A", "", "P", "", "Target edited", "", "Added", "", "P", "", "End"));
  expect(after[followBlock(before, after, before[3].key)].source).toBe("Target edited");

  // The same with the copy in the common end.
  const before2 = splitMarkdown(md("Start", "", "Target", "", "P", "", "P", "", "Z"));
  const after2 = splitMarkdown(md("Start", "", "P", "", "Added", "", "Target edited", "", "P", "", "Z"));
  expect(after2[followBlock(before2, after2, before2[1].key)].source).toBe("Target edited");
});

test("followBlock finds an edited block whose sure neighbour moved past it", () => {
  // `A` moved after the edited block: the gap after `A` is empty.
  const before = splitMarkdown(md("A", "", "Target", "", "End"));
  const after = splitMarkdown(md("Target edited", "", "A", "", "End"));
  expect(after[followBlock(before, after, before[1].key)].source).toBe("Target edited");

  // The mirror: the neighbour after it moved before it.
  const before2 = splitMarkdown(md("Start", "", "Target", "", "B"));
  const after2 = splitMarkdown(md("Start", "", "B", "", "Target edited"));
  expect(after2[followBlock(before2, after2, before2[1].key)].source).toBe("Target edited");

  // A new block with nothing in common is not taken for it: as far in as it was.
  const before3 = splitMarkdown(md("A", "", "Target", "", "End"));
  const after3 = splitMarkdown(md("zzz", "", "A", "", "End"));
  expect(followBlock(before3, after3, before3[1].key)).toBe(2);
});

test("followBlock uses the unchanged block after it when none before it is left", () => {
  const before = splitMarkdown(md("a", "", "b", "", "c"));
  const after = splitMarkdown(md("a2", "", "b2", "", "c"));
  expect(after[followBlock(before, after, before[1].key)].source).toBe("b2");
  // Nothing is left: about as far down as it was; unknown keys and empty files give -1.
  const all = splitMarkdown(md("p", "", "q", "", "r"));
  expect(followBlock(before, all, before[1].key)).toBe(1);
  expect(followBlock(before, after, "nope")).toBe(-1);
  expect(followBlock(before, [], before[0].key)).toBe(-1);
});

test("blockAtLine finds the block holding a line, or the next one", () => {
  const blocks = splitMarkdown(md("# A", "", "p", "p", "", "", "# B"));
  expect(blockAtLine(blocks, 0)).toBe(0);
  expect(blockAtLine(blocks, 3)).toBe(1);
  expect(blockAtLine(blocks, 4)).toBe(2);
  expect(blockAtLine(blocks, 99)).toBe(2);
  expect(blockAtLine([], 0)).toBe(-1);
});
