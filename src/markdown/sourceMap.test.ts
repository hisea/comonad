import { expect } from "nsh/test";
import { TextView, type TextViewDocument } from "nsh/base";
import { lineStarts, offsetAt, type Range } from "../annotations/model";
import { type MdBlock, splitMarkdown } from "./blocks";
import { MERMAID_EXTENSION, mermaidSource } from "./diagrams";
import { offsetInBlock, placeSelection, type RenderedSelection } from "./selection";
import { blockMap, type BlockMap, markDocument, type MarkStyle, placeEnd, placeInBlock, placeStart } from "./sourceMap";
import { test } from "../testing/testing";

const md = (...lines: string[]) => lines.join("\n");

const mapOf = (b: MdBlock): BlockMap | null =>
  mermaidSource(b) !== null ? null : blockMap(TextView.parse(b.source, null, [MERMAID_EXTENSION]), b.source);

/** The source text `range` covers in `text`. */
function quote(text: string, range: Range): string {
  const starts = lineStarts(text);
  return text.slice(offsetAt(text, starts, range.start), offsetAt(text, starts, range.end));
}

/** Selects `selected` (its `nth` copy) in the rendered text of the block that shows it, as the platform reports it. */
function selectIn(text: string, selected: string, nth = 0, drift = 0): RenderedSelection {
  for (const b of splitMarkdown(text)) {
    const map = mapOf(b);
    if (!map) continue;
    let at = map.text.indexOf(selected);
    for (let n = 0; n < nth && at !== -1; n++) at = map.text.indexOf(selected, at + 1);
    if (at === -1) continue;
    return { text: selected, anchor: { key: b.key, offset: at + drift }, focus: { key: b.key, offset: at + selected.length + drift } };
  }
  throw new Error(`not shown: ${selected}`);
}

function placed(text: string, sel: RenderedSelection): string {
  const p = placeSelection(sel, splitMarkdown(text), mapOf);
  if (!p) return "<nothing>";
  if (!p.ok) return `<${p.reason}>`;
  return quote(text, p.range);
}

test("each rendered unit of a paragraph is found in its source, markup skipped", () => {
  const source = "Some **strong text**, `code` and [a link](x.md \"t\").";
  const map = blockMap(TextView.parse(source), source);
  expect(map.text).toBe("Some strong text, code and a link.");
  const back = [...map.text].map((c, k) => (map.source[k] < 0 ? "_" : source[map.source[k]])).join("");
  expect(back).toBe("Some_strong_text,_code_and_a_link.");
  // The full stop after the link is the source's last character, not the one in "x.md".
  expect(map.source[map.text.length - 1]).toBe(source.length - 1);
});

test("a selection across inline markup becomes the source range, markup included", () => {
  const text = md("# Guide", "", "A short guide with *emphasis*, **strong text** and `inline code`.");
  expect(placed(text, selectIn(text, "strong text and inline"))).toBe("strong text** and `inline");
  expect(placed(text, selectIn(text, "emphasis"))).toBe("emphasis");
  expect(placed(text, selectIn(text, "Guide"))).toBe("Guide");
});

test("lists, tables, quotes, code and front matter map back to their source", () => {
  const text = md(
    "---",
    "title: Guide",
    "---",
    "",
    "- first item",
    "- [x] second item",
    "  goes on",
    "",
    "| Name | Lines |",
    "|------|------:|",
    "| guide.md | 40 |",
    "",
    "> quoted",
    "> more",
    "",
    "```ts",
    "export function greet(name: string): string {",
    "  return name;",
    "}",
    "```",
    "",
    "[r]: http://x",
    "Ref [link][r] and an ![alt text](pic.png) here.",
  );
  expect(placed(text, selectIn(text, "Guide"))).toBe("Guide");
  expect(placed(text, selectIn(text, "item\nsecond"))).toBe("item\n- [x] second");
  expect(placed(text, selectIn(text, "item goes on"))).toBe("item\n  goes on");
  expect(placed(text, selectIn(text, "guide.md\t40"))).toBe("guide.md | 40");
  expect(placed(text, selectIn(text, "quoted more"))).toBe("quoted\n> more");
  expect(placed(text, selectIn(text, "greet(name: string): string {\n  return"))).toBe(
    "greet(name: string): string {\n  return",
  );
  expect(placed(text, selectIn(text, "link and an alt"))).toBe("link][r] and an ![alt");
});

test("a code block's code is found after its opening fence, not in its info string", () => {
  const text = md("```js", "js", "```");
  const p = placeSelection(selectIn(text, "js"), splitMarkdown(text), mapOf);
  expect(p?.ok && p.range).toEqual({ start: { line: 1, column: 0 }, end: { line: 1, column: 2 } });
  // In a list item and in a quote too.
  const item = md("- ```ts", "  ts", "  ```");
  const q = placeSelection(selectIn(item, "ts"), splitMarkdown(item), mapOf);
  expect(q?.ok && q.range.start).toEqual({ line: 1, column: 2 });
  const quoted = md("> ~~~sh", "> sh", "> ~~~");
  const r = placeSelection(selectIn(quoted, "sh"), splitMarkdown(quoted), mapOf);
  expect(r?.ok && r.range.start).toEqual({ line: 1, column: 2 });
  // Indented code has no fence: found where it is.
  const indented = md("    code here");
  expect(placed(indented, selectIn(indented, "code"))).toBe("code");
});

test("an indented code block is its source lines less 4 columns of indent, even when one looks like a fence", () => {
  const source = md("    ```js", "    js", "\t  tabbed", "", "    ```");
  const [b] = splitMarkdown(source);
  expect(b.kind).toBe("code");
  const map = mapOf(b)!;
  expect(map.text).toBe("```js\njs\n  tabbed\n\n```");
  // Each line's units are on their own source line, at the column after the indent.
  const lines = source.split("\n");
  const starts = lineStarts(source);
  const at = (k: number) => {
    const o = map.source[k];
    const line = starts.filter((s) => s <= o).length - 1;
    return { line, column: o - starts[line] };
  };
  expect(at(map.text.indexOf("```js"))).toEqual({ line: 0, column: 4 });
  expect(at(map.text.indexOf("js\n"))).toEqual({ line: 0, column: 7 });
  expect(at(map.text.indexOf("\njs") + 1)).toEqual({ line: 1, column: 4 });
  expect(at(map.text.indexOf("tabbed"))).toEqual({ line: 2, column: 3 });
  expect(at(map.text.lastIndexOf("```"))).toEqual({ line: 4, column: 4 });
  for (let k = 0; k < map.text.length; k++) {
    if (/\s/.test(map.text[k])) continue;
    expect(lines[at(k).line][at(k).column]).toBe(map.text[k]);
  }
  expect(placed(source, selectIn(source, "js", 1))).toBe("js");
  const p = placeSelection(selectIn(source, "js", 1), [b], mapOf);
  expect(p?.ok && p.range.start).toEqual({ line: 1, column: 4 });
});

test("a fence indented by 1 to 3 spaces is a fence; in a list item too", () => {
  for (const pad of [" ", "  ", "   "]) {
    const text = md(`${pad}\`\`\`js`, `${pad}js`, `${pad}\`\`\``);
    const p = placeSelection(selectIn(text, "js"), splitMarkdown(text), mapOf);
    expect(p?.ok && p.range.start).toEqual({ line: 1, column: pad.length });
  }
  const item = md("- step:", "  ```sh", "  sh", "  ```");
  const p = placeSelection(selectIn(item, "sh"), splitMarkdown(item), mapOf);
  expect(p?.ok && p.range.start).toEqual({ line: 2, column: 2 });
});

test("a fence in a list item indented 4 spaces from the margin is still a fence", () => {
  const text = md("- item", "    ```js", "    js", "    ```");
  const p = placeSelection(selectIn(text, "js"), splitMarkdown(text), mapOf);
  expect(p?.ok && p.range).toEqual({ start: { line: 2, column: 4 }, end: { line: 2, column: 6 } });
  // With an info string of several words, in a numbered item.
  const numbered = md("1. item", "", "    ```ts title=a", "    ts", "    ```");
  const q = placeSelection(selectIn(numbered, "ts"), splitMarkdown(numbered), mapOf);
  expect(q?.ok && q.range.start).toEqual({ line: 3, column: 4 });
});

test("in a list item, 4 columns past the item's content is indented code, mapped line by line, even when it looks like a fence", () => {
  const text = md("- item", "", "      ```", "      js", "      ```");
  const [b] = splitMarkdown(text);
  const map = mapOf(b)!;
  expect(map.text).toBe("item\n```\njs\n```");
  const lines = text.split("\n");
  const starts = lineStarts(text);
  for (let k = map.text.indexOf("```"); k < map.text.length; k++) {
    if (/\s/.test(map.text[k])) continue;
    const o = map.source[k];
    const line = starts.filter((s) => s <= o).length - 1;
    expect(lines[line][o - starts[line]]).toBe(map.text[k]);
  }
  const first = map.text.indexOf("```");
  const pos = (o: number) => ({ line: starts.filter((s) => s <= o).length - 1, column: o - starts[starts.filter((s) => s <= o).length - 1] });
  expect(pos(map.source[first])).toEqual({ line: 2, column: 6 });
  expect(pos(map.source[map.text.indexOf("js")])).toEqual({ line: 3, column: 6 });
  expect(pos(map.source[map.text.lastIndexOf("```")])).toEqual({ line: 4, column: 6 });
  // On the item's own line, past its marker.
  const marked = md("-     ```", "      js");
  const m = mapOf(splitMarkdown(marked)[0])!;
  expect(m.text).toBe("```\njs");
  expect(m.source[0]).toBe(6);
});

test("a fence in a list item that starts empty is read from the item's content column", () => {
  const text = md("-", "  ```js", "  js", "  ```");
  const p = placeSelection(selectIn(text, "js"), splitMarkdown(text), mapOf);
  expect(p?.ok && p.range).toEqual({ start: { line: 2, column: 2 }, end: { line: 2, column: 4 } });
  // A numbered one, the fence after a blank line.
  const numbered = md("1.", "", "   ```ts", "   ts", "   ```");
  const q = placeSelection(selectIn(numbered, "ts"), splitMarkdown(numbered), mapOf);
  expect(q?.ok && q.range.start).toEqual({ line: 3, column: 3 });
});

test("front matter maps to its lines; code that is not read here is refused, not guessed", () => {
  const fm = md("---", "title: Guide", "---", "", "# Guide");
  expect(placed(fm, selectIn(fm, "title: Guide"))).toBe("title: Guide");
  // Indented code in a list in a quote: not read here, so nothing of it is placed.
  const quoted = md("> - item", ">", ">       ```", ">       code");
  const map = mapOf(splitMarkdown(quoted)[0])!;
  expect(map.text).toBe("item\n```\ncode");
  expect(map.source[map.text.indexOf("code")]).toBe(-1);
  expect(placed(quoted, selectIn(quoted, "code"))).toMatch(/no exact place/);
  // Its text before the code still is.
  expect(placed(quoted, selectIn(quoted, "item"))).toBe("item");
});

test("a Mermaid fence nested in a list or a quote maps its code, and the text after it", () => {
  const text = md("- item", "", "  ```mermaid", "  graph TD", "  ```", "", "  after");
  const [b] = splitMarkdown(text);
  const map = mapOf(b)!;
  expect(map.text).toBe("item\ngraph TD\nafter");
  const p = placeSelection(selectIn(text, "graph TD"), [b], mapOf);
  expect(p?.ok && p.range).toEqual({ start: { line: 3, column: 2 }, end: { line: 3, column: 10 } });
  expect(placed(text, selectIn(text, "after"))).toBe("after");
});

test("a mark after a nested Mermaid fence lands on its text", () => {
  const text = md("- item", "", "  ```mermaid", "  graph TD", "  ```", "", "  after");
  const doc = TextView.parse(text, null, [MERMAID_EXTENSION]);
  const map = blockMap(doc, text);
  const start = text.indexOf("after");
  const markedDoc = markDocument(doc, map, [{ start, end: start + "after".length, style: HL }]);
  expect(TextView.plainText(markedDoc)).toBe("item\ngraph TD\nafter");
  expect(JSON.stringify(markedDoc)).toContain('"type":"custom"');
  expect(JSON.stringify(markedDoc)).toContain('"content":[{"type":"text","text":"after"}]');
});

test("a selection across blocks runs from the first block's text to the last's", () => {
  const text = md("First paragraph here.", "", "- one", "- two", "", "Last words.");
  const blocks = splitMarkdown(text);
  const sel: RenderedSelection = {
    text: "paragraph here.\none\ntwo\nLast",
    anchor: { key: blocks[0].key, offset: 6 },
    focus: { key: blocks[2].key, offset: 4 },
  };
  expect(placed(text, sel)).toBe("paragraph here.\n\n- one\n- two\n\nLast");
  // Backward (the focus before the anchor): the same.
  expect(placed(text, { ...sel, anchor: sel.focus, focus: sel.anchor })).toBe("paragraph here.\n\n- one\n- two\n\nLast");
});

test("offsets a few units off are moved to the selected text; copies too close to tell apart are not placed", () => {
  const text = md("The cat sat. The dog sat on the cat.");
  // Reported 3 units off: still the second "cat".
  expect(placed(text, selectIn(text, "cat", 1, -3))).toBe("cat");
  const p = placeSelection(selectIn(text, "cat", 1, -3), splitMarkdown(text), mapOf);
  expect(p?.ok && p.range.start.column).toBe(32);
  // Halfway between two copies: either could be meant.
  const twice = md("abab");
  const sel = selectIn(twice, "ab", 0, 0);
  expect(placed(twice, { ...sel, anchor: { ...sel.anchor!, offset: 1 }, focus: { ...sel.anchor!, offset: 3 } })).toMatch(/^<This selection cannot be placed/);
  // Text not in the block at all.
  expect(placed(text, { ...selectIn(text, "cat"), text: "bird" })).toMatch(/^<This selection cannot be placed/);
});

test("a selection that ends on text with no place in the source is not guessed", () => {
  const text = md("Fish &amp; chips &copy; here.");
  // "&" is the entity's first character; "©" is nowhere in the source as it shows.
  expect(placed(text, selectIn(text, "& chips"))).toBe("&amp; chips");
  expect(placed(text, selectIn(text, "chips ©"))).toMatch(/no exact place/);
  // Inside: fine.
  expect(placed(text, selectIn(text, "Fish & chips"))).toBe("Fish &amp; chips");
});

test("a selection in a diagram's card stands for its whole source", () => {
  const text = md("Before.", "", "```mermaid", "graph TD", "  A --> B", "```", "", "After.");
  const blocks = splitMarkdown(text);
  const inside: RenderedSelection = { text: "A --> B", anchor: { key: blocks[1].key, offset: 2 }, focus: { key: blocks[1].key, offset: 9 } };
  expect(placed(text, inside)).toBe("graph TD\n  A --> B");
  const across: RenderedSelection = { text: "Before.\ngraph TD\n  A --> B\nAfter", anchor: { key: blocks[0].key, offset: 0 }, focus: { key: blocks[2].key, offset: 5 } };
  expect(placed(text, across)).toBe("Before.\n\n```mermaid\ngraph TD\n  A --> B\n```\n\nAfter");
});

test("no selection, or one inside a card under a block, places nothing; a missing end or block is said", () => {
  const text = md("Words here.");
  const [b] = splitMarkdown(text);
  expect(placeSelection({ text: "" }, [b], mapOf)).toBe(null);
  expect(placeSelection({ text: "Comment", anchor: { key: b.key, offset: 12 }, focus: { key: b.key, offset: 19 } }, [b], mapOf)).toBe(null);
  expect(placed(text, { text: "Words" })).toMatch(/^<This selection cannot be placed/);
  expect(placed(text, { text: "Words", anchor: { key: "gone", offset: 0 }, focus: { key: "gone", offset: 5 } })).toMatch(/file changed/);
});

test("placing a selection's ends in a block's text", () => {
  expect(placeInBlock("one two one", "one", 7)).toEqual({ from: 8, to: 11 });
  expect(placeInBlock("one two", "one\n", 0)).toEqual({ from: 0, to: 3 });
  expect(placeStart("abc def", "def\nnext", 5)).toBe(4);
  expect(placeEnd("first last", "x\nfirst", 4)).toBe(5);
  expect(placeStart("abc", "zzz", 0)).toBe(null);
});

const HL: MarkStyle = { kind: "highlight", background: "yellow" };
const STRIKE: MarkStyle = { kind: "strike", background: "pink", color: "red" };

function marked(source: string, start: string, end: string, style: MarkStyle): TextViewDocument {
  const doc = TextView.parse(source);
  const map = blockMap(doc, source);
  const s = source.indexOf(start);
  const e = source.indexOf(end) + end.length;
  return markDocument(doc, map, [{ start: s, end: e, style }]);
}

test("a mark wraps the text its source range covers, across inline markup", () => {
  const doc = marked("Plain **bold words** and `code` end.", "bold", "cod", HL);
  expect(doc.blocks[0]).toEqual({
    type: "paragraph",
    content: [
      { type: "text", text: "Plain " },
      { type: "strong", content: [{ type: "highlight", color: "yellow", content: [{ type: "text", text: "bold words" }] }] },
      { type: "highlight", color: "yellow", content: [{ type: "text", text: " and " }] },
      // Inline code's background would hide the highlight: its highlighted part is text.
      { type: "highlight", color: "yellow", content: [{ type: "text", text: "cod" }] },
      { type: "code", code: "e" },
      { type: "text", text: " end." },
    ],
  });
  // The text reads the same.
  expect(TextView.plainText(doc)).toBe("Plain bold words and code end.");
});

test("a strike is red and struck through; a code block gets inline content only when marked", () => {
  const doc = marked("Keep this, drop that.", "drop", "that", STRIKE);
  expect(doc.blocks[0]).toEqual({
    type: "paragraph",
    content: [
      { type: "text", text: "Keep this, " },
      {
        type: "highlight",
        color: "pink",
        content: [{ type: "textStyle", color: "red", content: [{ type: "strikethrough", content: [{ type: "text", text: "drop that" }] }] }],
      },
      { type: "text", text: "." },
    ],
  });
  const code = md("```rust", "fn a() {}", "fn b() {}", "```");
  const hl = marked(code, "fn b", "{}\n```", HL);
  expect(hl.blocks[0]).toMatchObject({
    type: "codeBlock",
    code: "fn a() {}\nfn b() {}",
    content: [{ type: "text", text: "fn a() {}\n" }, { type: "highlight", content: [{ type: "text", text: "fn b() {}" }] }],
  });
  // Unmarked: the very same document, highlighting kept.
  const doc2 = TextView.parse(code);
  expect(markDocument(doc2, blockMap(doc2, code), [])).toBe(doc2);
});

test("a mark in a table cell and in a list item", () => {
  const table = md("| A | B |", "|---|---|", "| one | two |");
  const t = marked(table, "two", "two", HL) as { blocks: { rows: { content: unknown[] }[][] }[] };
  expect(t.blocks[0].rows[0][1].content).toEqual([{ type: "highlight", color: "yellow", content: [{ type: "text", text: "two" }] }]);
  const list = md("- alpha beta", "- gamma");
  const l = marked(list, "beta", "gam", HL);
  expect(TextView.plainText(l)).toBe("alpha beta\ngamma");
  expect(JSON.stringify(l)).toContain('"content":[{"type":"text","text":"beta"}]');
  expect(JSON.stringify(l)).toContain('"content":[{"type":"text","text":"gam"}]');
});

test("an annotation's range of the file is found in its block", () => {
  const text = md("# T", "", "line one", "line two");
  const b = splitMarkdown(text)[1];
  expect(offsetInBlock(b, { line: 3, column: 5 })).toBe(14);
  expect(offsetInBlock(b, { line: 0, column: 0 })).toBe(0);
  expect(offsetInBlock(b, { line: 9, column: 0 })).toBe(b.source.length);
});
