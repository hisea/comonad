import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { TextView } from "nsh/base";
import { splitMarkdown } from "./blocks";
import { SELECT_EVENT } from "./MarkdownView";
import type { RenderedSelection } from "./selection";
import { blockMap } from "./sourceMap";
import { calloutSource, obsidianDocument, OBSIDIAN_EXTENSIONS, stripObsidian } from "./obsidian";
import type { VaultState } from "./vault";
import { OBSIDIAN_FIXTURE, copyFixture, removeCopy, open, test } from "../testing/testing";

// A note of the Obsidian vault fixture, rendered: its properties, callouts,
// wikilinks, embeds, tags and inline syntax. The fixture is only read; tests
// that annotate work on a copy of their own.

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

// Tall enough for all of Home to be on screen, so the list mounts every row the
// tests read: `app.scroll` drags 10 points a frame, and dragging to the end of
// a note took most of a minute on a busy machine.
const HEIGHT = 6000;

async function openHome(dir = OBSIDIAN_FIXTURE): Promise<App> {
  const app = await open("../App.tsx", { platform: "macos", width: 1100, height: HEIGHT, modules: native([dir]), host: {} });
  await app.waitFor("id:file-tree");
  await app.press("text:Home.md");
  await app.waitFor("id:markdown-view");
  await app.waitFor("text:Vault Home");
  await app.waitUntil(() => app.shows("id:md-properties"));
  return app;
}

/** Waits until Home's last rows are mounted. */
async function lastRows(app: App): Promise<void> {
  await app.waitUntil(() => app.texts().some((text) => text.includes("the inline note")));
}

function top(app: App, selector: string): number {
  const layout = app.layout(selector);
  if (!layout) throw new Error(`not laid out: ${selector}`);
  return layout.y;
}

async function select(app: App, selection: RenderedSelection | null): Promise<void> {
  await app.host.send(SELECT_EVENT, selection);
}

/** A vault that resolves nothing: enough to draw a note's blocks for a selection. */
function emptyVault(): VaultState {
  return {
    root: "/vault",
    vault: true,
    attachmentFolder: "",
    version: () => 1,
    resolve: (name, anchor) => ({ path: null, anchor, name, note: true }),
    resolveAttachment: (name) => ({ path: null, anchor: null, name, note: false }),
    backlinks: async () => [],
    unlinked: async () => [],
    text: () => null,
    load: async () => null,
    dispose: () => {},
    release: () => {},
  };
}

/** The selection of `selected` (its first copy) in the rendered block of `source` that shows it. */
function selectionOf(source: string, selected: string): RenderedSelection {
  const vault = emptyVault();
  for (const b of splitMarkdown(stripObsidian(source))) {
    const parsed = TextView.parse(calloutSource(stripObsidian(b.source)), { math: true }, OBSIDIAN_EXTENSIONS);
    const doc = obsidianDocument(parsed, { vault, file: "/vault/Home.md" });
    const text = blockMap(doc, b.source).text;
    const at = text.indexOf(selected);
    if (at < 0) continue;
    return { text: selected, anchor: { key: b.key, offset: at }, focus: { key: b.key, offset: at + selected.length } };
  }
  throw new Error(`not in the rendered text: ${selected}`);
}

async function annotate(app: App, selection: RenderedSelection, text: string) {
  await select(app, selection);
  await app.waitFor("id:selection-actions");
  await app.press("id:annotate-comment");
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

test("a note shows its properties, callouts, highlights, tags, tasks, footnotes and math", async () => {
  const app = await openHome();
  await lastRows(app);
  // The embeds load in the background and move the rows below them: the first
  // callout can mount a frame after the last row.
  await app.waitUntil(() => app.texts().includes("A note"));
  const texts = app.texts();
  // Properties: a table at the top, tags as chips, a checkbox and a date.
  expect(texts).toContain("Vault home");
  expect(texts).toContain("#home");
  expect(texts).toContain("#obsidian/vault");
  expect(texts).toContain("2026-12-11");
  expect(texts).toContain("☐");
  // The alias link in the properties resolves.
  expect(texts).toContain("Note");
  // Callouts keep their title and body, and every type reads.
  expect(texts).toContain("A note");
  expect(texts).toContain("A note");
  expect(texts.some((t) => t.includes("Warning"))).toBe(true);
  expect(texts.some((t) => t.includes("The body of a note callout."))).toBe(true);
  expect(texts.some((t) => t.includes("This body is collapsed at first."))).toBe(false);
  // Inline syntax: the highlight's text, the hidden comment's gone, the tag, the tasks and footnotes.
  expect(texts.some((t) => t.includes("highlighted phrase"))).toBe(true);
  expect(texts.some((t) => t.includes("hidden comment"))).toBe(false);
  expect(texts.some((t) => t.includes("#nested/tags"))).toBe(true);
  expect(texts).toContain("the inline note");
  expect(texts.some((t) => t.includes("x^2 + y^2"))).toBe(true);
  // Other task statuses stay task items, with the status character visible.
  expect(texts.some((t) => t.includes("/ partial"))).toBe(true);
  expect(texts.some((t) => t.includes("[/] partial"))).toBe(false);
  // A standard Markdown link still works.
  expect(texts.some((t) => t.includes("Standard Markdown"))).toBe(true);
});

test("an inline tag list in the properties is chips, and one opens Search in Files", async () => {
  const app = await openHome();
  await app.press("text:an alias");
  await app.waitFor("text:The note at the vault's top level.");
  await app.waitUntil(() => app.shows("id:md-properties"));
  expect(app.texts()).toContain("#note");
  expect(app.texts()).toContain("#sample");
  await app.press("text:#note");
  await app.waitFor("id:search-files-panel");
  expect(app.value("id:search-files-input")).toBe("#note");
});

test("a wikilink opens its note; a missing one is dimmed and says so", async () => {
  const app = await openHome();
  // The alias link to Note opens the note, rendered.
  await app.press("text:an alias");
  await app.waitFor("text:The note at the vault's top level.");
  expect(app.texts()).toContain("Note.md");
  // Back, and to a missing note: nothing opens, a notice says why.
  await app.keyboard.press("ctrl+minus");
  await app.waitFor("text:Vault Home");
  await app.press("text:Missing Note");
  await app.waitFor("id:link-notice");
  expect(app.texts()).toContain("No note named Missing Note");
  expect(app.texts()).toContain("Vault Home");
});

test("a tag opens Search in Files with the tag", async () => {
  const app = await openHome();
  await app.waitUntil(() => app.texts().some((text) => text.includes("#nested/tags")));
  await app.press("text:#nested/tags");
  await app.waitFor("id:search-files-panel");
  expect(app.value("id:search-files-input")).toBe("#nested/tags");
});

test("a note embed shows the note's section in a framed box, and an image embed shows the image", async () => {
  const app = await openHome();
  // The embeds load in the background, each on its own.
  await app.waitUntil(() =>
    ["The note at the vault's top level.", "A heading an embed can show."].every((text) => app.texts().includes(text)),
  );
  // The full-note embed shows the note's heading and text, with its name as the link.
  expect(app.texts()).toContain("The note at the vault's top level.");
  expect(app.shows("id:obsidian-note-embed")).toBe(true);
  // A heading section shows only that section.
  expect(app.texts()).toContain("A heading an embed can show.");
  // An image embed is an image, not a link.
  expect(app.shows("text:image.png")).toBe(false);
});

test("callouts nest, and two notes that embed each other stop at the cycle", async () => {
  const app = await openHome();
  await app.press("text:Nested.md");
  await app.waitFor("text:Outer body.");
  expect(app.texts()).toContain("Nested");
  expect(app.texts()).toContain("Outer body.");
  expect(app.texts()).toContain("Inner body.");
  expect(app.texts()).toContain("Deepest body.");

  await app.press("text:Cycle A.md");
  await app.waitFor("text:Cycle A");
  await app.waitUntil(() => app.texts().some((t) => t.includes("would contain itself")));
});

test("a folded callout opens on a press", async () => {
  const app = await openHome();
  await app.press("text:Fold.md");
  await app.waitFor("text:Fold");
  expect(app.texts().some((t) => t.includes("Hidden until the callout is pressed."))).toBe(false);
  await app.press("text:Warning");
  await app.waitUntil(() => app.texts().some((t) => t.includes("Hidden until the callout is pressed.")));
});

test("an embed stops at three notes deep", async () => {
  const app = await openHome();
  await app.press("text:Deep 1.md");
  await app.waitFor("text:The fourth note.");
  // Three notes deep, the fourth link still shows; the fifth note's body does not.
  expect(app.texts()).toContain("Deep 5");
  expect(app.texts()).not.toContain("The fifth note.");
  expect(app.texts().some((t) => t.includes("Too many embedded notes deep"))).toBe(true);
});

test("an annotation on rendered Obsidian text anchors to the source line", async () => {
  const dir = await copyFixture("obsidian-annotate", OBSIDIAN_FIXTURE);
  const file = path.join(dir, "Home.md");
  const source = await fs.readFile(file, "utf8");
  const app = await openHome(dir);
  try {
    await annotate(app, selectionOf(source, "The body of a note callout."), "Check the callout");
    // The callout's body starts at its source line.
    const line = source.split("\n").findIndex((l) => l.includes("The body of a note callout."));
    expect(line).toBeGreaterThan(0);
    await app.waitUntil(() => app.texts().includes("Check the callout"));
    const copiedText = await copied(app);
    // The stored annotation is on the source line of the quoted text, with the quote as written.
    expect(copiedText).toContain(`Comment on line ${line + 1}`);
    expect(copiedText).toContain("The body of a note callout.");
    expect(copiedText).toContain("Check the callout");
    // The file on disk is untouched.
    expect(await fs.readFile(file, "utf8")).toBe(source);
  } finally {
    await removeCopy(dir);
  }
});

test("invalid YAML front matter shows the raw block", async () => {
  const dir = await copyFixture("obsidian-bad-properties", OBSIDIAN_FIXTURE);
  await fs.writeFile(path.join(dir, "Bad.md"), "---\nnot: [valid\n---\n\nBody after it.\n");
  const app = await openHome(dir);
  await app.press("text:Bad.md");
  await app.waitFor("id:md-properties-raw");
  expect(app.texts()).toContain("not: [valid");
  await removeCopy(dir);
});
