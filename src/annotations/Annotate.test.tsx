import { expect } from "nsh/test";
import fs from "fs/promises";
import { copyFixture, removeCopy, open, test } from "../testing/testing";

// Selections are made with the keyboard: a press on a line gives the editor the
// focus, mod+up goes to the top, and the arrows and shift select (a drag from
// the test agent does not aim at characters). Each test works on a copy of the
// fixture of its own. Headless runs have no data directory: the annotations are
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

async function openFolder(dir: string): Promise<App> {
  const app = await open("../App.tsx", { platform: "macos", width: 1200, height: 800, modules: native([dir]) });
  await app.waitFor("id:file-tree");
  return app;
}

async function openMain(dir: string): Promise<App> {
  const app = await openFolder(dir);
  await app.press("text:src");
  await app.press("text:main.rs");
  await app.waitFor("text:fn main() {");
  return app;
}

/** Puts the caret at the start of `line` (0-based). */
async function caretAt(app: App, line: number): Promise<void> {
  await app.press("text:fn main() {");
  await app.keyboard.press("mod+up");
  for (let i = 0; i < line; i++) await app.keyboard.press("down");
  await app.keyboard.press("home");
}

/** Selects the whole of `line` (0-based), without its line break. */
async function selectLine(app: App, line: number): Promise<void> {
  await caretAt(app, line);
  await app.keyboard.press("shift+end");
}

/** Writes `text` in the open form and saves it with cmd+Enter. */
async function write(app: App, text: string): Promise<void> {
  await app.waitFor("id:annotation-form");
  await app.type("id:annotation-input", text);
  await app.keyboard.press("mod+enter");
  await app.waitFor("id:annotation-form", { state: "gone" });
}

/** The y of the top of what `selector` names. */
function top(app: App, selector: string): number {
  const layout = app.layout(selector);
  if (!layout) throw new Error(`not laid out: ${selector}`);
  return layout.y;
}

test("a comment is drawn under its range, and the file on disk does not change", async () => {
  const dir = await copyFixture("annotate-comment");
  const file = `${dir}/src/main.rs`;
  const bytes = await fs.readFile(file);
  const { mtimeMs } = await fs.stat(file);
  const app = await openMain(dir);

  // No selection, no actions.
  expect(app.shows("id:selection-actions")).toBe(false);
  await selectLine(app, 2);
  await app.waitFor("id:selection-actions");
  await app.press("id:annotate-comment");
  await app.waitFor("id:annotation-form");
  // Nothing to save yet.
  expect(app.enabled("id:annotation-save")).toBe(false);
  await app.type("id:annotation-input", "Why a String?");
  await app.press("id:annotation-save");
  await app.waitFor("id:annotation-form", { state: "gone" });

  // Under line 3, above line 4.
  await app.waitFor("id:annotation:3");
  expect(app.texts()).toContain("Why a String?");
  const block = top(app, "id:annotation:3");
  expect(block).toBeGreaterThan(top(app, "text:fn greet(name: &str) -> String {"));
  expect(block).toBeLessThan(top(app, 'text:    format!("Hello, {name}!")'));
  // The file is marked in the tree, and counted as pending.
  await app.waitFor("id:annotated:main.rs");
  // Its pencil sits on the name's line, as every mark on a row does.
  const nameFrame = app.layout("id:name:main.rs")!;
  const markFrame = app.layout("id:annotated:main.rs")!;
  expect(Math.abs(nameFrame.y + nameFrame.height / 2 - (markFrame.y + markFrame.height / 2))).toBeLessThanOrEqual(1);
  expect(app.shows("id:toggle-annotations-badge")).toBe(false);

  await app.wait(600); // a few polls of the file
  expect(await fs.readFile(file)).toEqual(bytes);
  expect((await fs.stat(file)).mtimeMs).toBe(mtimeMs);
  expect(app.value("id:code-editor")).toBe(new TextDecoder().decode(bytes));
  await removeCopy(dir);
});

test("Escape cancels the form; the shortcuts start one", async () => {
  const dir = await copyFixture("annotate-cancel");
  const app = await openMain(dir);
  await selectLine(app, 7);
  await app.keyboard.press("mod+alt+m");
  await app.waitFor("id:annotation-form");
  await app.type("id:annotation-input", "not kept");
  await app.keyboard.press("escape");
  await app.waitFor("id:annotation-form", { state: "gone" });
  expect(app.texts()).not.toContain("not kept");
  expect(app.shows("id:toggle-annotations")).toBe(true);

  // Comment and deletion need a selection: with a caret, nothing starts.
  await caretAt(app, 7);
  await app.keyboard.press("mod+alt+m");
  await app.keyboard.press("mod+alt+d");
  await app.wait(100);
  expect(app.shows("id:annotation-form")).toBe(false);
  await removeCopy(dir);
});

test("a suggested deletion has no block until the caret is in it; it can be deleted there", async () => {
  const dir = await copyFixture("annotate-deletion");
  const app = await openMain(dir);
  await selectLine(app, 8);
  await app.keyboard.press("mod+alt+d");
  await write(app, "");
  // An empty note is fine for a deletion; no block for it.
  await app.waitFor("id:annotated:main.rs");
  expect(app.shows("id:annotation:9")).toBe(false);

  await caretAt(app, 8);
  await app.keyboard.press("right");
  await app.waitFor("id:annotation:9");
  expect(app.texts()).toContain("Suggested deletion");
  await app.press("id:delete:9");
  await app.waitFor("id:annotation:9", { state: "gone" });
  await app.waitFor("id:annotated:main.rs", { state: "gone" });
  await removeCopy(dir);
});

test("a suggested insertion with no selection goes after the caret's line, as a block", async () => {
  const dir = await copyFixture("annotate-insertion");
  const app = await openMain(dir);
  await caretAt(app, 6);
  await app.keyboard.press("mod+alt+i");
  await write(app, '    log("start");');
  await app.waitFor("id:annotation:7");
  expect(app.texts()).toContain('    log("start");');
  expect(app.texts()).toContain("Suggested insertion");
  const block = top(app, "id:annotation:7");
  expect(block).toBeGreaterThan(top(app, "text:fn main() {"));
  expect(block).toBeLessThan(top(app, 'text:    let name = "reader";'));
  await removeCopy(dir);
});

test("an annotation is edited and deleted from its block", async () => {
  const dir = await copyFixture("annotate-edit");
  const app = await openMain(dir);
  await selectLine(app, 2);
  await app.press("id:annotate-comment");
  await write(app, "First thought");
  await app.waitFor("text:First thought");

  await app.press("id:edit:3");
  await app.waitFor("id:annotation-form");
  expect(app.value("id:annotation-input")).toBe("First thought");
  await app.clear("id:annotation-input");
  await app.type("id:annotation-input", "Second thought");
  await app.press("id:annotation-save");
  await app.waitFor("text:Second thought");
  expect(app.texts()).not.toContain("First thought");

  await app.press("id:delete:3");
  await app.waitFor("id:annotation:3", { state: "gone" });
  expect(app.texts()).not.toContain("Second thought");
  expect(app.shows("id:toggle-annotations")).toBe(true);
  await removeCopy(dir);
});

test("on a reload, annotations follow their text; stale ones go to the bar, where they can be deleted", async () => {
  const dir = await copyFixture("annotate-reload");
  const file = `${dir}/src/main.rs`;
  const app = await openMain(dir);
  await selectLine(app, 2);
  await app.press("id:annotate-comment");
  await write(app, "About greet");
  await selectLine(app, 9);
  await app.press("id:annotate-deletion");
  await write(app, "agent is gone");
  await app.waitFor("id:annotation:3");
  await app.waitFor("id:annotation:10");

  // Two lines added at the top, the deleted line changed.
  const text = await fs.readFile(file, "utf8");
  const edited = "// one\n// two\n" + text.replace('greet("agent")', 'greet("user")');
  await fs.writeFile(file, edited);
  await app.waitUntil(() => app.value("id:code-editor") === edited);

  await app.waitFor("id:annotation:5");
  expect(app.shows("id:annotation:3")).toBe(false);
  await app.waitFor("id:stale-bar");
  expect(app.texts()).toContain("1 annotation no longer matches the file");
  expect(app.texts()).toContain('“println!("{}", greet("agent"));”');
  // Not drawn in the text, at its old line or anywhere else.
  expect(app.shows("id:annotation:10")).toBe(false);
  expect(app.shows("id:annotation:12")).toBe(false);

  await app.press("id:stale-delete:0");
  await app.waitFor("id:stale-bar", { state: "gone" });
  expect(app.shows("id:annotation:5")).toBe(true);
  await removeCopy(dir);
});

test("a stale bar with more rows than fit keeps its list inside, where it scrolls", async () => {
  const dir = await copyFixture("annotate-stale-many");
  const file = `${dir}/src/main.rs`;
  const app = await openMain(dir);
  for (let i = 0; i < 8; i++) {
    await selectLine(app, 2);
    await app.press("id:annotate-comment");
    await write(app, `Note ${i}`);
  }

  const edited = "// nothing left\n";
  await fs.writeFile(file, edited);
  await app.waitFor("text:8 annotations no longer match the file");

  const bar = app.layout("id:stale-bar")!;
  const list = app.layout("id:stale-list")!;
  expect(bar.height).toBeLessThanOrEqual(160);
  expect(list.y + list.height).toBeLessThanOrEqual(bar.y + bar.height);
  // The rows need more than the list shows, so this is the case that overflowed.
  const last = app.layout("id:stale:7");
  if (last) expect(last.y + last.height).toBeGreaterThan(bar.y + bar.height);
  await removeCopy(dir);
});

test("the panel lists the annotations by file; choosing one opens its file", async () => {
  const dir = await copyFixture("annotate-panel");
  const app = await openMain(dir);
  await selectLine(app, 2);
  await app.press("id:annotate-comment");
  await write(app, "On greet");
  await caretAt(app, 4);
  await app.keyboard.press("mod+alt+i");
  await write(app, "// end of greet");

  await app.press("text:README.md");
  await app.waitFor("text:A fixture folder for the tests.");
  expect(app.shows("id:annotations-panel")).toBe(false);
  await app.press("id:toggle-annotations");
  await app.waitFor("id:annotations-panel");
  expect(app.texts()).toContain("2 pending");
  expect(app.shows("id:panel-file:src/main.rs")).toBe(true);
  expect(app.texts()).toContain("On greet");
  expect(app.texts()).toContain("// end of greet");

  await app.press("id:panel:src/main.rs:3");
  await app.waitFor("text:fn main() {");
  await app.waitFor("id:annotation:3");
  expect(app.shows("id:panel-file:src/main.rs")).toBe(true);

  // The shortcut hides it again.
  await app.keyboard.press("mod+alt+b");
  await app.waitFor("id:annotations-panel", { state: "gone" });
  await removeCopy(dir);
});
