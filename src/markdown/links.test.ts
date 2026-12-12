import { expect } from "nsh/test";
import type { TextViewDocument } from "nsh/base";
import { imagePath, linkTarget, referenceDefinitions, resolveImages, uniqueAnchors } from "./links";
import { test } from "../testing/testing";

const ROOT = "/r";
const FILE = "/r/docs/guide.md";

test("an anchor link stays in the file", () => {
  expect(linkTarget("#setup", FILE, ROOT)).toEqual({ kind: "anchor", anchor: "setup" });
  expect(linkTarget("#caf%C3%A9", FILE, ROOT)).toEqual({ kind: "anchor", anchor: "café" });
});

test("a relative link opens a file of the folder, read from the file's own folder", () => {
  expect(linkTarget("other.md", FILE, ROOT)).toEqual({ kind: "file", path: "/r/docs/other.md", anchor: null });
  expect(linkTarget("./sub/a.md#part-2", FILE, ROOT)).toEqual({ kind: "file", path: "/r/docs/sub/a.md", anchor: "part-2" });
  expect(linkTarget("../src/main.rs", FILE, ROOT)).toEqual({ kind: "file", path: "/r/src/main.rs", anchor: null });
  expect(linkTarget("my%20notes.md?plain=1", FILE, ROOT)).toEqual({
    kind: "file",
    path: "/r/docs/my notes.md",
    anchor: null,
  });
});

test("a link starting with / is read from the open folder", () => {
  expect(linkTarget("/README.md", FILE, ROOT)).toEqual({ kind: "file", path: "/r/README.md", anchor: null });
});

test("a link to the file itself with an anchor", () => {
  expect(linkTarget("guide.md#top", FILE, ROOT)).toEqual({ kind: "file", path: FILE, anchor: "top" });
});

test("links outside the folder, or with no folder open, lead nowhere", () => {
  expect(linkTarget("../../etc/passwd", FILE, ROOT)).toEqual({ kind: "none" });
  expect(linkTarget("../..", FILE, ROOT)).toEqual({ kind: "none" });
  expect(linkTarget("..", FILE, ROOT)).toEqual({ kind: "none" });
  expect(linkTarget("other.md", FILE, null)).toEqual({ kind: "none" });
  expect(linkTarget("", FILE, ROOT)).toEqual({ kind: "none" });
});

test("web and mail links open outside the app; other schemes never do", () => {
  expect(linkTarget("https://example.com/a#b", FILE, ROOT)).toEqual({ kind: "external", url: "https://example.com/a#b" });
  expect(linkTarget("HTTP://example.com", FILE, ROOT)).toEqual({ kind: "external", url: "HTTP://example.com" });
  expect(linkTarget("mailto:a@example.com", FILE, ROOT)).toEqual({ kind: "external", url: "mailto:a@example.com" });
  expect(linkTarget("//example.com/x", FILE, ROOT)).toEqual({ kind: "external", url: "https://example.com/x" });
  expect(linkTarget("javascript:alert(1)", FILE, ROOT)).toEqual({ kind: "none" });
  expect(linkTarget("file:///etc/passwd", FILE, ROOT)).toEqual({ kind: "none" });
  expect(linkTarget("data:text/html,x", FILE, ROOT)).toEqual({ kind: "none" });
});

test("only relative images inside the folder are shown", () => {
  expect(imagePath("pic.png", FILE, ROOT)).toBe("/r/docs/pic.png");
  expect(imagePath("../img/a%20b.png", FILE, ROOT)).toBe("/r/img/a b.png");
  expect(imagePath("https://example.com/a.png", FILE, ROOT)).toBe(null);
  expect(imagePath("//example.com/a.png", FILE, ROOT)).toBe(null);
  expect(imagePath("data:image/png;base64,AAAA", FILE, ROOT)).toBe(null);
  expect(imagePath("file:///r/docs/pic.png", FILE, ROOT)).toBe(null);
  expect(imagePath("../../outside.png", FILE, ROOT)).toBe(null);
  expect(imagePath("pic.png", FILE, null)).toBe(null);
});

test("resolveImages points local images at their file, and shows others as their alt text", () => {
  const doc: TextViewDocument = {
    blocks: [
      { type: "paragraph", content: [{ type: "image", src: "pic.png", alt: "Local" }] },
      {
        type: "list",
        items: [
          {
            children: [
              {
                type: "paragraph",
                content: [
                  { type: "link", url: "x.md", content: [{ type: "image", src: "https://example.com/r.png", alt: "Remote" }] },
                ],
              },
            ],
          },
        ],
      },
      { type: "paragraph", content: [{ type: "image", src: "https://example.com/r.png" }] },
      { type: "paragraph", content: [{ type: "text", text: "no images" }] },
    ],
  };
  const out = resolveImages(doc, FILE, ROOT);
  expect(out.blocks[0]).toEqual({
    type: "paragraph",
    content: [{ type: "link", url: "pic.png", content: [{ type: "image", src: "/r/docs/pic.png", alt: "Local" }] }],
  });
  expect(out.blocks[1]).toEqual({
    type: "list",
    items: [
      {
        children: [
          {
            type: "paragraph",
            content: [{ type: "link", url: "x.md", content: [{ type: "emphasis", content: [{ type: "text", text: "[Remote]" }] }] }],
          },
        ],
      },
    ],
  });
  expect(out.blocks[2]).toEqual({ type: "paragraph", content: [{ type: "emphasis", content: [{ type: "text", text: "[image]" }] }] });
  // What has no image is left as it is.
  expect(out.blocks[3]).toBe(doc.blocks[3]);
  const none: TextViewDocument = { blocks: [{ type: "rule" }] };
  expect(resolveImages(none, FILE, ROOT)).toBe(none);
});

test("repeated heading anchors get a count, as GitHub gives them", () => {
  expect(uniqueAnchors([["a"], [], ["a", "b"], ["a"], ["a-1"]])).toEqual([["a"], [], ["a-1", "b"], ["a-2"], ["a-1-1"]]);
});

test("reference definitions, but not footnotes", () => {
  expect(referenceDefinitions(["[a]: https://a", "   [b c]: ./b.md 'B'", "[^1]: a footnote", "text [a]: x", "[a]:"])).toEqual([
    "[a]: https://a",
    "   [b c]: ./b.md 'B'",
  ]);
});
