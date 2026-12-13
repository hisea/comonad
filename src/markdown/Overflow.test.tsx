// Code blocks and tables wider than the column stay in it: each scrolls inside
// its own box, and a code block can wrap and be copied. A headless run checks
// the layout; the screenshots in docs/screenshots/markdown-overflow/ are taken
// on a real platform:
//
//     nsh test --target macos src/markdown/Overflow.test.tsx
//
// Each test opens a copy of the fixture, as a vault when asked.

import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { copyFixture, removeCopy, settleForScreenshot, test, open, WORK } from "../testing/testing";

const FIXTURE = decodeURIComponent(new URL("../../fixtures/markdown-overflow", import.meta.url).pathname);
const SHOTS = "docs/screenshots/markdown-overflow";

type App = Awaited<ReturnType<typeof open>>;

/** The heading the long line, the table and a paragraph are found by. */
const PARAGRAPH = "id:markdown-view >> text:A paragraph before the block, to show the width of the text column.";
const TABLE = 13;

async function openFile(
  dir: string,
  file: string,
  { highlighter, scheme = "light" }: { highlighter?: "nsh"; scheme?: "light" | "dark" } = {},
): Promise<App> {
  const data = `${dir}-data`;
  await fs.mkdir(data, { recursive: true });
  if (highlighter) await fs.writeFile(`${data}/settings.json`, JSON.stringify({ highlighter }));
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1100,
    height: 900,
    colorScheme: scheme,
    host: { params: { folder: dir, storeDir: `${data}/annotations` } },
  });
  await app.waitFor("id:file-tree");
  await app.press(`id:tree-row:${file}`);
  await app.waitFor("id:markdown-view");
  return app;
}

/** Runs `body` on a copy of the fixture, then removes it. */
async function withCopy(name: string, body: (dir: string) => Promise<void>): Promise<void> {
  const dir = await copyFixture(`overflow-${name}`, FIXTURE);
  try {
    await body(dir);
  } finally {
    await removeCopy(dir);
    await removeCopy(`${dir}-data`);
  }
}

function box(app: App, selector: string) {
  const layout = app.layout(selector);
  if (!layout) throw new Error(`${selector} is not on screen`);
  return layout;
}

/** `inner` starts and ends within `outer`. */
function expectWithin(app: App, inner: string, outer: { x: number; width: number }) {
  const b = box(app, inner);
  expect(b.x).toBeGreaterThanOrEqual(outer.x - 0.5);
  expect(b.x + b.width).toBeLessThanOrEqual(outer.x + outer.width + 0.5);
}

/** `content` is wider than the box it scrolls in, and a scroll of that box moves it. */
async function expectScrolls(app: App, scroller: string, content: string) {
  const view = box(app, scroller);
  const before = box(app, content);
  expect(before.width).toBeGreaterThan(view.width);
  await app.scroll(scroller, before.width);
  const after = box(app, content);
  // All the way: the content's right edge is at the box's.
  expect(Math.abs(after.x + after.width - (view.x + view.width))).toBeLessThan(2);
}

test("a long line and a wide table stay in the column and scroll to their ends", async () => {
  await withCopy("scroll", async (dir) => {
    const app = await openFile(dir, "overflow.md");
    await app.waitFor("id:markdown-code-hscroll");
    const column = box(app, PARAGRAPH);
    // The paragraph is as wide as the column.
    expect(column.width).toBe(760);
    expectWithin(app, "id:markdown-code", column);
    expectWithin(app, "id:markdown-code-hscroll", column);
    await expectScrolls(app, "id:markdown-code-hscroll", "id:markdown-code-body");
    expectWithin(app, `id:md-table-scroll:${TABLE}`, column);
    await expectScrolls(app, `id:md-table-scroll:${TABLE}`, `id:md-block:${TABLE}`);
  });
});

test("a table's cells wrap at about 40 characters", async () => {
  await withCopy("cells", async (dir) => {
    const app = await openFile(dir, "overflow.md");
    await app.waitFor(`id:md-table-scroll:${TABLE}`);
    const cell = box(app, "text:None worth naming for a viewer that only reads");
    const long = box(app, "text:Multi-line insertions are drawn as a block under the anchor line, not as selectable code");
    expect(long.width).toBeLessThanOrEqual(40 * 0.5 * 16 + 0.5);
    expect(long.height).toBeGreaterThan(cell.height);
  });
});

test("Copy gives the block's exact source and says so for a moment", async () => {
  await withCopy("copy", async (dir) => {
    const app = await openFile(dir, "overflow.md");
    await app.waitFor("id:markdown-code-copy");
    const source = (await fs.readFile(`${dir}/overflow.md`, "utf8")).split("```sh\n")[1].split("\n```")[0];
    expect(source).toContain("\n\tindented with a tab\n    indented with spaces");
    await app.press("id:markdown-code-copy");
    await app.waitFor("text:Copied");
    expect(app.clipboard()).toBe(source);
    expect(app.accessibility("id:markdown-code-copy")?.name).toBe("Copied");
    await app.waitFor("text:Copied", { state: "gone" });
    expect(app.accessibility("id:markdown-code-copy")?.name).toBe("Copy");
  });
});

test("Copy keeps tabs, leading spaces and blank lines, and drops a list's indent", async () => {
  await withCopy("exact", async (dir) => {
    const app = await openFile(dir, "copies.md");
    await app.waitFor("id:md-block:2");
    await app.press("id:md-block:2 >> id:markdown-code-copy");
    await app.waitFor("text:Copied");
    // The fence's lines; the line break before the closing fence is not one of them.
    expect(app.clipboard()).toBe("  two spaces first\n\ttab first\n\ninside a blank line above\n");
    await app.press("id:md-block:10 >> id:markdown-code-copy");
    await app.waitUntil(() => app.clipboard() === "indented in a list\n    four more");
  });
});

test("Copy shows on hover and on keyboard focus, and Tab reaches it", async () => {
  await withCopy("focus", async (dir) => {
    const app = await openFile(dir, "overflow.md");
    await app.waitFor("id:markdown-code-copy");
    const opacity = () => app.viewStyle("id:markdown-code-copy")!.effectiveOpacity;
    expect(opacity()).toBe(0);
    await app.hover("id:markdown-code");
    expect(opacity()).toBe(1);
    await app.hover(PARAGRAPH);
    expect(opacity()).toBe(0);
    // Tab comes to the block's first button, Wrap lines: the keyboard is in the block, so both show.
    for (let i = 0; i < 60 && opacity() === 0; i++) await app.keyboard.press("tab");
    expect(opacity()).toBe(1);
    // The next one is Copy.
    await app.keyboard.press("tab");
    await app.keyboard.press("enter");
    await app.waitFor("text:Copied");
  });
});

test("Wrap lines keeps the block in the column, and stays on for the next file", async () => {
  await withCopy("wrap", async (dir) => {
    const app = await openFile(dir, "overflow.md");
    await app.waitFor("id:markdown-code-wrap");
    const column = box(app, PARAGRAPH);
    const scrolling = box(app, "id:markdown-code");
    await app.press("id:markdown-code-wrap");
    try {
      expect(app.shows("id:markdown-code-hscroll")).toBe(false);
      expectWithin(app, "id:markdown-code-body", column);
      expect(box(app, "id:markdown-code").height).toBeGreaterThan(scrolling.height);
      expect(app.accessibility("id:markdown-code-wrap")?.pressed).toBe("true");
      await app.press("id:tree-row:long.md");
      await app.waitFor("text:Long");
      await app.waitFor("id:markdown-code-scroll");
      expect(app.shows("id:markdown-code-hscroll")).toBe(false);
      // A long fence that wraps draws the rows in view, within the block.
      const block = box(app, "id:markdown-code");
      expectWithin(app, "text:line 0", block);
      expect(app.shows("text:line 299")).toBe(false);
      await app.scroll("id:markdown-code-scroll", 100_000);
      await app.waitFor("text:line 299");
    } finally {
      await app.press("id:markdown-code-wrap");
    }
  });
});

test("a long fence scrolls sideways as far as its longest line, whichever rows are drawn", async () => {
  await withCopy("long", async (dir) => {
    const app = await openFile(dir, "long.md");
    await app.waitFor("id:markdown-code-scroll");
    const width = box(app, "id:markdown-code-body").width;
    expectWithin(app, "id:markdown-code-hscroll", box(app, "id:markdown-code"));
    expect(width).toBeGreaterThan(box(app, "id:markdown-code").width);
    await app.scroll("id:markdown-code-scroll", 100_000);
    await app.waitFor("text:line 299");
    expect(box(app, "id:markdown-code-body").width).toBe(width);
    // Wrapped, then not: each starts at the top again, with its rows drawn.
    await app.press("id:markdown-code-wrap");
    try {
      await app.waitFor("text:line 0");
      await app.scroll("id:markdown-code-scroll", 100_000);
      await app.waitFor("text:line 299");
    } finally {
      await app.press("id:markdown-code-wrap");
    }
    await app.waitFor("text:line 0");
  });
});

test("the split preview scrolls its code and tables inside its own column", async () => {
  await withCopy("split", async (dir) => {
    const app = await openFile(dir, "overflow.md");
    await app.press("id:view-split");
    await app.waitFor("id:markdown-code-hscroll");
    const column = box(app, PARAGRAPH);
    expect(column.width).toBeLessThan(760);
    expectWithin(app, "id:markdown-code", column);
    await expectScrolls(app, "id:markdown-code-hscroll", "id:markdown-code-body");
    expectWithin(app, `id:md-table-scroll:${TABLE}`, column);
    await expectScrolls(app, `id:md-table-scroll:${TABLE}`, `id:md-block:${TABLE}`);
    await app.press("id:markdown-code-copy");
    await app.waitFor("text:Copied");
  });
});

test("in a vault, a table in a list and code in a callout stay in the column", async () => {
  await withCopy("vault", async (dir) => {
    await fs.mkdir(`${dir}/.obsidian`, { recursive: true });
    const app = await openFile(dir, "nested.md");
    await app.waitFor("id:obsidian-callout");
    await app.waitFor("id:markdown-code-hscroll");
    const column = box(app, "id:md-block:2");
    expect(column.width).toBe(760);
    expectWithin(app, "id:obsidian-callout", column);
    expectWithin(app, "id:markdown-code", box(app, "id:obsidian-callout"));
    await expectScrolls(app, "id:markdown-code-hscroll", "id:markdown-code-body");
  });
});

test("in a vault, a table in a list, a quote, a callout or an embed has the same columns and scroll", async () => {
  await withCopy("inside", async (dir) => {
    await fs.mkdir(`${dir}/.obsidian`, { recursive: true });
    const app = await openFile(dir, "inside.md");
    for (const [place, block] of [["list", 2], ["quote", 8], ["callout", 14], ["embed", 19]] as const) {
      await app.waitFor(`id:md-block:${block}`);
      const scroll = `id:md-block:${block} >> id:md-nested-table-scroll`;
      await app.waitFor(scroll);
      const cell = box(app, `text:${place} A: a sentence long enough to need a second line in its column`);
      expect(cell.width).toBeLessThanOrEqual(40 * 0.5 * 16 + 0.5);
      // Six long columns: six times 40 characters and their padding, past the column of text.
      expectWithin(app, scroll, box(app, `id:md-block:${block}`));
      // And the box has the room of the column, less what the block around it takes.
      expect(box(app, scroll).width).toBeGreaterThan(700);
      expect(box(app, `id:md-block:${block}`).width).toBeLessThanOrEqual(760);
      expect(box(app, `${scroll} >> id:md-nested-table`).width).toBeGreaterThanOrEqual(6 * 344);
      await expectScrolls(app, scroll, `${scroll} >> id:md-nested-table`);
    }
  });
});

test("in the split preview, an embedded note's table stays in the narrower column", async () => {
  await withCopy("split-embed", async (dir) => {
    await fs.mkdir(`${dir}/.obsidian`, { recursive: true });
    const app = await openFile(dir, "inside.md");
    await app.press("id:view-split");
    const scroll = "id:md-block:19 >> id:md-nested-table-scroll";
    await app.waitFor(scroll);
    const column = box(app, "id:markdown-view >> id:md-block:2");
    expect(column.width).toBeLessThan(760);
    expectWithin(app, "id:md-block:19 >> id:obsidian-note-embed", column);
    expectWithin(app, scroll, column);
    await expectScrolls(app, scroll, "id:md-block:19 >> id:md-nested-table");
  });
});

test("with nsh's highlighter a code block scrolls, wraps and copies the same", async () => {
  await withCopy("nsh", async (dir) => {
    const app = await openFile(dir, "overflow.md", { highlighter: "nsh" });
    await app.waitFor("id:markdown-code-hscroll");
    const column = box(app, PARAGRAPH);
    expectWithin(app, "id:markdown-code", column);
    await expectScrolls(app, "id:markdown-code-hscroll", "id:markdown-code-body");
    await app.press("id:markdown-code-wrap");
    try {
      expectWithin(app, "id:markdown-code-body", column);
    } finally {
      await app.press("id:markdown-code-wrap");
    }
    await app.press("id:markdown-code-copy");
    await app.waitFor("text:Copied");
    expect(app.clipboard()?.startsWith("cd spike\nnsh package")).toBe(true);
  });
});

/** Set once a screenshot has said this run cannot draw. */
let headless = false;

for (const [theme, scheme] of [["paper", "light"], ["night", "dark"]] as const) {
  test(`on screen: overflowing blocks in ${theme} ${scheme}`, async () => {
    if (headless) return;
    const data = path.join(WORK, `overflow-shot-${theme}-data`);
    await fs.mkdir(data, { recursive: true });
    await fs.writeFile(`${data}/settings.json`, JSON.stringify({ themeLight: theme, themeDark: theme, appearance: scheme }));
    let app: App;
    try {
      app = await open("../App.tsx", {
        platform: "macos",
        width: 1100,
        height: 900,
        colorScheme: scheme,
        host: { params: { folder: FIXTURE, storeDir: `${data}/annotations` } },
      });
    } catch (e) {
      if ((e as { code?: string }).code !== "ERR_NSH_TEST_UNSUPPORTED") throw e;
      await removeCopy(data);
      return;
    }
    const shot = async (name: string) => {
      await settleForScreenshot(app);
      try {
        await app.screenshot(`${SHOTS}/${theme}-${scheme}-${name}.png`);
      } catch (e) {
        if (!String(e).includes("needs a real platform")) throw e;
        headless = true;
      }
    };
    try {
      await app.waitFor("id:file-tree");
      await app.press("id:tree-row:overflow.md");
      await app.waitFor("id:markdown-code-hscroll");
      await app.hover("id:markdown-code");
      await shot("1-start");
      if (headless) return;
      await app.scroll("id:markdown-code-hscroll", 500);
      await app.scroll(`id:md-table-scroll:${TABLE}`, 2000);
      await app.hover(`id:md-table-scroll:${TABLE}`);
      await shot("2-scrolled");
      await app.press("id:markdown-code-wrap");
      try {
        await app.hover("id:markdown-code");
        await shot("3-wrapped");
      } finally {
        await app.press("id:markdown-code-wrap");
      }
    } finally {
      app.dispose();
      await removeCopy(data);
    }
  }, 120_000);
}
