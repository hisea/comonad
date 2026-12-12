import { expect } from "nsh/test";
import { splitMarkdown } from "./blocks";
import { blockDocuments } from "./documents";
import { test } from "../testing/testing";

const md = (...lines: string[]) => lines.join("\n");

test("a block is parsed once; after a change, only the changed blocks are parsed again", () => {
  const docs = blockDocuments("/r/a.md", "/r");
  const before = splitMarkdown(md("# Title", "", "First paragraph.", "", "- a", "- b", "", "Last paragraph."));
  docs.update(before);
  const first = before.map((b) => docs.document(b));
  expect(docs.parses()).toBe(4);
  // Shown again (scrolled back to): nothing is parsed.
  before.forEach((b) => docs.document(b));
  expect(docs.parses()).toBe(4);

  // Two lines added at the top and one block changed: two blocks to parse, the rest kept as they were.
  const after = splitMarkdown(md("New intro.", "", "# Title", "", "First paragraph.", "", "- a", "- b, changed", "", "Last paragraph."));
  docs.update(after);
  const second = after.map((b) => docs.document(b));
  expect(docs.parses()).toBe(6);
  expect(second[1]).toBe(first[0]);
  expect(second[2]).toBe(first[1]);
  expect(second[3]).not.toBe(first[2]);
  expect(second[4]).toBe(first[3]);
});

test("reference links resolve in every block, wherever their definition is", () => {
  const docs = blockDocuments("/r/a.md", "/r");
  const blocks = splitMarkdown(md("See [the spec][spec].", "", "- also [here][spec]", "", "[spec]: https://example.com/spec"));
  docs.update(blocks);
  expect(docs.document(blocks[0]).blocks[0]).toEqual({
    type: "paragraph",
    content: [
      { type: "text", text: "See " },
      { type: "link", url: "https://example.com/spec", content: [{ type: "text", text: "the spec" }] },
      { type: "text", text: "." },
    ],
  });
  expect(JSON.stringify(docs.document(blocks[1]))).toContain("https://example.com/spec");
  // The definitions alone show nothing.
  expect(docs.document(blocks[2]).blocks).toEqual([]);
});

test("a changed definition parses again the blocks that use one", () => {
  const docs = blockDocuments("/r/a.md", "/r");
  const a = splitMarkdown(md("[x][d]", "", "plain", "", "[d]: https://one"));
  docs.update(a);
  a.forEach((b) => docs.document(b));
  const b = splitMarkdown(md("[x][d]", "", "plain", "", "[d]: https://two"));
  docs.update(b);
  expect(JSON.stringify(docs.document(b[0]))).toContain("https://two");
  // `plain` has no link: it is the same document.
  expect(docs.document(b[1])).toBe(docs.document(a[1]));
});

test("front matter shows as YAML or TOML code", () => {
  const docs = blockDocuments("/r/a.md", "/r");
  const yaml = splitMarkdown(md("---", "title: A", "---", "", "Text"));
  docs.update(yaml);
  expect(docs.document(yaml[0])).toEqual({ blocks: [{ type: "codeBlock", language: "yaml", code: "title: A" }] });
  const toml = splitMarkdown(md("+++", "title = 'A'", "+++"));
  docs.update(toml);
  expect(docs.document(toml[0])).toEqual({ blocks: [{ type: "codeBlock", language: "toml", code: "title = 'A'" }] });
});

test("mermaid blocks are custom nodes the view draws as diagrams, at the top level or nested", () => {
  const docs = blockDocuments("/r/a.md", "/r");
  const blocks = splitMarkdown(
    md("```mermaid", "graph TD", "  A --> B", "```", "", "- item", "", "  ```Mermaid", "  graph TD", "  ```"),
  );
  docs.update(blocks);
  expect(docs.document(blocks[0])).toEqual({ blocks: [{ type: "custom", name: "mermaid", text: "graph TD\n  A --> B" }] });
  expect(JSON.stringify(docs.document(blocks[1]))).toContain('"name":"mermaid"');
});

test("images: local ones from their file, remote ones as their alt text", () => {
  const docs = blockDocuments("/r/docs/a.md", "/r");
  const blocks = splitMarkdown(md("![Local](pic.png)", "", "![Remote](https://example.com/r.png)"));
  docs.update(blocks);
  expect(docs.document(blocks[0]).blocks[0]).toEqual({
    type: "paragraph",
    content: [
      { type: "link", url: "pic.png", content: [{ type: "image", src: "/r/docs/pic.png", alt: "Local" }] },
    ],
  });
  expect(docs.document(blocks[1]).blocks[0]).toEqual({
    type: "paragraph",
    content: [{ type: "emphasis", content: [{ type: "text", text: "[Remote]" }] }],
  });
});

test("headingIndex finds a heading by its anchor, counting repeats across blocks", () => {
  const docs = blockDocuments("/r/a.md", "/r");
  const blocks = splitMarkdown(md("# Intro", "", "text", "", "## Setup", "", "## Setup", "", "Usage", "-----"));
  docs.update(blocks);
  expect(docs.headingIndex("intro")).toBe(0);
  expect(docs.headingIndex("setup")).toBe(2);
  expect(docs.headingIndex("setup-1")).toBe(3);
  expect(docs.headingIndex("Usage")).toBe(4);
  expect(docs.headingIndex("nope")).toBe(-1);
});
