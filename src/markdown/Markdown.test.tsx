import { expect } from "nsh/test";
import fs from "fs/promises";
import {
  copyFixture,
  MARKDOWN_FIXTURE,
  removeCopy,
  open,
  test,
  bestOf,
  expectWithinBudget,
} from "../testing/testing";

// The Markdown fixture is only read here; tests that write work on a copy of their own.

function native(args: string[]) {
  return {
    "comonad-native": {
      "Folders.pick": () => null,
      "Launch.args": () => args,
      "Launch.cwd": () => "/",
    },
  };
}

async function openFolder(dir: string) {
  const app = await open("../App.tsx", { platform: "macos", width: 1100, height: 760, modules: native([dir]) });
  await app.waitFor("id:file-tree");
  await app.waitFor("text:guide.md");
  return app;
}

async function openGuide(dir = MARKDOWN_FIXTURE) {
  const app = await openFolder(dir);
  await app.press("text:guide.md");
  await app.waitFor("id:markdown-view");
  await app.waitFor("text:Guide");
  return app;
}

/** The top of `selector` in the window, or null when it is not laid out. */
function top(app: Awaited<ReturnType<typeof open>>, selector: string): number | null {
  return app.layout(selector)?.y ?? null;
}

test("a Markdown file opens rendered, not as code", async () => {
  const app = await openGuide();
  expect(app.shows("id:code-editor")).toBe(false);
  const texts = app.texts();
  // Front matter is the properties table now; headings, inline markup, lists, tables and code as a document.
  expect(texts).toContain("PROPERTIES");
  expect(texts).toContain("title");
  expect(texts).toContain("Guide");
  expect(texts).toContain("status");
  expect(texts).toContain("draft");
  expect(texts).toContain("A short guide with emphasis, strong text and inline code.");
  expect(texts).toContain("Other document");
  expect(texts).toContain("Markdown");
  expect(texts).toContain("5000");
  expect(texts).toContain("export function greet(name: string): string {\n  return `Hello, ${name}`;\n}");
  // A Mermaid block shows its source until it is drawn (never, headless: no web view).
  expect(texts).toContain("graph TD\n  A --> B");
  // A reference link defined in another block resolves.
  expect(texts).toContain("A quote, with a reference link.");
  expect(texts.some((t) => t.includes("[ref]"))).toBe(false);
  const headings = (app.accessibility("id:markdown-list")?.children ?? []).filter((c) => c.role === "header").map((c) => c.name);
  expect(headings).toEqual(["Guide", "Links", "Pictures", "The table", "Code"]);
});

test("the measure is about 760 points wide, centered", async () => {
  const app = await openGuide();
  const text = app.layout("text:A short guide with emphasis, strong text and inline code.")!;
  const list = app.layout("id:markdown-list")!;
  // Wider than the measure: the text column is centered in the view.
  expect(list.width).toBeGreaterThan(800);
  const left = text.x - list.x;
  expect(left).toBeGreaterThan(40);
  expect(Math.abs(left - (list.x + list.width - (text.x + 760)))).toBeLessThan(2);
});

test("Rendered and Source switch with the buttons and with the shortcut", async () => {
  const app = await openGuide();
  const source = await fs.readFile(`${MARKDOWN_FIXTURE}/guide.md`, "utf8");
  expect(app.accessibility("id:view-rendered")).not.toBe(null);

  await app.press("id:view-source");
  await app.waitFor("id:code-editor");
  expect(app.value("id:code-editor")).toBe(source);
  expect(app.shows("id:markdown-view")).toBe(false);

  await app.press("id:view-rendered");
  await app.waitFor("id:markdown-view");
  expect(app.shows("id:code-editor")).toBe(false);

  await app.keyboard.press("mod+shift+v");
  await app.waitFor("id:code-editor");
  await app.keyboard.press("mod+shift+v");
  await app.waitFor("id:markdown-view");
  await app.waitFor("id:code-editor", { state: "gone" });
});

test("other files have no Rendered / Source switch", async () => {
  const app = await openFolder(MARKDOWN_FIXTURE);
  await app.press("text:docs");
  await app.press("text:pic.png");
  await app.waitFor("id:file-path");
  expect(app.texts()).toContain("pic.png");
  expect(app.shows("id:markdown-mode")).toBe(false);
  expect(app.shows("id:code-editor")).toBe(false);
});

test("a relative link opens the file in Comonad; one with an anchor goes to the heading", async () => {
  const app = await openGuide();
  await app.press("text:Other document");
  await app.waitFor("text:Back to the guide.");
  expect(app.shows("id:file-path")).toBe(true);
  expect(app.texts()).toContain("other.md");
  // Opened rendered, at the top.
  expect(app.shows("id:markdown-view")).toBe(true);
  expect(app.shows("text:Other document")).toBe(true);

  // A link back with an anchor: the guide, at its Links heading.
  await app.press("text:the guide");
  await app.waitFor("text:Its details section");
  await app.press("text:Its details section");
  await app.waitFor("text:The details are here.");
  // Far down the file: in view only once scrolled to.
  await app.waitUntil(() => {
    const y = top(app, "text:Details");
    const list = app.layout("id:markdown-list");
    return y !== null && list !== null && y > list.y && y < list.y + list.height - 40;
  });
  expect(app.shows("id:file-path")).toBe(true);
  expect(app.texts()).toContain("other.md");
  expect(app.openedUrls()).toEqual([]);
});

test("an anchor link scrolls to the heading in the same file", async () => {
  const app = await openGuide();
  const before = top(app, "text:The table")!;
  await app.press("text:Down to the table");
  await app.waitUntil(() => (top(app, "text:The table") ?? before) < before - 150);
  expect(app.texts()).toContain("guide.md");
});

test("web links open in the system browser; links to nowhere say so", async () => {
  const app = await openGuide();
  await app.press("text:The website");
  await app.waitUntil(() => app.openedUrls().length === 1);
  expect(app.openedUrls()).toEqual(["https://example.com/page"]);

  await app.press("text:A missing file");
  await app.waitFor("text:No file docs/missing.md in this folder");
  expect(app.texts()).toContain("guide.md");

  await app.press("text:Outside the folder");
  await app.waitFor("text:Links outside the folder are not opened: ../../README.md");
  expect(app.openedUrls()).toEqual(["https://example.com/page"]);
});

test("a relative image in the folder is shown; a remote one is not fetched", async () => {
  const app = await openGuide();
  const images = () =>
    (app.accessibility("id:markdown-list")?.children ?? [])
      .filter((c) => (c.role === "imagebutton" || c.role === "link") && c.name === "A local picture")
      .map((c) => c.name);
  await app.waitUntil(() => images().length > 0);
  expect(images()).toEqual(["A local picture"]);
  // The remote image shows as its alt text, and nothing is requested.
  expect(app.texts()).toContain("[A remote picture]");
  expect(app.requests()).toEqual([]);
});

test("the rendered view follows the disk: changed blocks are drawn again and marked, the scroll stays", async () => {
  const dir = await copyFixture("md-sync", MARKDOWN_FIXTURE);
  const app = await openFolder(dir);
  await app.press("text:docs");
  await app.press("text:other.md");
  await app.waitFor("text:Back to the guide.");

  // Scroll so that "Line 20 of filler." is near the top.
  await app.scroll("id:markdown-list", 700);
  await app.wait(200);
  const before = top(app, "text:Line 20 of filler.");
  expect(before).not.toBe(null);

  // Lines added above it, and one paragraph changed below it.
  const file = `${dir}/docs/other.md`;
  const text = await fs.readFile(file, "utf8");
  const edited = text
    .replace("# Other document\n", "# Other document\n\nA new paragraph at the top.\n\nAnd another one.\n")
    .replace("Line 22 of filler.", "Line 22 of filler, changed.");
  await fs.writeFile(file, edited);
  await app.waitFor("text:Line 22 of filler, changed.");
  await app.waitFor("label:Changed on disk: reloaded");
  await app.wait(200);
  // The same block is still about where it was.
  const after = top(app, "text:Line 20 of filler.");
  expect(after).not.toBe(null);
  expect(Math.abs(after! - before!)).toBeLessThan(30);
  // The changed block is marked; a block that did not change is not.
  expect(app.count("id:md-changed:52")).toBe(1);
  expect(app.count("id:md-changed:48")).toBe(0);

  await app.waitFor("id:status:changed", { state: "gone" });
  await removeCopy(dir);
});

test("a block keeps its marker when the lines deleted lie in the gap before it", async () => {
  const dir = await copyFixture("md-delete-gap", MARKDOWN_FIXTURE);
  const app = await openFolder(dir);
  await app.press("text:docs");
  await app.press("text:other.md");
  await app.waitFor("text:Back to the guide.");
  expect(app.count("id:md-changed:7")).toBe(0);

  // The paragraph's line goes, leaving its blank line: the deletion is in the gap before the next block.
  const file = `${dir}/docs/other.md`;
  const text = await fs.readFile(file, "utf8");
  await fs.writeFile(file, text.replace("Line 1 of filler.\n", ""));
  await app.waitFor("id:md-changed:7");
  expect(app.count("id:md-changed:7")).toBe(1);
  expect(app.texts()).toContain("Line 2 of filler.");
  await removeCopy(dir);
});

test("the block at the top stays in view when it changes itself and blocks are added above it", async () => {
  const dir = await copyFixture("md-sync-top", MARKDOWN_FIXTURE);
  const app = await openFolder(dir);
  await app.press("text:docs");
  await app.press("text:other.md");
  await app.waitFor("text:Back to the guide.");
  await app.scroll("id:markdown-list", 700);
  await app.wait(300);

  // The block at the top of the view: the last filler line starting at or above it.
  const list = app.layout("id:markdown-list")!;
  let k = 0;
  for (let n = 1; n <= 25; n++) {
    const y = top(app, `text:Line ${n} of filler.`);
    if (y !== null && y <= list.y + 5) k = n;
  }
  expect(k).toBeGreaterThan(1);
  const before = top(app, `text:Line ${k} of filler.`)!;

  // That block changes, and six blocks are added above it.
  const file = `${dir}/docs/other.md`;
  const text = await fs.readFile(file, "utf8");
  const added = Array.from({ length: 6 }, (_, i) => `Added paragraph ${i + 1}.\n\n`).join("");
  const edited = text
    .replace("Back to [the guide]", `${added}Back to [the guide]`)
    .replace(`Line ${k} of filler.`, `Line ${k} of filler, edited.`);
  await fs.writeFile(file, edited);
  await app.waitFor(`text:Line ${k} of filler, edited.`);
  await app.wait(300);
  // Best effort: the view keeps its place in the changed part, six blocks early, so the block is still on screen.
  const after = top(app, `text:Line ${k} of filler, edited.`);
  expect(after).not.toBe(null);
  expect(after!).toBeGreaterThanOrEqual(before);
  expect(after!).toBeLessThan(list.y + list.height);
  await removeCopy(dir);
});

test("a deleted Markdown file stays rendered, marked gone", async () => {
  const dir = await copyFixture("md-gone", MARKDOWN_FIXTURE);
  const app = await openGuide(dir);
  await fs.unlink(`${dir}/guide.md`);
  await app.waitFor("label:Deleted or renamed on disk: showing the last text read");
  expect(app.shows("id:markdown-view")).toBe(true);
  expect(app.texts()).toContain("Guide");
  await removeCopy(dir);
});

test("switching keeps the place: the source opens at the block that was at the top", async () => {
  const app = await openFolder(MARKDOWN_FIXTURE);
  await app.press("text:big.md");
  await app.waitFor("text:A long plan");
  await app.scroll("id:markdown-list", 2000);
  await app.wait(300);
  await app.press("id:view-source");
  await app.waitFor("id:code-editor");
  await app.wait(300);
  // Not at the top any more: the first line is out of view, and is left only
  // in the sticky header, as the heading that holds the lines there.
  expect(app.shows("id:sticky:A long plan")).toBe(true);
  expect(app.texts().filter((t) => t === "# A long plan").length).toBe(1);
});

test("a 5,000-line Markdown file opens fast and scrolls to its end", async () => {
  let app!: Awaited<ReturnType<typeof openFolder>>;
  let launched = false;
  const opened = await bestOf(
    async () => {
      await app.press("text:big.md");
      await app.waitFor("text:A long plan");
      await app.waitFor("text:Overview");
    },
    {
      within: 1500,
      reset: async () => {
        if (launched) app.dispose();
        app = await openFolder(MARKDOWN_FIXTURE);
        launched = true;
      },
    },
  );
  expectWithinBudget("big.md: first blocks on screen after the press", opened.ms, 1500);

  // The test agent scrolls 10 points a frame: this is a smoke test, not a frame rate.
  await app.scroll("id:markdown-list", 3000);
  await app.waitFor("text:Section 5: the parser work");
});
