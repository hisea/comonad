// The reading-first chrome: one right sidebar, icon buttons with tooltips,
// a focus mode, resizable columns that keep their width per window and a
// sidebar view remembered per folder.

import { expect } from "nsh/test";
import { keymap } from "nsh";
import { GitRepo } from "comonad-native";
import fs from "fs/promises";
import path from "path";
import {
  FIXTURE,
  MARKDOWN_FIXTURE,
  WORK,
  copyFixture,
  removeCopy,
  open,
  test,
  bestOf,
  expectWithinBudget,
} from "../testing/testing";
import { iconHint } from "./IconButton";

function native(picked: () => string | null, dataDir?: string, args: string[] = []) {
  return {
    "comonad-native": {
      "Folders.pick": picked,
      "Launch.args": () => args,
      "Launch.cwd": () => "/",
      "Launch.storeDirForTests": () => dataDir ?? null,
    },
  };
}

type App = Awaited<ReturnType<typeof open>>;

async function openFixture(width = 1000, height = 700): Promise<App> {
  const app = await open("../App.tsx", {
    platform: "macos",
    width,
    height,
    modules: native(() => FIXTURE, undefined, [FIXTURE]),
  });
  await app.waitFor("id:file-tree");
  return app;
}

/** Every accessibility node inside `node`, depth first. */
function walk(node: { children: { children: any[] }[] }): any[] {
  return [node, ...node.children.flatMap((child) => walk(child))];
}

/** The toolbar's buttons. */
function buttons(app: App, testID: string) {
  const root = app.accessibility(`id:${testID}`);
  if (!root) throw new Error(`${testID} is not on screen`);
  return walk(root).filter((node) => node.role === "button");
}

/** No action label is still drawn as text. */
function noText(app: App, words: string[]) {
  const shown = app.texts();
  for (const word of words) expect([word, shown.includes(word)]).toEqual([word, false]);
}

const OLD_TEXT_BUTTONS = [
  "Rendered",
  "Source",
  "Edit",
  "Editing",
  "Save",
  "Refresh",
  "Checkout…",
  "Copy",
  "Connect an agent",
  "Open anyway",
  "Use",
  "Changes · 1",
  "Annotations · 1",
];

test("the toolbar is one 40-point row of icon buttons with labels and tooltips", async () => {
  const app = await openFixture();
  expect(app.layout("id:toolbar")!.height).toBe(40);
  noText(app, ["Changes", "Search", "Backlinks", "Annotations", ...OLD_TEXT_BUTTONS]);

  // Each button has an accessibility label and a tooltip; the icon toggles are pressed buttons.
  const list = buttons(app, "toolbar");
  expect(list.length).toBeGreaterThan(5);
  for (const button of list) expect([button.name, !!button.label]).toEqual([button.name, true]);
  expect(app.accessibility("id:toggle-changes")?.pressed).toBe("false");

  await app.hover("id:toggle-changes");
  // A tooltip opens after a delay, later still on a loaded machine: wait for it.
  await app.waitUntil(() => app.texts().includes(`Changes ${keymap.label("mod+shift+g")}`));
  await app.hover("id:toggle-tree");
  await app.wait(400);
  await app.hover("id:toggle-focus");
  await app.waitUntil(() => app.texts().includes(`Focus mode ${keymap.label("mod+k")} Z`));
});

test("iconHint names the key, and leaves it out when there is none", () => {
  expect(iconHint("Changes", "mod+shift+g")).toContain("Changes");
  expect(iconHint("Changes", "mod+shift+g")).toContain(keymap.label("mod+shift+g"));
  expect(iconHint("Refresh")).toBe("Refresh");
});

test("one right sidebar view at a time, and choosing the open view's icon closes it", async () => {
  const app = await openFixture();
  await app.press("id:toggle-changes");
  await app.waitFor("id:changes-panel");
  noText(app, ["Use", "Refresh", "Checkout…", "Open anyway", "Connect an agent"]);
  for (const button of buttons(app, "changes-header")) expect(button.label).toBeTruthy();

  await app.press("id:toggle-search");
  await app.waitFor("id:search-files-panel");
  await app.waitFor("id:changes-panel", { state: "gone" });

  await app.press("id:toggle-search");
  await app.waitFor("id:sidebar", { state: "gone" });

  await app.press("id:toggle-changes");
  await app.waitFor("id:changes-panel");
  // The toolbar's icons are the sidebar's only switcher; the panel's first row
  // is its title with the close button.
  expect(app.shows("id:sidebar-strip")).toBe(false);
  expect(app.count("id:sidebar-view:annotations")).toBe(0);
  await app.press("id:toggle-annotations");
  await app.waitFor("id:annotations-panel");
  await app.waitFor("id:changes-panel", { state: "gone" });
  noText(app, ["Edit", "Save", "Connect an agent"]);
  for (const button of buttons(app, "annotations-header")) expect(button.label).toBeTruthy();
  await app.hover("id:connect-agent");
  await app.wait(400);
  expect(app.texts().some((text) => text === "Connect an agent")).toBe(true);
  await app.press("id:sidebar-close");
  await app.waitFor("id:sidebar", { state: "gone" });

  // mod+alt+b brings back the view it last showed.
  await app.keyboard.press("mod+alt+b");
  await app.waitFor("id:annotations-panel");
});

test("the keys open their views, and the tree and sidebar keys toggle the columns", async () => {
  const app = await openFixture();
  await app.press("text:docs");
  await app.press("text:notes.txt");
  await app.waitFor("id:code-editor");

  await app.keyboard.press("mod+shift+g");
  await app.waitFor("id:changes-panel");
  await app.keyboard.press("mod+shift+f");
  await app.waitFor("id:search-files-panel");
  await app.keyboard.press("mod+shift+l");
  await app.waitFor("id:backlinks-panel");
  await app.keyboard.press("mod+shift+a");
  await app.waitFor("id:annotations-panel");

  await app.keyboard.press("mod+b");
  await app.waitFor("id:tree-pane", { state: "gone" });
  await app.keyboard.press("mod+b");
  await app.waitFor("id:tree-pane");

  await app.keyboard.press("mod+alt+b");
  await app.waitFor("id:sidebar", { state: "gone" });
  await app.keyboard.press("mod+alt+b");
  await app.waitFor("id:annotations-panel");
});

test("focus mode hides the chrome, shows the toolbar at the top edge, and Escape leaves it", async () => {
  const app = await openFixture();
  await app.press("text:docs");
  await app.press("text:notes.txt");
  await app.waitFor("id:code-editor");
  await app.press("id:toggle-changes");
  await app.waitFor("id:changes-panel");

  await app.keyboard.press("mod+k");
  await app.keyboard.press("z");
  await app.waitFor("id:toolbar", { state: "gone" });
  await app.waitFor("id:tree-pane", { state: "gone" });
  await app.waitFor("id:sidebar", { state: "gone" });
  expect(app.shows("id:code-editor")).toBe(true);

  await app.hover("id:focus-edge");
  await app.waitFor("id:toolbar");
  await app.keyboard.press("escape");
  await app.waitFor("id:tree-pane");
  await app.waitFor("id:changes-panel");

  // The same chord leaves it too.
  await app.keyboard.press("mod+k");
  await app.keyboard.press("z");
  await app.waitFor("id:tree-pane", { state: "gone" });
  await app.keyboard.press("mod+k");
  await app.keyboard.press("z");
  await app.waitFor("id:tree-pane");

  // The palette has the command too.
  await app.keyboard.press("mod+shift+p");
  await app.waitFor("id:command-palette");
  await app.type("id:command-palette", "focus mode");
  await app.waitUntil(() => app.shows("id:command:view.focus"));
  await app.keyboard.press("enter");
  await app.waitFor("id:tree-pane", { state: "gone" });
  await app.keyboard.press("escape");
  await app.waitFor("id:tree-pane");
});

test("the tree and the sidebar resize within their bounds and keep their width", async () => {
  const app = await openFixture(1200, 800);
  await app.press("id:toggle-changes");
  await app.waitFor("id:changes-panel");
  expect(Math.round(app.layout("id:tree-pane")!.width)).toBe(248);
  expect(Math.round(app.layout("id:sidebar-pane")!.width)).toBe(300);

  await app.drag("id:tree-resize", { x: 80 });
  await app.waitUntil(() => Math.abs(app.layout("id:tree-pane")!.width - 328) < 12);
  await app.drag("id:sidebar-resize", { x: -60 });
  await app.waitUntil(() => Math.abs(app.layout("id:sidebar-pane")!.width - 360) < 12);

  // They stay while files come and go.
  await app.press("text:docs");
  await app.press("text:notes.txt");
  await app.waitFor("id:code-editor");
  expect(Math.abs(app.layout("id:tree-pane")!.width - 328) < 12).toBe(true);
  expect(Math.abs(app.layout("id:sidebar-pane")!.width - 360) < 12).toBe(true);

  // The bounds hold.
  await app.drag("id:tree-resize", { x: -600 });
  await app.waitUntil(() => Math.round(app.layout("id:tree-pane")!.width) === 180);
  await app.drag("id:tree-resize", { x: 900 });
  await app.waitUntil(() => Math.round(app.layout("id:tree-pane")!.width) === 480);
  await app.drag("id:sidebar-resize", { x: 1000 });
  await app.waitUntil(() => Math.round(app.layout("id:sidebar-pane")!.width) === 220);

  // A double press puts the tree back to its default; it then keeps it.
  await app.press("id:tree-resize");
  await app.press("id:tree-resize");
  await app.waitUntil(() => Math.round(app.layout("id:tree-pane")!.width) === 248);
  await app.press("id:file-tree >> text:docs");
  await app.press("text:notes.txt");
  await app.waitFor("id:code-editor");
  expect(Math.round(app.layout("id:tree-pane")!.width)).toBe(248);
});

test("the folder remembers its sidebar view, and a window keeps its widths across folders", async () => {
  const data = path.join(WORK, `reading-first-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  await fs.mkdir(data, { recursive: true });
  let picked = FIXTURE;
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1200,
    height: 800,
    modules: native(() => picked, data, [FIXTURE]),
  });
  try {
    await app.waitFor("id:file-tree");
    await app.press("id:toggle-changes");
    await app.waitFor("id:changes-panel");
    await app.drag("id:tree-resize", { x: 60 });
    await app.waitUntil(() => Math.abs(app.layout("id:tree-pane")!.width - 316) < 12);

    // Another folder opens in the same window: the widths stay, the view starts closed.
    picked = MARKDOWN_FIXTURE;
    await app.keyboard.press("mod+o");
    await app.waitFor("text:markdown");
    await app.waitFor("id:sidebar", { state: "gone" });
    expect(Math.abs(app.layout("id:tree-pane")!.width - 316) < 12).toBe(true);

    // This folder remembers its own view when the first one comes back.
    await app.press("id:toggle-backlinks");
    await app.waitFor("id:backlinks-panel");
    picked = FIXTURE;
    await app.keyboard.press("mod+o");
    await app.waitFor("text:sample");
    await app.waitFor("id:changes-panel");
    expect(app.shows("id:backlinks-panel")).toBe(false);
  } finally {
    await removeCopy(data);
  }
});

test("the location pill shows the folder's name, with its full path, worktree and commit in the tooltip", async () => {
  const app = await openFixture();
  expect(app.texts()).toContain(path.basename(FIXTURE));
  expect(app.texts()).not.toContain(FIXTURE);
  await app.hover("id:location-pill");
  await app.wait(400);
  expect(app.texts().some((text) => text.includes(FIXTURE))).toBe(true);
});

test("the file header is breadcrumbs and a state dot; a file opens with no text button", async () => {
  const app = await openFixture();
  await app.press("text:docs");
  await app.press("text:notes.txt");
  await app.waitFor("id:code-editor");
  noText(app, OLD_TEXT_BUTTONS);
  for (const button of buttons(app, "file-header")) expect(button.label).toBeTruthy();
  await app.hover("id:toggle-edit");
  await app.wait(400);
  expect(app.texts().some((text) => text === `Edit ${keymap.label("mod+shift+e")}`)).toBe(true);
  expect(app.shows("id:file-header")).toBe(true);
  expect(app.accessibility("id:status:inStep")?.label).toBe("In step with the disk");

  // A press on a folder segment shows it in the tree.
  await app.press("label:Reveal docs in the tree");
  await app.waitFor("id:file-tree");
});

test("Command+K and its focus chord act on the focused window only", async () => {
  const app = await openFixture(900, 700);
  // A tree width of its own tells the main window apart from the second one.
  await app.drag("id:tree-resize", { x: 60 });
  await app.waitUntil(() => Math.abs(app.layout("id:tree-pane")!.width - 316) < 12);
  await app.openWithUrl(`comonad://open?target=${encodeURIComponent(MARKDOWN_FIXTURE)}`);
  await app.waitUntil(() => app.windowIds().length === 2);
  await app.waitUntil(() => app.count("id:tree-pane") === 2);
  await app.waitUntil(() => app.window("folder-1").state()?.focused === true);

  // Quick Open in the second window lists the second folder's files.
  await app.keyboard.press("mod+p");
  await app.waitFor("id:quick-open");
  await app.type("id:quick-input", "guide");
  await app.waitFor("id:quick:guide.md");
  await app.keyboard.press("escape");
  await app.waitFor("id:quick-open", { state: "gone" });

  // A command from the palette runs in the window that opened it: its tree goes, not main's.
  await app.keyboard.press("mod+shift+p");
  await app.waitFor("id:command-palette");
  await app.type("id:quick-input", "toggle file tree");
  await app.waitFor("id:command:view.tree");
  await app.keyboard.press("enter");
  await app.waitUntil(() => app.count("id:tree-pane") === 1);
  expect(Math.abs(app.layout("id:tree-pane")!.width - 316) < 12).toBe(true);
  await app.keyboard.press("mod+b");
  await app.waitUntil(() => app.count("id:tree-pane") === 2);

  // Command+K alone opens one palette, in the second window.
  await app.keyboard.press("mod+k");
  await app.waitFor("id:command-palette");
  expect(app.count("id:command-palette")).toBe(1);
  await app.keyboard.press("escape");
  await app.waitFor("id:command-palette", { state: "gone" });

  // The chord in the second window hides its tree, and main's (316) stays.
  await app.keyboard.press("mod+k");
  await app.keyboard.press("z");
  await app.waitUntil(() => app.count("id:tree-pane") === 1);
  expect(Math.abs(app.layout("id:tree-pane")!.width - 316) < 12).toBe(true);
  // The same chord there brings its tree back.
  await app.keyboard.press("mod+k");
  await app.keyboard.press("z");
  await app.waitUntil(() => app.count("id:tree-pane") === 2);

  // Focus the main window: Command+K opens its palette, and only that one.
  await app.reopen();
  await app.waitUntil(() => app.window("main").state()?.focused === true);
  await app.keyboard.press("mod+k");
  await app.waitFor("id:command-palette");
  expect(app.count("id:command-palette")).toBe(1);
  await app.keyboard.press("escape");
  await app.waitFor("id:command-palette", { state: "gone" });

  // The chord now hides main's tree: the second window's (248) stays.
  await app.keyboard.press("mod+k");
  await app.keyboard.press("z");
  await app.waitUntil(() => app.count("id:tree-pane") === 1);
  expect(Math.abs(app.layout("id:tree-pane")!.width - 248) < 12).toBe(true);
});

/** A repository with a long branch checked out in a folder with a long name; its parent is the test's copy. */
async function longLocation(): Promise<{ parent: string; root: string; branch: string }> {
  const parent = path.join(WORK, `pill-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  const root = path.join(parent, "a-very-long-worktree-folder-name-that-needs-room");
  await fs.mkdir(parent, { recursive: true });
  await GitRepo.fixture(root);
  const branch = "work/T-0050-editor-commands-keybindings";
  const head = await fs.readFile(path.join(root, ".git", "refs", "heads", "main"), "utf8");
  await fs.mkdir(path.join(root, ".git", "refs", "heads", "work"), { recursive: true });
  await fs.writeFile(path.join(root, ".git", "refs", "heads", "work", "T-0050-editor-commands-keybindings"), head);
  await fs.writeFile(path.join(root, ".git", "HEAD"), `ref: refs/heads/${branch}\n`);
  return { parent, root, branch };
}

/** Removes a folder and everything under it. */
async function removeTree(dir: string): Promise<void> {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) await removeTree(p);
    else await fs.unlink(p);
  }
  await fs.rmdir(dir);
}

test("the location pill keeps its children inside it and shrinks the folder before the branch", async () => {
  const { parent, root, branch } = await longLocation();
  const seen: { width: number; name: number; folder: number }[] = [];
  try {
    for (const width of [630, 760, 900, 1600]) {
      const app = await open("../App.tsx", {
        platform: "macos",
        width,
        height: 700,
        modules: native(() => root, undefined, [root]),
      });
      await app.waitFor("id:location-pill");
      // The repository's branch is read after the folder opens.
      await app.waitUntil(() => app.texts().includes(branch));
      expect(app.texts()).toContain(branch);
      expect(app.texts()).not.toContain("⌄");

      const pill = app.layout("id:location-pill")!;
      expect(pill.width).toBeLessThanOrEqual(440.5);
      const children = ["location-kind", "location-branch-name", "folder-path", "location-chevron"];
      for (const id of children) {
        const frame = app.layout(`id:${id}`)!;
        expect([
          id,
          frame.x >= pill.x - 0.5 &&
            frame.x + frame.width <= pill.x + pill.width + 0.5 &&
            frame.y >= pill.y - 0.5 &&
            frame.y + frame.height <= pill.y + pill.height + 0.5,
        ]).toEqual([id, true]);
      }

      // The folder gives way first: the branch keeps its minimum, and the
      // chevron holds the right end, centered on the pill.
      const folder = app.layout("id:folder-path")!;
      const name = app.layout("id:location-branch-name")!;
      const chevron = app.layout("id:location-chevron")!;
      seen.push({ width, name: name.width, folder: folder.width });
      expect(folder.width).toBeLessThanOrEqual(200);
      expect(name.width).toBeGreaterThanOrEqual(71.5);
      expect(Math.abs(chevron.y + chevron.height / 2 - (pill.y + pill.height / 2))).toBeLessThanOrEqual(1);

      // The right-side buttons stay on screen, after the pill.
      const focus = app.layout("id:toggle-focus")!;
      expect(focus.x).toBeGreaterThan(pill.x + pill.width);
      expect(focus.x + focus.width).toBeLessThanOrEqual(width);
    }
    const at = (width: number) => seen.find((s) => s.width === width)!;
    // 760 is narrower than the pill's content: the folder gives way first.
    expect(at(760).folder).toBeLessThan(at(1600).folder - 1);
    expect(Math.abs(at(760).name - at(1600).name)).toBeLessThanOrEqual(2);
    // 900 is the reported window: still inside the pill's maximum.
    expect(at(900).folder).toBeLessThanOrEqual(200);
    // 630 is past the folder's minimum: now the branch truncates.
    expect(at(630).name).toBeLessThan(at(1600).name - 1);
  } finally {
    await removeTree(parent);
  }
});

test("opening the window stays within today's budget", async () => {
  let app: Awaited<ReturnType<typeof openFixture>> | undefined;
  const opened = await bestOf(
    async () => {
      app = await openFixture();
      await app.waitFor("id:file-tree");
    },
    { within: 700, reset: () => app?.dispose() },
  );
  // About 0.15-0.25 s headless; the chrome adds no work over the file tree.
  expectWithinBudget("reading-first window, to the tree", opened.ms, 700);
});
