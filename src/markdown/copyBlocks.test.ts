// A copy of the preview finds its blocks in Rust (ext/comonad-native/src/
// markdown_blocks.rs), by the index the preview's split gave them: the two
// splits must be the same.

import { expect } from "nsh/test";
import { MarkdownCopy } from "comonad-native";
import fs from "fs/promises";
import path from "path";
import { test } from "../testing/testing";
import { splitMarkdown } from "./blocks";
import { stripObsidian } from "./obsidian";

const ROOT = decodeURIComponent(new URL("../../", import.meta.url).pathname);

async function expectSameSplit(text: string, what: string) {
  const preview = splitMarkdown(stripObsidian(text)).map((b) => {
    const kind = b.kind === "frontMatter" || b.kind === "code" || b.kind === "heading" ? b.kind : null;
    return { kind, start: b.startLine, end: b.endLine };
  });
  const native = (await MarkdownCopy.blocks(text)).map((line) => {
    const [kind, start, end] = line.split(" ");
    return { kind: kind === "frontMatter" || kind === "code" || kind === "heading" ? kind : null, start: Number(start), end: Number(end) };
  });
  expect([what, text, native]).toEqual([what, text, preview]);
}

async function markdownFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const at = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await markdownFiles(at)));
    else if (entry.name.endsWith(".md")) out.push(at);
  }
  return out;
}

test("the copy splits the repository's Markdown as the preview does", async () => {
  const files = [
    path.join(ROOT, "README.md"),
    path.join(ROOT, "THIRDPARTYNOTICES.md"),
    ...(await markdownFiles(path.join(ROOT, "docs"))),
    ...(await markdownFiles(path.join(ROOT, "fixtures"))),
  ];
  expect(files.length).toBeGreaterThan(10);
  for (const file of files) await expectSameSplit(await fs.readFile(file, "utf8"), file);
});

// Lines that start, continue or end a block, to be put together every way.
const LINES = [
  "", "", "", "   ", "\u3000", "text", "more 中 😀 text", "  indented two", "    indented code", "\ttab",
  "# h", "### h ###", "#no", "===", "---", "- - -", "***", "+++", "...",
  "- item", "* star", "+ plus", "-", "- ", "1. one", "2) two", "10. ten", "  - nested", "   continued", "      deep",
  "-\ttabbed", "-     code in item", "- ```", "  ```", "> quote", ">", "> > deeper", "> ```", "> - item",
  "```", "```js", "~~~", "````", "``` a`b", "  ~~~ info", "```mermaid",
  "| a | b |", "|---|---|", "a | b", "--|--", "| a \\| b |", "|:-:|",
  "<div>", "</div>", "<!-- c", "-->", "<!-- one -->", "<?x", "?>", "<!DOCTYPE x>", "<![CDATA[", "]]>",
  "<pre>", "</pre>", "<span>", "<br/>", "<a href=x>", "<custom-tag>", "<div> inline",
  "%%", "a %%中%% b", "%%c%% - item", "`%%` code", "text ^id1", "- item ^id2", "[r]: a.md", "[!note] T",
];

test("the copy splits made-up Markdown as the preview does", async () => {
  // A fixed sequence, so a failure is found again.
  let seed = 1;
  const next = (n: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % n;
  };
  for (let doc = 0; doc < 3000; doc++) {
    const lines = Array.from({ length: 1 + next(12) }, () => LINES[next(LINES.length)]);
    await expectSameSplit(lines.join(next(20) === 0 ? "\r\n" : "\n"), `document ${doc}`);
  }
});
