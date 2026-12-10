import { expect, open, test } from "nsh/test";
import { TextView } from "nsh/base";
import fs from "fs/promises";
import { splitMarkdown } from "./markdown/blocks";
import { mermaidSource } from "./markdown/diagrams";
import type { RenderedSelection } from "./markdown/selection";
import { blockMap } from "./markdown/sourceMap";
import { SELECT_EVENT } from "./MarkdownView";
import { copyFixture, MARKDOWN_FIXTURE, removeCopy, WORK } from "./testing";

// Annotations in the rendered view of a Markdown file. A headless run selects
// nothing with the mouse or the keys (nor did the test agent's drags in a
// scrolled view on macOS: docs/nsh-spike-report.md, rough edge 3), so the
// tests send the view a selection as the platform reports one: the selected
// text, and each end as its block's key and the offset in that block's text.
// Each test works on a copy of the fixture of its own; the annotations are
// kept in memory.

function native(args: string[]) {
  return {
    "comonad-native": {
      "Folders.pick": () => null,
      "Launch.args": () => args,
      "Launch.cwd": () => "/",
    },
  };
}

type App = Awaited<ReturnType<typeof open>>;

async function openGuide(dir: string): Promise<App> {
  const app = await open("./App.tsx", { platform: "macos", width: 1100, height: 1400, modules: native([dir]), host: {} });
  await app.waitFor("id:file-tree");
  await app.press("text:guide.md");
  await app.waitFor("id:markdown-view");
  await app.waitFor("text:Guide");
  return app;
}

/** The selection of `selected` (its first copy) in the rendered block of `source` that shows it. */
function selectionOf(source: string, selected: string): RenderedSelection {
  for (const b of splitMarkdown(source)) {
    if (mermaidSource(b) !== null) continue;
    const text = blockMap(TextView.parse(b.source), b.source).text;
    const at = text.indexOf(selected);
    if (at < 0) continue;
    return { text: selected, anchor: { key: b.key, offset: at }, focus: { key: b.key, offset: at + selected.length } };
  }
  throw new Error(`not in the rendered text: ${selected}`);
}

/** The key of the block of `source` that starts at `line` (0-based). */
function keyAt(source: string, line: number): string {
  const b = splitMarkdown(source).find((x) => x.startLine === line);
  if (!b) throw new Error(`no block at line ${line}`);
  return b.key;
}

/** Selects as the platform would report it. */
async function select(app: App, selection: RenderedSelection | null): Promise<void> {
  await app.host.send(SELECT_EVENT, selection);
}

/** Starts an annotation of `kind` on `selection` with its button, writes `text` and saves it. */
async function annotate(app: App, selection: RenderedSelection, kind: "comment" | "deletion" | "insertion", text: string) {
  await select(app, selection);
  await app.waitFor("id:selection-actions");
  await app.press(`id:annotate-${kind}`);
  await app.waitFor("id:annotation-form");
  if (text) await app.type("id:annotation-input", text);
  await app.press("id:annotation-save");
  await app.waitFor("id:annotation-form", { state: "gone" });
}

/** What "Copy for agent" copies. */
async function copied(app: App): Promise<string> {
  await app.press("id:toggle-annotations");
  await app.waitFor("id:annotations-panel");
  await app.press("id:copy-for-agent");
  const text = app.clipboard() ?? "";
  await app.press("id:toggle-annotations");
  return text;
}

function top(app: App, selector: string): number {
  const layout = app.layout(selector);
  if (!layout) throw new Error(`not laid out: ${selector}`);
  return layout.y;
}

/** A card in the rendered view (the code view, hidden, has its own). */
const card = (line: number) => `id:markdown-view >> id:annotation:${line}`;

test("a comment on rendered text: highlighted, its card under the block, stored against the source; the file never changes", async () => {
  const dir = await copyFixture("md-annotate-comment", MARKDOWN_FIXTURE);
  const file = `${dir}/guide.md`;
  const source = await fs.readFile(file, "utf8");
  const bytes = await fs.readFile(file);
  const { mtimeMs } = await fs.stat(file);
  const app = await openGuide(dir);

  expect(app.shows("id:selection-actions")).toBe(false);
  // Across emphasis and inline code: the markup is part of the quote.
  await annotate(app, selectionOf(source, "strong text and inline"), "comment", "Why bold?");
  await app.waitFor(card(8));
  expect(app.texts()).toContain("Why bold?");
  // Under its paragraph, above the next heading.
  expect(top(app, card(8))).toBeGreaterThan(top(app, "id:md-block:7"));
  expect(top(app, card(8))).toBeLessThan(top(app, "text:Links"));
  // The quoted text is highlighted, the rest of the paragraph is not.
  expect(app.spanStyle("id:md-block:7 >> text:strong text").backgroundColor).toBeTruthy();
  expect(app.spanStyle("id:md-block:7 >> text:A short guide").backgroundColor ?? null).toBe(null);
  await app.waitFor("id:annotated:guide.md");
  // A tint of its own in the dark appearance.
  const light = app.spanStyle("id:md-block:7 >> text:strong text").backgroundColor;
  await app.setColorScheme("dark");
  await app.waitUntil(() => app.spanStyle("id:md-block:7 >> text:strong text").backgroundColor !== light);
  expect(app.spanStyle("id:md-block:7 >> text:strong text").backgroundColor).toBeTruthy();
  await app.setColorScheme("light");

  // Stored against the source: the export quotes the Markdown, at its source line.
  const text = await copied(app);
  expect(text).toContain("## `guide.md`");
  expect(text).toContain("Comment on line 8");
  expect(text).toContain("strong text** and `inline");
  expect(text).toContain("Why bold?");

  // The same annotation in the source.
  await app.press("id:view-source");
  await app.waitFor("id:code-editor");
  await app.waitFor("id:annotation:8");
  expect(app.texts()).toContain("Why bold?");

  await app.wait(600); // a few polls of the file
  expect(await fs.readFile(file)).toEqual(bytes);
  expect((await fs.stat(file)).mtimeMs).toBe(mtimeMs);
  await removeCopy(dir);
});

test("a selection sent while the rendered view is away reaches it when it comes back", async () => {
  const dir = await copyFixture("md-selection-away", MARKDOWN_FIXTURE);
  const source = await fs.readFile(`${dir}/guide.md`, "utf8");
  const app = await openGuide(dir);
  const selection = selectionOf(source, "emphasis");

  await app.press("id:view-source");
  await app.waitFor("id:code-editor");
  await select(app, selection);
  await app.press("id:view-rendered");
  await app.waitFor("id:markdown-view");
  await app.waitFor("id:selection-actions");
  await removeCopy(dir);
});

test("a suggested deletion is struck in red; a suggested insertion is a card under its block", async () => {
  const dir = await copyFixture("md-annotate-suggest", MARKDOWN_FIXTURE);
  const source = await fs.readFile(`${dir}/guide.md`, "utf8");
  const app = await openGuide(dir);

  await annotate(app, selectionOf(source, "emphasis"), "deletion", "");
  await app.waitFor("id:annotated:guide.md");
  const struck = app.spanStyle("id:md-block:7 >> text:emphasis");
  expect(struck.lineThrough).toBe(true);
  expect(struck.backgroundColor).toBeTruthy();
  // Red (#b91c1c): more red than green or blue.
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(struck.color.slice(i, i + 2), 16));
  expect(r).toBeGreaterThan(g);
  expect(r).toBeGreaterThan(b);
  expect(app.spanStyle("id:md-block:7 >> text:A short guide").lineThrough).toBe(false);
  // Every annotation has a card in the rendered view: there is no caret to open one.
  await app.waitFor(card(8));
  expect(app.texts()).toContain("Suggested deletion");

  // An insertion after a table row's text.
  await annotate(app, selectionOf(source, "big.md"), "insertion", "-v2");
  await app.waitFor(card(30));
  expect(app.texts()).toContain("Suggested insertion");
  expect(app.texts()).toContain("-v2");
  expect(top(app, card(30))).toBeGreaterThan(top(app, "text:5000"));
  expect(top(app, card(30))).toBeLessThan(top(app, "text:Code"));

  const text = await copied(app);
  expect(text).toContain("Suggested deletion, line 8\n\n```markdown\nemphasis\n```");
  expect(text).toContain("Insert in line 30, at column 9, between `| big.md` and");
  expect(text).toContain("-v2");
  await removeCopy(dir);
});

test("a selection in a code block annotates its code; one on a diagram's card, the diagram's source", async () => {
  const dir = await copyFixture("md-annotate-code", MARKDOWN_FIXTURE);
  const source = await fs.readFile(`${dir}/guide.md`, "utf8");
  const app = await openGuide(dir);

  await annotate(app, selectionOf(source, "greet(name: string)"), "comment", "Name it hello?");
  await app.waitFor(card(35));
  expect(top(app, card(35))).toBeGreaterThan(top(app, "id:md-block:33"));
  expect(app.spanStyle("id:md-block:33 >> text:greet(name: string)").backgroundColor).toBeTruthy();

  // Headless, the diagram shows its source: part of it selected stands for all of it.
  const mermaid = keyAt(source, 39);
  await annotate(app, { text: "A --> B", anchor: { key: mermaid, offset: 11 }, focus: { key: mermaid, offset: 18 } }, "comment", "Add C");
  await app.waitFor(card(42));
  expect(top(app, card(42))).toBeGreaterThan(top(app, "id:diagram:39"));
  expect(top(app, card(42))).toBeLessThan(top(app, "text:A quote, with a reference link."));

  const text = await copied(app);
  expect(text).toContain("greet(name: string)");
  expect(text).toContain("Comment on lines 41–42");
  expect(text).toContain("graph TD\n  A --> B");
  await removeCopy(dir);
});

test("a selection across blocks is one annotation; one that cannot be placed says so", async () => {
  const dir = await copyFixture("md-annotate-across", MARKDOWN_FIXTURE);
  const source = await fs.readFile(`${dir}/guide.md`, "utf8");
  const app = await openGuide(dir);

  const across: RenderedSelection = {
    text: "Guide\nA short guide",
    anchor: { key: keyAt(source, 5), offset: 0 },
    focus: { key: keyAt(source, 7), offset: 13 },
  };
  await annotate(app, across, "comment", "Intro");
  await app.waitFor(card(8));
  expect(await copied(app)).toContain("Guide\n\nA short guide");

  // The offsets name text that is not what was selected, and no copy of it is near: not placed.
  await select(app, { ...selectionOf(source, "inline code"), text: "nowhere to be found" });
  await app.waitFor("id:selection-unplaced");
  expect(app.shows("id:selection-actions")).toBe(false);
  expect(app.texts().some((t) => t.startsWith("This selection cannot be placed in the Markdown source"))).toBe(true);
  // The shortcut does nothing either.
  await app.keyboard.press("mod+alt+m");
  expect(app.shows("id:annotation-form")).toBe(false);
  // Nothing selected: nothing shown.
  await select(app, null);
  await app.waitFor("id:selection-unplaced", { state: "gone" });
  await removeCopy(dir);
});

test("the shortcuts start an annotation on the rendered selection, and Escape cancels it", async () => {
  const dir = await copyFixture("md-annotate-keys", MARKDOWN_FIXTURE);
  const source = await fs.readFile(`${dir}/guide.md`, "utf8");
  const app = await openGuide(dir);
  await select(app, selectionOf(source, "inline code"));
  await app.waitFor("id:selection-actions");
  await app.keyboard.press("mod+alt+d");
  await app.waitFor("id:annotation-form");
  // The form, not the actions, while it is open; the selection is gone.
  expect(app.shows("id:selection-actions")).toBe(false);
  expect(app.texts()).toContain("Suggested deletion");
  await app.keyboard.press("escape");
  await app.waitFor("id:annotation-form", { state: "gone" });
  expect(app.shows("id:annotated:guide.md")).toBe(false);
  await removeCopy(dir);
});

test("on a reload, rendered annotations follow their text; stale ones go to the bar", async () => {
  const dir = await copyFixture("md-annotate-reload", MARKDOWN_FIXTURE);
  const file = `${dir}/guide.md`;
  const source = await fs.readFile(file, "utf8");
  const app = await openGuide(dir);
  await annotate(app, selectionOf(source, "strong text"), "comment", "Follows");
  await annotate(app, selectionOf(source, "Markdown\t40"), "deletion", "gone soon");
  await app.waitFor(card(8));
  await app.waitFor(card(29));

  // Two lines added above, the deleted row changed.
  const edited = source.replace("# Guide\n", "# Guide\n\nAn intro.\n").replace("| guide.md | Markdown | 40 |", "| guide.md | Markdown | 41 |");
  await fs.writeFile(file, edited);
  await app.waitFor("text:An intro.", { timeout: 3000 });
  await app.waitFor(card(10));
  expect(app.shows(card(8))).toBe(false);
  expect(app.texts()).toContain("Follows");
  expect(app.spanStyle("text:strong text").backgroundColor).toBeTruthy();

  await app.waitFor("id:markdown-view");
  await app.waitFor("id:stale-bar");
  expect(app.texts()).toContain("1 annotation no longer matches the file");
  expect(app.shows(card(29))).toBe(false);
  expect(app.shows(card(31))).toBe(false);
  await app.press("id:stale-delete:0");
  await app.waitFor("id:stale-bar", { state: "gone" });
  expect(app.shows(card(10))).toBe(true);
  await removeCopy(dir);
});

test("an annotation made in the source shows rendered, where it is edited and deleted", async () => {
  const dir = await copyFixture("md-annotate-source", MARKDOWN_FIXTURE);
  const app = await openGuide(dir);
  await app.press("id:view-source");
  await app.waitFor("id:code-editor");
  // Line 10 (0-based 9): "## Links".
  await app.press("text:## Links");
  await app.keyboard.press("mod+up");
  for (let i = 0; i < 9; i++) await app.keyboard.press("down");
  await app.keyboard.press("home");
  await app.keyboard.press("shift+end");
  await app.keyboard.press("mod+alt+m");
  await app.waitFor("id:annotation-form");
  await app.type("id:annotation-input", "Rename the heading");
  await app.keyboard.press("mod+enter");
  await app.waitFor("id:annotation-form", { state: "gone" });

  await app.press("id:view-rendered");
  await app.waitFor(card(10));
  expect(app.texts()).toContain("Rename the heading");
  expect(app.spanStyle("id:md-block:9 >> text:Links").backgroundColor).toBeTruthy();

  await app.press("id:markdown-view >> id:edit:10");
  await app.waitFor("id:annotation-form");
  expect(app.value("id:annotation-input")).toBe("Rename the heading");
  await app.clear("id:annotation-input");
  await app.type("id:annotation-input", "Keep it");
  await app.keyboard.press("mod+enter");
  await app.waitFor("text:Keep it");
  expect(app.texts()).not.toContain("Rename the heading");

  await app.press("id:markdown-view >> id:delete:10");
  await app.waitFor(card(10), { state: "gone" });
  await app.waitFor("id:annotated:guide.md", { state: "gone" });
  expect(app.spanStyle("id:md-block:9 >> text:Links").backgroundColor ?? null).toBe(null);
  await removeCopy(dir);
});

// In a real window (`nsh test --target macos`): the platform's own selection,
// made with the keys after a press, in a rendered view scrolled far down. The
// test agent's drags do not select in a scrolled view (docs/nsh-spike-report.md,
// rough edge 3), and a real mouse is not available to a test.

/** The harness showing `text` as a Markdown file, or `null` when the run is headless. */
async function openOnScreen(name: string, text: string): Promise<{ app: App; dir: string } | null> {
  const dir = `${WORK}/md-annotate-${name}-${Date.now()}`;
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(`${dir}/doc.md`, text);
  const app = await open("./fixtures/markdown/AnnotateHarness.tsx", {
    platform: "macos",
    width: 1000,
    height: 900,
    colorScheme: "light",
    host: { params: { file: `${dir}/doc.md` } },
  });
  try {
    await app.screenshot(); // a headless run has none
  } catch {
    await removeCopy(dir);
    return null;
  }
  await app.waitFor("id:markdown-view");
  return { app, dir };
}

/** `quote` as it reads rendered: list markers, inline markup and line breaks dropped. */
const readable = (quote: string) =>
  quote
    .replace(/^\s*(?:[-*+]|\d+\.)\s+/gm, "")
    .replace(/\*\*|`|\[|\]\([^)]*\)/g, "")
    .replace(/\s+/g, " ")
    .trim();

test("on screen: text selected with the keys in a scrolled rendered view is annotated at its source", async () => {
  const source = await fs.readFile(`${MARKDOWN_FIXTURE}/big.md`, "utf8");
  const opened = await openOnScreen("scrolled", source);
  if (!opened) return;
  const { app, dir } = opened;
  await app.scroll("id:markdown-list", 4000);
  const list = app.layout("id:markdown-list")!;
  // A paragraph in view, away from the edges.
  const paragraph = app.texts().find((t) => {
    if (!t.startsWith("This section describes step")) return false;
    const l = app.layout(`text:${t}`);
    return l !== null && l.y > list.y + 40 && l.y + l.height < list.y + list.height - 40;
  });
  expect(paragraph).toBeTruthy();
  await app.drag(`text:${paragraph}`, { x: 2, y: 0 });
  for (let i = 0; i < 3; i++) await app.keyboard.press("shift+alt+right");
  await app.waitFor("id:selection-actions", { timeout: 3000 });
  // The press clears the platform's selection before the button hears it: the actions keep it.
  await app.press("id:annotate-comment");
  await app.waitFor("id:annotation-form");
  await app.type("id:annotation-input", "Checked on screen");
  await app.press("id:annotation-save");
  await app.waitFor("text:Checked on screen");
  const quotes = app.texts().find((t) => t.startsWith('"'))!;
  const quote = JSON.parse(quotes.split("\n")[0]) as string;
  console.log("selected in a scrolled view, stored quote:", JSON.stringify(quote));
  // Where the press lands decides what is selected (it may run into the next block): the
  // quote is that text as the source has it, which reads as the view shows it.
  expect(readable(quote).length).toBeGreaterThan(2);
  expect(source.includes(quote)).toBe(true);
  const shown = app
    .texts()
    .filter((t) => !/^[•◦▪]$/.test(t))
    .join(" ")
    .replace(/\s+/g, " ");
  expect(shown.includes(readable(quote))).toBe(true);

  // A suggested deletion in a code block, with the shortcut.
  const code = app.texts().find((t) => {
    if (!t.startsWith("export function step")) return false;
    const l = app.layout(`text:${t}`);
    return l !== null && l.y > list.y + 40 && l.y + l.height < list.y + list.height - 40;
  });
  expect(code).toBeTruthy();
  await app.drag(`text:${code}`, { x: 2, y: 0 });
  for (let i = 0; i < 2; i++) await app.keyboard.press("shift+alt+right");
  await app.waitFor("id:selection-actions", { timeout: 3000 });
  await app.keyboard.press("mod+alt+d");
  await app.waitFor("id:annotation-form");
  await app.type("id:annotation-input", "Not needed");
  await app.keyboard.press("mod+enter");
  await app.waitFor("text:Not needed");
  const second = JSON.parse(app.texts().find((t) => t.startsWith('"'))!.split("\n")[1]) as string;
  console.log("selected in a code block, stored quote:", JSON.stringify(second));
  expect(source.includes(second)).toBe(true);
  expect(code!.replace(/\s+/g, " ").includes(second.replace(/\s+/g, " ").trim())).toBe(true);

  await app.screenshot("docs/shots/markdown-annotate-scrolled-light.png");
  await app.setColorScheme("dark");
  await app.wait(500);
  await app.screenshot("docs/shots/markdown-annotate-scrolled-dark.png");
  await removeCopy(dir);
}, 120000);
