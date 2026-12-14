// The app's screens on fixtures shaped like the mocks in docs/design/screens/,
// on the real macOS host, for docs/screenshots/mock-compare/. Build the
// fixtures, take the shots, then put each beside its mock:
//
//     sh scripts/mock-compare/fixtures.sh
//     nsh test --target macos src/app/MockScreenshots.test.tsx
//     python3 scripts/mock-compare/compose.py
//
// Without the fixtures, and headless, the tests end at once.

import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { expectStays, open, settleForScreenshot, test, WORK } from "../testing/testing";

const FIXTURES = `${WORK}/mock-compare`;
const SHOTS = "docs/screenshots/mock-compare/app";

const FIRST_LINE = 'import { fuzzyScore } from "./fuzzy";';

type App = Awaited<ReturnType<typeof open>>;

/** The app on a fixture in `theme`, or nothing when there is no host to draw on. */
async function screen(
  name: string,
  folder: string | null,
  theme: "paper" | "night",
  run: (app: App, shot: (file: string) => Promise<void>) => Promise<void>,
  appearance?: "system",
  keys?: "vim",
): Promise<void> {
  if (!(await fs.stat(FIXTURES).catch(() => null))) return;
  const data = path.join(WORK, `mock-shot-${name}-${Date.now()}`);
  await fs.mkdir(data, { recursive: true });
  const scheme = theme === "paper" ? "light" : "dark";
  await fs.writeFile(
    `${data}/settings.json`,
    JSON.stringify({ themeLight: "paper", themeDark: "night", appearance: appearance ?? scheme, fileIcons: "comonad", ...(keys ? { keymap: keys } : {}) }) + "\n",
  );
  if (folder === null) {
    // The folders Empty.html lists as recent, newest first.
    const recent = ["main/comonad", "picker/comonad/worktrees/T-0067-file-open-and-gap", "vault/Research", "recent/operad"];
    await fs.mkdir(`${data}/annotations`, { recursive: true });
    await fs.writeFile(`${data}/annotations/recent-folders.json`, JSON.stringify(recent.map((f) => `${FIXTURES}/${f}`)));
  }
  let app: App;
  try {
    app = await open("../App.tsx", {
      platform: "macos",
      width: 1280,
      height: 800,
      colorScheme: scheme,
      host: { params: { folder: folder === null ? null : `${FIXTURES}/${folder}`, storeDir: `${data}/annotations` } },
    });
    await app.screenshot();
  } catch {
    // Headless: nothing can be drawn, and there is no host to open on.
    return;
  }
  try {
    await run(app, async (file) => {
      await settleForScreenshot(app);
      await app.screenshot(`${SHOTS}/${file}.png`);
    });
  } finally {
    app.dispose();
  }
}

async function openFile(app: App, file: string): Promise<void> {
  await app.waitFor("id:file-tree");
  await app.keyboard.press("mod+p");
  await app.waitFor("id:quick-input");
  await app.type("id:quick-input", path.basename(file));
  await app.waitFor(`id:quick:${file}`);
  await app.press(`id:quick:${file}`);
}

/** Comments on `count` lines from line `line` (1-based) of the open file, whose first line reads `first`. */
async function comment(app: App, first: string, line: number, text: string, intent = "question", count = 1): Promise<void> {
  await app.press(`text:${first}`);
  await app.keyboard.press("mod+up");
  for (let i = 1; i < line; i++) await app.keyboard.press("down");
  await app.keyboard.press("home");
  for (let i = 1; i < count; i++) await app.keyboard.press("shift+down");
  await app.keyboard.press("shift+end");
  await app.keyboard.press("mod+alt+m");
  await app.press(`id:annotation-intent:${intent}`);
  await app.type("id:annotation-input", text);
  await app.press("id:annotation-save");
  await app.waitFor("id:annotation-form", { state: "gone" });
  await app.press(`text:${first}`);
}

async function expand(app: App, ...folders: string[]): Promise<void> {
  for (const folder of folders) await app.press(`id:tree-row:${folder}`);
}

test("Main: reading code with the tree and an annotation", async () => {
  await screen("main", "main/comonad", "paper", async (app, shot) => {
    await app.waitFor("id:file-tree");
    await expand(app, "src", "search");
    await openFile(app, "src/search/pathRank.ts");
    await app.waitFor("id:code-editor");
    await comment(
      app,
      FIRST_LINE,
      7,
      "This walks 100k paths on every keystroke. Could the previous query's survivors be reused when the new query only extends it?",
    );
    await shot("Main");
  });
}, 180_000);

test("NightCode: a worktree's code with the Changes sidebar", async () => {
  await screen("night", "night/t-0062-worktree-switch-lag", "night", async (app, shot) => {
    await app.waitFor("id:file-tree");
    await openFile(app, "ext/comonad-native/src/git.rs");
    await app.waitFor("id:code-editor");
    // The mock's tree shows where the file is.
    await app.press("id:file-path");
    await app.press("id:tree-row:src");
    await app.press("id:toggle-changes");
    await app.press("id:base-toggle");
    await app.press("id:base:main");
    await app.waitFor("id:change:README.md");
    await app.waitFor("id:changes-footer");
    // Line 176, where the mock's view starts, at 22 points a row.
    await app.scroll("id:code-editor", 175 * 22);
    await app.waitFor("text:fn normalize(path: &str) -> String {");
    await shot("NightCode");
    await app.press("id:base-toggle");
    await shot("Panels-changes");
  });
}, 180_000);

test("Diff: the unified diff with Changes", async () => {
  await screen("diff", "diff/comonad", "night", async (app, shot) => {
    await app.waitFor("id:file-tree");
    // The mock shows this screen without the tree.
    await app.press("id:toggle-tree");
    await app.press("id:toggle-changes");
    await app.press("id:change:src/search/pathRank.test.ts");
    await app.waitFor("id:diff-view");
    await app.press('text:test("pathRank replacement 3", async () => { expect(rank(3)).toBe(3); });');
    await app.press("id:annotate-comment");
    await app.waitFor("id:annotation-form");
    await app.press("id:annotation-intent:change");
    await app.type("id:annotation-input", "Twelve near-identical cases. A table-driven test would read better.");
    await app.press("id:annotation-save");
    await app.waitFor("id:annotation-form", { state: "gone" });
    await app.waitFor("id:annotation:13");
    // Writing it leaves the view scrolled sideways: open the diff again.
    await app.press("id:change:src/search/pathRank.ts");
    await app.waitFor("text:export const MAX_RESULTS = 100;");
    await app.press("id:change:src/search/pathRank.test.ts");
    await app.waitFor("id:annotation:13");
    await shot("Diff");
    // The end of a long line: the view goes sideways under the number columns.
    await app.press('text:test("pathRank replacement 3", async () => { expect(rank(3)).toBe(3); });');
    for (let i = 0; i < 3; i++) await app.keyboard.press("end");
    await shot("Diff-scrolled");
  });
}, 180_000);

test("DiffSplit: a branch browsed read-only, side by side", async () => {
  await screen("split", "split/comonad", "paper", async (app, shot) => {
    await app.waitFor("id:file-tree");
    await app.press("id:location-pill");
    await app.press("id:location-branch:feature/rank-cache");
    await app.waitFor("id:location-read-only");
    await app.press("id:toggle-changes");
    await app.press("id:base-toggle");
    await app.press("id:base:main");
    await app.press("id:change:src/search/pathRank.ts");
    await app.waitFor("id:diff-view");
    await app.press("id:diff-layout");
    await app.waitFor("id:diff-editor-old");
    // The mock shows the branch's list on the left, and no Changes sidebar.
    await app.press("id:toggle-changes");
    await app.waitFor("id:changes-panel", { state: "gone" });
    await shot("DiffSplit");
    await app.press("text:  return RankCache.keep(q, out.sort(byScoreThenLength));");
    await app.keyboard.press("end");
    await shot("DiffSplit-scrolled");
  });
}, 180_000);

test("Panels: search, annotations, links", async () => {
  await screen("panels", "main/comonad", "night", async (app, shot) => {
    // One already sent to the agent, then two waiting.
    await openFile(app, "src/App.tsx");
    await app.waitFor("id:code-editor");
    await comment(app, 'import { rankPaths } from "./search/pathRank";', 1, "open() returns true even when showFile drops the request.", "comment");
    await app.press("id:toggle-annotations");
    await app.press("id:copy-for-agent");
    await app.waitFor("text:Sent to agent · 1");
    await app.press("id:toggle-annotations");
    await openFile(app, "src/search/pathRank.test.ts");
    await comment(app, 'test("ranks", () => {', 10, "Twelve near-identical cases. A table-driven test would read better.", "change", 5);
    await openFile(app, "src/search/pathRank.ts");
    await app.waitFor(`text:${FIRST_LINE}`);
    await comment(app, FIRST_LINE, 7, "Could the previous query's survivors be reused when the new query only extends it?");
    await app.press("id:toggle-annotations");
    await app.press("id:filter:pending");
    await shot("Panels-annotations");
    await app.press("id:toggle-search");
    // The mock's state: whole word, not fuzzy.
    await app.press("id:search-toggle-word");
    await app.type("id:search-files-input", "rankPaths");
    await app.waitFor("id:search-file:src/App.tsx");
    await app.waitUntil(() => app.texts().some((text) => /^\d+ in \d+ files?$/.test(text)));
    await shot("Panels-search");
    // The caret in the function the mock's panel is about.
    await app.press("text:export function rankPaths(query: string, paths: string[]): Ranked[] { >> nth=0");
    await app.press("id:toggle-backlinks");
    await app.waitFor("id:note-mentions");
    await shot("Panels-links");
  });
}, 180_000);

test("Markdown: a rendered note with Links", async () => {
  await screen("markdown", "vault/Research", "paper", async (app, shot) => {
    await openFile(app, "Reading/Comonads for readers.md");
    await app.waitFor("id:markdown-view");
    // The mock's tree shows the note open in it.
    await app.press("id:file-path");
    await app.waitFor("id:tree-row:Zippers.md");
    await app.press("id:toggle-backlinks");
    await shot("Markdown");
  });
}, 180_000);

test("Edit: the split with find and replace and link completion", async () => {
  const editing = async (app: App, shot: (file: string) => Promise<void>) => {
    await openFile(app, "Reading/Comonads for readers.md");
    await app.waitFor("id:markdown-view");
    await app.press("id:view-split");
    // The mock shows this screen without the tree.
    await app.press("id:toggle-tree");
    await app.press("id:toggle-edit");
    await app.keyboard.press("mod+alt+f");
    await app.type("id:find-input", "extend");
    await app.press("id:find-word");
    await app.type("id:replace-input", "extend");
    await app.keyboard.press("mod+g");
    await app.waitFor("text:2 of 3");
    await app.keyboard.press("mod+f");
    // A link half typed at the end, its list open: the header says Unsaved.
    await app.press("text:## Further reading >> nth=0");
    await app.keyboard.press("shift+g");
    await app.keyboard.press("o");
    await app.type("id:code-editor", "[[Sto");
    // The list is the editor's own, with no view to wait for: give it time to show.
    await expectStays(() => (app.value("id:code-editor") ?? "").includes("[[Sto"), { app, ms: 1500, what: "the typed link" });
    await shot("Edit");
  };
  await screen("edit", "vault/Research", "paper", editing, undefined, "vim");
}, 180_000);

test("QuickOpen: files and commands", async () => {
  await screen("quick", "main/comonad", "paper", async (app, shot) => {
    // Two files read before, for the Recent section.
    await openFile(app, "src/App.tsx");
    await openFile(app, "docs/decisions.md");
    // Commands run before, for "Recently used".
    const run = async (words: string, id: string) => {
      await app.keyboard.press("mod+shift+p");
      await app.waitFor("id:quick-input");
      await app.type("id:quick-input", words);
      await app.waitFor(`id:command:${id}`);
      await app.keyboard.press("enter");
    };
    await run("switch branch", "location.switch");
    await app.keyboard.press("escape");
    await run("focus mode", "view.focus");
    await run("focus mode", "view.focus");
    await openFile(app, "src/App.tsx");
    await app.keyboard.press("mod+p");
    await app.waitFor("id:quick-input");
    await app.type("id:quick-input", "prank");
    await app.waitFor("id:quick:src/search/pathRank.ts");
    await app.waitFor("id:quick:ext/comonad-native/src/pickerRank.rs");
    await shot("QuickOpen-files");
    await app.keyboard.press("escape");
    await app.keyboard.press("mod+shift+p");
    await app.waitFor("id:quick-input");
    await app.type("id:quick-input", "theme");
    await shot("QuickOpen-commands");
  }, "system");
}, 180_000);

test("Picker: branches and worktrees", async () => {
  await screen("picker", "picker/comonad", "night", async (app, shot) => {
    await app.waitFor("id:file-tree");
    await app.press("id:location-pill");
    await app.waitFor("id:location-branch:feature/rank-cache");
    // The mock shows the agent worktrees folded away.
    await app.waitFor(`id:location-dirty:/private${FIXTURES}/picker/comonad/worktrees/T-0067-file-open-and-gap`);
    // By keyboard, so no pointer is left over a row.
    await app.keyboard.press("down");
    await app.keyboard.press("down");
    await app.keyboard.press("enter");
    await app.waitFor("id:location-branch:feature/rank-cache");
    await shot("Picker");
  });
}, 180_000);

test("Settings: Appearance", async () => {
  await screen("settings", "main/comonad", "paper", async (app, shot) => {
    await app.waitFor("id:file-tree");
    await app.keyboard.press("mod+,");
    await app.press("id:settings-part:appearance");
    await shot("Settings");
  });
}, 180_000);

test("Empty: no folder open", async () => {
  await screen("empty", null, "night", async (app, shot) => {
    await app.waitFor("id:recent-folder:operad");
    expect(app.shows("id:notice")).toBe(false);
    expect(app.texts().join("")).not.toContain("Cannot open");
    await shot("Empty");
  });
  expect(true).toBe(true);
}, 180_000);
