import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import {
  copyFixture,
  MARKDOWN_FIXTURE,
  removeCopy,
  WORK,
  open,
  test,
  median,
  expectWithinBudget,
  timed,
} from "../testing/testing";

// Each test works on a copy of the fixture and a data directory of its own:
// test files run in parallel.

function native(args: string[], dataDir: string) {
  return {
    "comonad-native": {
      "Folders.pick": () => null,
      "Launch.args": () => args,
      "Launch.cwd": () => "/",
      "Launch.storeDirForTests": () => dataDir,
    },
  };
}

type App = Awaited<ReturnType<typeof open>>;

async function dataDir(name: string): Promise<string> {
  const dir = path.join(WORK, `${name}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

async function start(folder: string, data: string, platform: "macos" | "windows" = "macos"): Promise<App> {
  const app = await open("../App.tsx", {
    platform,
    width: 1000,
    height: 700,
    modules: native([folder], data),
  });
  await app.waitFor("id:file-tree");
  return app;
}

const editor = (app: App) => app.value("id:code-editor") ?? "";
const NOTES = "Notes kept beside the code.\n";

/** Where a view is on screen (its top), or null while it is not laid out. */
function top(app: App, selector: string): number | null {
  return app.layout(selector)?.y ?? null;
}

/** Opens `name` from the tree and waits for the code editor. */
async function openFile(app: App, name: string): Promise<void> {
  await app.press(`text:${name}`);
  await app.waitFor("id:code-editor");
}

/** Makes the open file editable and types `text` at its end. */
async function edit(app: App, text: string): Promise<void> {
  if (app.shows("id:toggle-edit")) await app.press("id:toggle-edit");
  await app.waitFor("label:Stop editing");
  await app.keyboard.press("mod+down");
  await app.type("id:code-editor", text);
}

test("ctrl+tab switches to the previous file; ctrl+- and ctrl+shift+- go back and forward", async () => {
  const dir = await copyFixture("nav-switch");
  const data = await dataDir("nav-switch-data");
  await fs.writeFile(`${dir}/notes.txt`, NOTES);
  const app = await start(dir, data);
  await openFile(app, "notes.txt");
  await app.press("text:Zeta.toml");
  await app.waitUntil(() => editor(app).includes("zeta"));

  // A quick ctrl+tab goes to the file used before this one.
  await app.keyboard.press("ctrl+tab");
  await app.waitUntil(() => editor(app) === NOTES);
  expect(app.dialogs()).toEqual([]);

  // Back to Zeta, forward to notes.
  await app.keyboard.press("ctrl+minus");
  await app.waitUntil(() => editor(app).includes("zeta"));
  await app.keyboard.press("ctrl+shift+minus");
  await app.waitUntil(() => editor(app) === NOTES);
  await removeCopy(dir);
  await removeCopy(data);
});

test("on Windows and Linux ctrl+- zooms, and alt+left and alt+right go back and forward", async () => {
  const dir = await copyFixture("nav-keys-windows");
  const data = await dataDir("nav-keys-windows-data");
  await fs.writeFile(`${dir}/notes.txt`, NOTES);
  const app = await start(dir, data, "windows");
  await openFile(app, "notes.txt");
  await app.press("text:Zeta.toml");
  await app.waitUntil(() => editor(app).includes("zeta"));

  // ctrl+- is zoom out here, not back.
  await app.keyboard.press("ctrl+minus");
  await app.waitFor("text:90%");
  await app.waitUntil(() => editor(app).includes("zeta"));

  await app.keyboard.press("alt+left");
  await app.waitUntil(() => editor(app) === NOTES);
  await app.keyboard.press("alt+right");
  await app.waitUntil(() => editor(app).includes("zeta"));
  await removeCopy(dir);
  await removeCopy(data);
});

test("ctrl+tab lists recent files in most-recently-used order and Enter opens the selection", async () => {
  const dir = await copyFixture("nav-order");
  const data = await dataDir("nav-order-data");
  await fs.writeFile(`${dir}/notes.txt`, NOTES);
  const app = await start(dir, data);
  await openFile(app, "notes.txt");
  await app.press("text:Zeta.toml");
  await app.waitUntil(() => editor(app).includes("zeta"));
  await app.press("text:README.md");
  await app.waitFor("id:markdown-view");

  // The list is [README.md, Zeta.toml, notes.txt]; Enter takes the
  // selection, the file used before README.md.
  await app.keyboard.press("ctrl+tab");
  await app.waitFor("id:recent-switcher");
  expect(app.shows("id:recent:Zeta.toml")).toBe(true);
  await app.keyboard.press("enter");
  await app.waitUntil(() => editor(app).includes("zeta"));

  // Another quick ctrl+tab goes back to README.md, now the previous file.
  await app.keyboard.press("ctrl+tab");
  await app.waitUntil(() => app.shows("id:markdown-view"));
  await removeCopy(dir);
  await removeCopy(data);
});

test("a link to a deep heading records the heading, so Back returns to the origin in one step", async () => {
  const dir = await copyFixture("nav-link-heading", MARKDOWN_FIXTURE);
  const data = await dataDir("nav-link-heading-data");
  const app = await start(dir, data);
  await app.press("text:guide.md");
  await app.waitFor("text:Its details section");
  await app.press("text:Its details section");
  await app.waitFor("text:The details are here.");

  // One Back returns to the guide, not to the other file's top line first.
  await app.keyboard.press("ctrl+minus");
  await app.waitUntil(() => app.shows("text:Its details section"));
  expect(app.texts()).toContain("guide.md");
  expect(app.texts()).not.toContain("docs/other.md");
  await removeCopy(dir);
  await removeCopy(data);
});

test("an anchor link within a Markdown file is a history step", async () => {
  const dir = await copyFixture("nav-link-same", MARKDOWN_FIXTURE);
  const data = await dataDir("nav-link-same-data");
  const app = await start(dir, data);
  await app.press("text:guide.md");
  await app.waitFor("text:Down to the table");
  const before = top(app, "text:The table");
  expect(before).not.toBe(null);

  await app.press("text:Down to the table");
  await app.waitUntil(() => (top(app, "text:The table") ?? before!) < before! - 150);
  const linked = top(app, "text:The table")!;
  await app.keyboard.press("ctrl+minus");
  // Back before the link, not left at the heading.
  await app.waitUntil(() => (top(app, "text:The table") ?? linked) > linked + 100);
  await removeCopy(dir);
  await removeCopy(data);
});

test("an explicit link to the same Markdown file is a history step", async () => {
  const dir = await copyFixture("nav-link-explicit", MARKDOWN_FIXTURE);
  const data = await dataDir("nav-link-explicit-data");
  const filler = Array.from({ length: 80 }, (_, i) => `Filler ${i + 1}.`).join("\n\n");
  await fs.writeFile(
    `${dir}/explicit.md`,
    `# Explicit\n\n[To the deep part](explicit.md#deep-part)\n\nTop marker.\n\n${filler}\n\n# Deep part\n\nDeep marker.\n`,
  );
  const app = await start(dir, data);
  await app.press("text:explicit.md");
  await app.waitFor("text:To the deep part");
  expect(top(app, "text:Top marker.")).not.toBe(null);

  await app.press("text:To the deep part");
  await app.waitFor("text:Deep marker.");
  await app.keyboard.press("ctrl+minus");
  await app.waitUntil(() => top(app, "text:Top marker.") !== null);
  await removeCopy(dir);
  await removeCopy(data);
});

test("a jump of more than 20 lines goes into the history, and back restores the line", async () => {
  const dir = await copyFixture("nav-lines");
  const data = await dataDir("nav-lines-data");
  const lines = Array.from({ length: 160 }, (_, i) => `line ${String(i + 1).padStart(3, "0")}`);
  await fs.writeFile(`${dir}/long.txt`, lines.join("\n") + "\n");
  const app = await start(dir, data);
  await openFile(app, "long.txt");
  await app.press("id:toggle-edit");
  await app.waitFor("label:Stop editing");
  await app.keyboard.press("mod+up");
  // To the end: a jump the history keeps.
  await app.keyboard.press("mod+down");
  await app.wait(350);

  await app.keyboard.press("ctrl+minus");
  await app.wait(250);
  // The caret came back with the line.
  await app.type("id:code-editor", "X");
  await app.waitUntil(() => editor(app).startsWith("Xline 001"));
  await removeCopy(dir);
  await removeCopy(data);
});

test("a file keeps its edits, undo, find query and Markdown mode across switches", async () => {
  const dir = await copyFixture("nav-state");
  const data = await dataDir("nav-state-data");
  await fs.writeFile(`${dir}/notes.txt`, NOTES);
  const app = await start(dir, data);
  await openFile(app, "notes.txt");
  await edit(app, "Mine.");
  await app.waitFor("id:status:unsaved");

  // A find query belongs to the file.
  await app.keyboard.press("mod+f");
  await app.waitFor("id:find-bar");
  await app.type("id:find-input", "kept");

  await app.press("text:Zeta.toml");
  await app.waitUntil(() => editor(app).includes("zeta"));
  expect(app.dialogs()).toEqual([]);
  await app.press("role:treeitem[notes.txt]");
  await app.waitUntil(() => editor(app) === NOTES + "Mine.");
  // The bar closed with the switch; the query stayed with the file.
  expect(app.shows("id:find-bar")).toBe(false);
  await app.keyboard.press("mod+f");
  await app.waitFor("id:find-bar");
  expect(app.value("id:find-input")).toBe("kept");
  await app.press("id:find-close");
  await app.waitFor("id:find-bar", { state: "gone" });

  // Markdown stays in the mode it was left in.
  await app.press("text:README.md");
  await app.waitFor("id:markdown-view");
  await app.press("id:view-source");
  await app.waitFor("id:code-editor");
  await app.press("text:Zeta.toml");
  await app.waitUntil(() => editor(app).includes("zeta"));
  await app.press("text:README.md");
  await app.waitFor("id:code-editor");
  expect(app.shows("id:markdown-view")).toBe(false);

  // The edit is still undoable after the editor was away.
  await app.press("role:treeitem[notes.txt]");
  await app.waitUntil(() => editor(app) === NOTES + "Mine.");
  let undone = 0;
  while (editor(app) !== NOTES && undone < 20) {
    await app.keyboard.press("mod+z");
    undone++;
  }
  expect(editor(app)).toBe(NOTES);
  await removeCopy(dir);
  await removeCopy(data);
});

test("several files with unsaved changes: the header counts them, quitting asks once and Save all saves them", async () => {
  const dir = await copyFixture("nav-unsaved");
  const data = await dataDir("nav-unsaved-data");
  await fs.writeFile(`${dir}/notes.txt`, NOTES);
  const app = await start(dir, data);
  await openFile(app, "notes.txt");
  await edit(app, "One.");
  await app.waitFor("label:1 file with unsaved changes");

  await app.press("text:Zeta.toml");
  await app.waitUntil(() => editor(app).includes("zeta"));
  await edit(app, "Two.");
  await app.waitFor("label:2 files with unsaved changes");
  expect(app.dialogs()).toEqual([]);
  await app.waitFor("id:pending:notes.txt");
  await app.waitFor("id:pending:Zeta.toml");

  let answer: string | null = "Cancel";
  app.onDialog(() => answer);
  await app.quitRequest();
  await app.waitUntil(() => app.dialogs().length === 1);
  expect(app.dialogs()[0]).toMatchObject({
    title: "Save the changes to 2 files?",
    buttons: ["Save all", "Discard all", "Cancel"],
  });
  await app.wait(200);
  expect(app.quit()).toBe(false);

  answer = "Save all";
  await app.quitRequest();
  await app.waitUntil(() => app.quit());
  expect(await fs.readFile(`${dir}/notes.txt`, "utf8")).toBe(NOTES + "One.");
  expect(await fs.readFile(`${dir}/Zeta.toml`, "utf8")).toContain("Two.");
  await removeCopy(dir);
  await removeCopy(data);
});

test("reopening the folder restores its recent files and history, without files that are gone", async () => {
  const dir = await copyFixture("nav-restore");
  const data = await dataDir("nav-restore-data");
  await fs.writeFile(`${dir}/notes.txt`, NOTES);
  const first = await start(dir, data);
  await openFile(first, "notes.txt");
  await first.press("text:Zeta.toml");
  await first.waitUntil(() => editor(first).includes("zeta"));
  await first.press("text:README.md");
  await first.waitFor("id:markdown-view");
  await first.wait(200);
  await first.window("main").pressClose();
  await first.waitUntil(() => first.window("main").state() === null);

  // A file from the last launch is gone: the lists keep only what is there.
  await fs.unlink(`${dir}/Zeta.toml`);

  const second = await start(dir, data);
  // [README.md, Zeta.toml, notes.txt] less Zeta: ctrl+tab takes notes.txt.
  await second.keyboard.press("ctrl+tab");
  await second.waitUntil(() => editor(second) === NOTES);
  // Its history is there too: back goes to README.md.
  await second.keyboard.press("ctrl+minus");
  await second.waitUntil(() => second.shows("id:markdown-view"));
  await removeCopy(dir);
  await removeCopy(data);
});

test("switching files stays at about today's speed", async () => {
  const dir = await copyFixture("nav-speed");
  const data = await dataDir("nav-speed-data");
  await fs.writeFile(`${dir}/notes.txt`, NOTES);
  const app = await start(dir, data);
  await openFile(app, "notes.txt");
  await app.press("text:Zeta.toml");
  await app.waitUntil(() => editor(app).includes("zeta"));

  const times: number[] = [];
  // The first two switches warm up and are not counted.
  for (let i = 0; i < 7; i++) {
    const name = i % 2 === 0 ? "notes.txt" : "Zeta.toml";
    const expectText = i % 2 === 0 ? NOTES : "zeta";
    const switched = await timed(async () => {
      await app.press(`text:${name}`);
      await app.waitUntil(() => editor(app).includes(expectText));
    });
    if (i >= 2) times.push(switched.ms);
  }
  // About 0.1-0.2 s headless (docs/performance.md): 250 ms is the budget.
  expectWithinBudget("file switch (median)", median(times), 250);
  await removeCopy(dir);
  await removeCopy(data);
});
