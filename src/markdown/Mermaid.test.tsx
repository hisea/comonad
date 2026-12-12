import { expect } from "nsh/test";
import fs from "fs/promises";
import { copyFixture, removeCopy, WORK, open, test } from "../testing/testing";

// Diagrams are drawn by a web view, which a headless run does not load: there,
// a diagram shows its source. The tests that need drawn diagrams, and the
// screenshots in docs/shots/, run on a real platform:
//
//     nsh test --target macos Mermaid.test.tsx
//
// Headless, those end at once; on a real platform, the headless ones do.

const FIXTURE = decodeURIComponent(new URL("../../fixtures/mermaid", import.meta.url).pathname);
// Relative to where `nsh test` runs: the repository root.
const SHOTS = "docs/shots";

/** The source line (from 0) of the fixture's flowchart. */
const FLOWCHART = 6;

type App = Awaited<ReturnType<typeof open>>;

function native(args: string[]) {
  return {
    "comonad-native": {
      "Folders.pick": () => null,
      "Launch.args": () => args,
      "Launch.cwd": () => "/",
    },
  };
}

/** The app showing the fixture's `diagrams.md` (of `dir`); `null` on a real platform, which has no stand-ins for native modules. */
async function openDiagrams(dir = FIXTURE): Promise<App | null> {
  let app: App;
  try {
    app = await open("../App.tsx", { platform: "macos", width: 1000, height: 900, modules: native([dir]) });
  } catch (e) {
    if ((e as { code?: string }).code === "ERR_NSH_TEST_UNSUPPORTED") return null;
    throw e;
  }
  await app.waitFor("id:file-tree");
  await app.press("text:diagrams.md");
  await app.waitFor("id:markdown-view");
  return app;
}

test("a Mermaid block is a card holding its source, which can be copied", async () => {
  const app = await openDiagrams();
  if (!app) return;
  const id = `diagram:${FLOWCHART}`;
  await app.waitFor(`id:${id}`);
  const lines = (await fs.readFile(`${FIXTURE}/diagrams.md`, "utf8")).split("\n");
  const source = lines.slice(FLOWCHART + 1, FLOWCHART + 6).join("\n");
  expect(source.startsWith("flowchart LR\n")).toBe(true);
  expect(app.texts()).toContain(source);
  // Not drawn: no picture, and nothing to toggle.
  expect(app.shows(`id:${id}-picture`)).toBe(false);
  expect(app.shows(`id:${id}-toggle`)).toBe(false);
  await app.press(`id:${id}-copy`);
  await app.waitFor("text:Copied");
  expect(app.clipboard()).toBe(source);
  expect(app.shows("label:Mermaid diagram")).toBe(true);
});

test("a diagram block edited on disk shows its new source", async () => {
  const dir = await copyFixture("mermaid-reload", FIXTURE);
  try {
    const app = await openDiagrams(dir);
    if (!app) return;
    await app.waitFor(`id:diagram:${FLOWCHART}`);
    const file = `${dir}/diagrams.md`;
    const text = await fs.readFile(file, "utf8");
    await fs.writeFile(file, text.replace("Agent[Coding agent]", "Agent[An agent]"));
    await app.waitUntil(() => app.texts().some((t) => t.includes("Agent[An agent]")), { timeout: 5000 });
    expect(app.texts().some((t) => t.startsWith("sequenceDiagram\n"))).toBe(true);
  } finally {
    await removeCopy(dir);
  }
});

test("a Mermaid fence nested in a list or a quote is a diagram too", async () => {
  const dir = await copyFixture("mermaid-nested", FIXTURE);
  try {
    await fs.writeFile(
      `${dir}/diagrams.md`,
      [
        "# Nested",
        "",
        "- A diagram in a list item:",
        "",
        "  ```mermaid",
        "  flowchart LR",
        "    X --> Y",
        "  ```",
        "",
        "> A diagram in a quote:",
        ">",
        "> ```mermaid",
        "> flowchart LR",
        ">   Z --> W",
        "> ```",
        "",
      ].join("\n"),
    );
    const app = await openDiagrams(dir);
    if (!app) return;
    await app.waitUntil(() => app.count("label:Mermaid diagram") === 2, { timeout: 3000 });
    expect(app.texts()).toContain("A diagram in a list item:");
    expect(app.texts()).toContain("A diagram in a quote:");
    expect(app.texts().some((t) => t.includes("X --> Y"))).toBe(true);
    expect(app.texts().some((t) => t.includes("Z --> W"))).toBe(true);
  } finally {
    await removeCopy(dir);
  }
});

// On a real platform.

/** The fixture's sections ("## Flowchart" and what follows), by their title. */
async function sections(): Promise<Map<string, string>> {
  const text = await fs.readFile(`${FIXTURE}/diagrams.md`, "utf8");
  const out = new Map<string, string>();
  for (const part of text.split(/^(?=## )/m).slice(1)) out.set(part.split("\n")[0].slice(3), part.trimEnd());
  return out;
}

/** A Markdown file of the fixture's sections named by `titles`, and the ids of their diagram cards. */
async function pageOf(titles: readonly string[]): Promise<{ text: string; ids: string[] }> {
  const all = await sections();
  const text = `# Diagrams\n\n${titles.map((t) => all.get(t)!).join("\n\n")}\n`;
  const ids: string[] = [];
  text.split("\n").forEach((l, i) => l.startsWith("```mermaid") && ids.push(`diagram:${i}`));
  return { text, ids };
}

/**
 * A harness showing `text` as a Markdown file: there, the app cannot be given
 * a folder (no stand-ins for native modules). `null` when the run is headless.
 */
async function openOnScreen(
  name: string,
  text: string,
  { width = 1000, height = 900, colorScheme = "light" as "light" | "dark" } = {},
): Promise<App | null> {
  const dir = `${WORK}/mermaid-${name}-${Date.now()}`;
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(`${dir}/diagrams.md`, text);
  const app = await open("../../fixtures/mermaid/Harness.tsx", {
    platform: "macos",
    width,
    height,
    colorScheme,
    host: { params: { file: `${dir}/diagrams.md` } },
  });
  try {
    await app.screenshot(); // a headless run has none
  } catch {
    await removeCopy(dir);
    return null;
  }
  await app.waitFor("id:markdown-view");
  return app;
}

/** Waits until the cards `ids` are drawn (they have a toggle) or, `failing`, show Mermaid's message. */
async function waitDrawn(app: App, ids: readonly string[], failing: readonly string[] = []) {
  for (const id of ids) {
    await app.waitFor(failing.includes(id) ? `id:${id}-error` : `id:${id}-toggle`, { timeout: 30000 });
  }
  // The pictures report their heights.
  await app.wait(700);
}

/** Checks that the picture of card `id` is inside its card, not clipped, as wide as the card allows. */
function expectFits(app: App, id: string) {
  const card = app.layout(`id:${id}`)!;
  const picture = app.layout(`id:${id}-picture`)!;
  expect(picture.height).toBeGreaterThan(40);
  expect(picture.y).toBeGreaterThanOrEqual(card.y);
  expect(picture.y + picture.height).toBeLessThanOrEqual(card.y + card.height);
  expect(picture.x + picture.width).toBeLessThanOrEqual(card.x + card.width);
}

const PAGES = [
  ["Flowchart", "Sequence"],
  ["Class", "State"],
  ["Gantt", "Invalid"],
] as const;

// The screenshots come from a window opened in each appearance: after a
// switch, or a resize, nsh 0.9.0's in-process screenshot draws the web views
// blank, though their pages lay out again (the narrow-window test below).
for (const [n, titles] of PAGES.entries()) {
  for (const scheme of ["light", "dark"] as const) {
    test(`on screen: ${titles.join(" and ")}, drawn in ${scheme}`, async () => {
      const page = await pageOf(titles);
      const app = await openOnScreen(`page${n}-${scheme}`, page.text, { colorScheme: scheme });
      if (!app) return;
      const failing = titles.includes("Invalid" as never) ? [page.ids[page.ids.length - 1]] : [];
      await waitDrawn(app, page.ids, failing);
      for (const id of page.ids.filter((id) => !failing.includes(id))) expectFits(app, id);
      for (const id of failing) {
        // It keeps its source, with Mermaid's message, and has nothing to toggle.
        expect(app.shows(`id:${id}-source`)).toBe(true);
        expect(app.shows(`id:${id}-toggle`)).toBe(false);
        expect(app.texts().some((t) => t.startsWith("Could not draw the diagram: Parse error"))).toBe(true);
      }
      await app.screenshot(`${SHOTS}/mermaid-${n + 1}-${titles.join("-").toLowerCase()}-${scheme}.png`);
    }, 120000);
  }
}

test("on screen: a theme switch draws the diagrams again, and they still fit", async () => {
  const page = await pageOf(["Flowchart", "Sequence"]);
  const app = await openOnScreen("switch", page.text);
  if (!app) return;
  await waitDrawn(app, page.ids);
  const before = page.ids.map((id) => app.layout(`id:${id}-picture`)!.height);
  await app.setColorScheme("dark");
  await app.wait(2500);
  for (const id of page.ids) expectFits(app, id);
  // The dark theme's diagrams have the same layout.
  expect(page.ids.map((id) => app.layout(`id:${id}-picture`)!.height)).toEqual(before);
}, 120000);

test("on screen: the toggle shows the source and the diagram again", async () => {
  const page = await pageOf(["Flowchart"]);
  const app = await openOnScreen("toggle", page.text);
  if (!app) return;
  const [id] = page.ids;
  await waitDrawn(app, [id]);
  await app.press(`id:${id}-toggle`);
  await app.waitFor(`id:${id}-source`);
  expect(app.shows(`id:${id}-picture`)).toBe(false);
  await app.waitFor("text:Show diagram");
  await app.press(`id:${id}-toggle`);
  await app.waitFor(`id:${id}-picture`);
  await app.press(`id:${id}-copy`);
  await app.waitFor("text:Copied");
  expect(app.clipboard()?.startsWith("flowchart LR\n")).toBe(true);
}, 120000);

test("on screen: a narrower window scales a wide diagram down, and its card follows", async () => {
  const page = await pageOf(["Gantt"]);
  const app = await openOnScreen("narrow", page.text);
  if (!app) return;
  const [id] = page.ids;
  await waitDrawn(app, [id]);
  const wide = app.layout(`id:${id}-picture`)!;
  await app.setViewport(520, 900);
  await app.wait(1000);
  const narrow = app.layout(`id:${id}-picture`)!;
  expect(narrow.width).toBeLessThan(wide.width);
  expect(narrow.height).toBeLessThan(wide.height);
  expectFits(app, id);
}, 120000);
