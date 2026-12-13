import { expect } from "nsh/test";
import { TextView } from "nsh/base";
import fs from "fs/promises";
import path from "path";
import { splitMarkdown } from "./blocks";
import { blockMap } from "./sourceMap";
import { SELECT_EVENT } from "./MarkdownView";
import type { RenderedSelection } from "./selection";
import { waitFor,
  copyFixture,
  MARKDOWN_FIXTURE,
  removeCopy,
  WORK,
  open,
  test,
  timed,
  median,
  expectWithinBudget,
} from "../testing/testing";

type App = Awaited<ReturnType<typeof open>>;

function native(folder: string, data: string) {
  return {
    "comonad-native": {
      "Folders.pick": () => null,
      "Launch.args": () => [folder],
      "Launch.cwd": () => "/",
      "Launch.storeDirForTests": () => `${data}/annotations`,
    },
  };
}

async function tempData(name: string): Promise<string> {
  const dir = path.join(WORK, `${name}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

async function start(folder: string, data: string, host = false): Promise<App> {
  await fs.writeFile(`${data}/settings.json`, JSON.stringify({ autoClose: false }, null, 2) + "\n");
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1200,
    height: 900,
    colorScheme: "light",
    modules: native(folder, data),
    ...(host ? { host: {} } : {}),
  });
  await app.waitFor("id:file-tree");
  return app;
}

async function openFile(app: App, file: string): Promise<void> {
  await app.press(`id:file-tree >> text:${file}`);
  await app.waitFor("id:markdown-view");
}

function editor(app: App): string {
  return app.value("id:code-editor") ?? "";
}

/** Every accessible name under `selector`: the rendered rows' text. */
function accessibleTexts(app: App, selector: string): string[] {
  const out: string[] = [];
  const walk = (node: { name?: string | null; children?: readonly unknown[] } | null) => {
    if (!node) return;
    if (node.name) out.push(node.name);
    for (const child of node.children ?? []) walk(child as { name?: string | null; children?: readonly unknown[] });
  };
  walk(app.accessibility(selector) as { name?: string | null; children?: readonly unknown[] } | null);
  return out;
}

/** The preview's text, as its rows show it. */
function previewTexts(app: App): string[] {
  return accessibleTexts(app, "id:markdown-list");
}

/** Whether `selector`'s view is laid out and not scrolled out of sight. */
function inView(app: App, selector: string): boolean {
  const layout = app.layout(selector);
  return layout !== null && !layout.clipped;
}

/** A section heading the preview has in view. */
function sectionInView(app: App): string | undefined {
  return (app.accessibility("id:markdown-list")?.children ?? [])
    .flatMap((c) => (c.role === "header" && c.name?.startsWith("Section") ? [c.name] : []))
    .find((name) => inView(app, `id:markdown-list >> text:${name}`));
}

/** The selection of `selected` in the rendered block that shows it, as the platform reports it. */
function selectionOf(source: string, selected: string): RenderedSelection {
  for (const b of splitMarkdown(source)) {
    const text = blockMap(TextView.parse(b.source), b.source).text;
    const at = text.indexOf(selected);
    if (at < 0) continue;
    return { text: selected, anchor: { key: b.key, offset: at }, focus: { key: b.key, offset: at + selected.length } };
  }
  throw new Error(`not in the rendered text: ${selected}`);
}

test("Preview, Split and Source switch with the buttons, Command+Shift+V and Command+K V", async () => {
  const folder = await copyFixture("split-modes", MARKDOWN_FIXTURE);
  const data = await tempData("split-modes-data");
  const app = await start(folder, data);
  try {
    await openFile(app, "guide.md");
    expect(app.accessibility("id:view-split")).not.toBe(null);

    await app.press("id:view-split");
    await app.waitUntil(() => app.accessibility("id:view-split")?.pressed === "true");
    expect(app.shows("id:markdown-view")).toBe(true);

    await app.press("id:view-source");
    await app.waitUntil(() => app.accessibility("id:view-source")?.pressed === "true");
    await app.waitFor("id:markdown-view", { state: "gone" });
    expect(app.shows("id:code-editor")).toBe(true);

    // Command+K V splits the preview to the side.
    await app.keyboard.press("mod+k");
    await app.keyboard.press("v");
    await app.waitUntil(() => app.accessibility("id:view-split")?.pressed === "true");
    await app.waitFor("id:markdown-view");
    expect(app.shows("id:code-editor")).toBe(true);

    // Command+Shift+V from split goes to the preview, then to the source.
    await app.keyboard.press("mod+shift+v");
    await app.waitUntil(() => app.accessibility("id:view-rendered")?.pressed === "true");
    await app.waitFor("id:code-editor", { state: "gone" });
    await app.keyboard.press("mod+shift+v");
    await app.waitUntil(() => app.accessibility("id:view-source")?.pressed === "true");
    await app.waitFor("id:markdown-view", { state: "gone" });
  } finally {
    app.dispose();
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("typing in the source updates the preview beside it at once", async () => {
  const folder = await copyFixture("split-typing", MARKDOWN_FIXTURE);
  const data = await tempData("split-typing-data");
  await fs.writeFile(path.join(folder, "note.md"), "# Note\n\nA line to change.");
  const app = await start(folder, data);
  try {
    await openFile(app, "note.md");
    await app.press("id:view-split");
    await app.waitUntil(() => app.accessibility("id:view-split")?.pressed === "true");
    await app.keyboard.press("mod+shift+e");
    await app.waitUntil(() => app.accessibility("id:toggle-edit")?.pressed === "true");
    await app.keyboard.press("mod+down");
    await app.wait(200);
    await app.type("id:code-editor", "Z");
    await app.waitUntil(() => previewTexts(app).some((text) => text.includes("A line to change.Z")));
  } finally {
    app.dispose();
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("a 26,000-line note's preview follows a keystroke within 150 ms", async () => {
  const folder = await copyFixture("split-speed", MARKDOWN_FIXTURE);
  const data = await tempData("split-speed-data");
  const lines: string[] = [];
  for (let i = 0; i < 6500; i++) lines.push(`## Section ${i}`, "", `A paragraph of section ${i}.`, "");
  await fs.writeFile(path.join(folder, "long.md"), `${lines.join("\n")}The end line.`);
  const app = await start(folder, data);
  try {
    await openFile(app, "long.md");
    await app.press("id:view-split");
    await app.waitUntil(() => app.accessibility("id:view-split")?.pressed === "true");
    await app.keyboard.press("mod+shift+e");
    await app.waitUntil(() => app.accessibility("id:toggle-edit")?.pressed === "true");
    await app.keyboard.press("mod+down");
    await app.wait(300);
    const type = async (mark: string, typed: string) => {
      await app.type("id:code-editor", mark);
      await app.waitUntil(() => previewTexts(app).some((text) => text.includes(`The end line.${typed}`)));
    };
    // Warm up, then the median keystroke.
    let typed = "";
    for (const mark of "123") await type(mark, (typed += mark));
    const times: number[] = [];
    for (const mark of "4567890ab") {
      typed += mark;
      times.push((await timed(() => type(mark, typed))).ms);
    }
    console.log(`split preview updates: ${times.map((t) => t.toFixed(0)).join("/")} ms`);
    expectWithinBudget("split preview follows a keystroke (median)", median(times), 150);
  } finally {
    app.dispose();
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("the source and the preview scroll together, both ways", async () => {
  const folder = await copyFixture("split-scroll", MARKDOWN_FIXTURE);
  const data = await tempData("split-scroll-data");
  const app = await start(folder, data);
  try {
    await openFile(app, "big.md");
    await app.press("id:view-split");
    await app.waitUntil(() => app.accessibility("id:view-split")?.pressed === "true");
    await app.wait(300);
    expect(app.shows("id:markdown-list >> text:A long plan")).toBe(true);

    // Source to preview: the preview's first block follows the source's line.
    // `app.scroll` drags 10 points a frame: far enough to pass a section, no
    // further, or the drag alone takes most of a minute on a busy machine.
    await app.scroll("id:code-editor", 1200);
    // The preview follows a moment later. The list keeps rows it has scrolled
    // past, so what counts is whether the first one is still in view.
    await waitFor(() => !inView(app, "id:markdown-list >> text:A long plan"), { app, what: "the preview following the source" });
    const shown = sectionInView(app);
    expect(shown).toBeTruthy();

    // Preview to source: a scroll of the preview brings the source to the
    // same line, so the source's rows show that section's heading.
    await app.scroll("id:markdown-list", 1500);
    // The heading is read again on each look: one read right after the scroll
    // may be from before the two sides have settled.
    await waitFor(
      () => {
        const later = sectionInView(app);
        return later !== undefined && later !== shown && app.shows(`id:code-editor >> text:## ${later}`);
      },
      { app, what: "the source following the preview" },
    );
  } finally {
    app.dispose();
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("find works in split, with the source's editor stepping the matches", async () => {
  const folder = await copyFixture("split-find", MARKDOWN_FIXTURE);
  const data = await tempData("split-find-data");
  const app = await start(folder, data);
  try {
    await openFile(app, "big.md");
    await app.press("id:view-split");
    await app.waitUntil(() => app.accessibility("id:view-split")?.pressed === "true");
    await app.keyboard.press("mod+f");
    await app.waitFor("id:find-bar");
    await app.type("id:find-input", "Section 5: the parser work");
    await app.waitUntil(() => app.texts().some((t) => /\d+ of \d+/.test(t)));
    expect(app.texts().some((t) => /1 of \d+/.test(t))).toBe(true);
    // Going to a match scrolls the source to it; the preview follows.
    await app.keyboard.press("enter");
    await app.wait(400);
    expect(app.shows("id:code-editor >> text:## Section 5: the parser work")).toBe(true);
  } finally {
    app.dispose();
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("an annotation's selection actions work in split's preview", async () => {
  const folder = await copyFixture("split-annotate", MARKDOWN_FIXTURE);
  const data = await tempData("split-annotate-data");
  const app = await start(folder, data, true);
  try {
    await openFile(app, "guide.md");
    await app.press("id:view-split");
    await app.waitUntil(() => app.accessibility("id:view-split")?.pressed === "true");
    const source = await fs.readFile(path.join(folder, "guide.md"), "utf8");
    await app.host.send(SELECT_EVENT, selectionOf(source, "A short guide with emphasis"));
    await app.waitFor("id:selection-actions");
    await app.press("id:annotate-comment");
    await app.waitFor("id:annotation-form");
    await app.press("id:annotation-cancel");
    await app.waitFor("id:annotation-form", { state: "gone" });
  } finally {
    app.dispose();
    await removeCopy(folder);
    await removeCopy(data);
  }
});
