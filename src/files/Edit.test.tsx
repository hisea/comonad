import { expect } from "nsh/test";
import fs from "fs/promises";
import { PROMPT_ACTIONS } from "./edit";
import { copyFixture, removeCopy, open, test } from "../testing/testing";

// Each test works on a copy of the fixture of its own: test files run in parallel.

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

/** The app on folder `dir`, with `name` (a file at the top of it) open. */
async function openIn(dir: string, name: string): Promise<App> {
  const app = await open("../App.tsx", { platform: "macos", width: 1000, height: 700, modules: native([dir]) });
  await app.waitFor("id:file-tree");
  await app.press(`text:${name}`);
  await app.waitFor("id:code-editor");
  await app.waitFor("id:toggle-edit");
  return app;
}

const editor = (app: App) => app.value("id:code-editor") ?? "";

/** Types `text` at the end of the open file (`type` types at the caret). */
async function typeAtEnd(app: App, text: string) {
  await app.keyboard.press("mod+down");
  await app.type("id:code-editor", text);
}

/** Makes the open file editable and types `text` at its end. */
async function edit(app: App, text: string) {
  if (app.shows("id:toggle-edit")) await app.press("id:toggle-edit");
  await app.waitFor("label:Stop editing");
  await typeAtEnd(app, text);
}

const NOTES = "Notes kept beside the code.\n";

test("the code view is read-only until Edit, and the shortcut toggles it", async () => {
  const dir = await copyFixture("edit-toggle");
  await fs.writeFile(`${dir}/notes.txt`, NOTES);
  const app = await openIn(dir, "notes.txt");

  await expect(app.type("id:code-editor", "typed")).rejects.toThrow("not editable");
  expect(editor(app)).toBe(NOTES);

  await app.keyboard.press("mod+shift+e");
  await app.waitFor("label:Stop editing");
  await typeAtEnd(app, "typed");
  await app.waitUntil(() => editor(app) === NOTES + "typed");

  await app.keyboard.press("mod+shift+e");
  await app.waitFor("label:Edit");
  await expect(app.type("id:code-editor", " more")).rejects.toThrow("not editable");
  expect(editor(app)).toBe(NOTES + "typed");
  // Nothing was saved.
  expect(await fs.readFile(`${dir}/notes.txt`, "utf8")).toBe(NOTES);
  await removeCopy(dir);
});

test("an edit is marked unsaved in the header and the tree; cmd+S saves it, and undo and redo still work", async () => {
  const dir = await copyFixture("edit-save");
  const file = `${dir}/notes.txt`;
  await fs.writeFile(file, NOTES);
  const app = await openIn(dir, "notes.txt");
  expect(app.shows("id:status:unsaved")).toBe(false);

  await edit(app, "Added.");
  await app.waitFor("id:status:unsaved");
  await app.waitFor("id:unsaved:notes.txt");
  // Nothing saves by itself.
  await app.wait(600);
  expect(await fs.readFile(file, "utf8")).toBe(NOTES);

  await app.keyboard.press("mod+s");
  await app.waitFor("id:status:unsaved", { state: "gone" });
  expect(app.shows("id:unsaved:notes.txt")).toBe(false);
  expect(await fs.readFile(file, "utf8")).toBe(NOTES + "Added.");
  // Its own save is not taken for a change on disk.
  await app.wait(600);
  expect(app.shows("id:status:changed")).toBe(false);

  // The save kept the history: undo takes the edit back, redo does it again.
  await app.keyboard.press("mod+z");
  await app.waitUntil(() => !editor(app).includes("Added."));
  await app.waitFor("id:status:unsaved");
  await app.keyboard.press("mod+shift+z");
  await app.waitUntil(() => editor(app) === NOTES + "Added.");
  await app.waitFor("id:status:unsaved", { state: "gone" });
  await removeCopy(dir);
});

test("a CRLF file keeps its line endings, and a missing final newline stays missing", async () => {
  const dir = await copyFixture("edit-crlf");
  const file = `${dir}/crlf.txt`;
  await fs.writeFile(file, "one\r\ntwo\r\nthree");
  const app = await openIn(dir, "crlf.txt");

  await edit(app, "\nfour");
  await app.waitFor("id:status:unsaved");
  await app.press("id:save");
  await app.waitFor("id:status:unsaved", { state: "gone" });
  expect(await fs.readFile(file, "utf8")).toBe("one\r\ntwo\r\nthree\r\nfour");
  await removeCopy(dir);
});

test("an LF file without a final newline gets none", async () => {
  const dir = await copyFixture("edit-no-newline");
  const file = `${dir}/last.txt`;
  await fs.writeFile(file, "alpha\nbeta");
  const app = await openIn(dir, "last.txt");

  await edit(app, " gamma");
  await app.keyboard.press("mod+s");
  await app.waitFor("id:status:unsaved", { state: "gone" });
  expect(await fs.readFile(file, "utf8")).toBe("alpha\nbeta gamma");
  await removeCopy(dir);
});

test("a save over a change on disk is refused, and the edit stays, in conflict", async () => {
  const dir = await copyFixture("edit-conflict");
  const file = `${dir}/notes.txt`;
  await fs.writeFile(file, NOTES);
  const app = await openIn(dir, "notes.txt");

  await edit(app, "Mine.");
  await app.waitFor("id:status:unsaved");
  await fs.writeFile(file, "Theirs, written outside.\n");
  await app.keyboard.press("mod+s");
  await app.waitFor("id:save-notice");
  expect(await fs.readFile(file, "utf8")).toBe("Theirs, written outside.\n");
  await app.waitFor("id:status:conflict");
  // The edit is still on screen.
  expect(editor(app)).toBe(NOTES + "Mine.");
  await removeCopy(dir);
});

test("switching files keeps unsaved edits without asking, and the header counts them", async () => {
  const dir = await copyFixture("edit-switch");
  const file = `${dir}/notes.txt`;
  await fs.writeFile(file, NOTES);
  const app = await openIn(dir, "notes.txt");

  await edit(app, "One.");
  await app.waitFor("id:status:unsaved");
  await app.press("text:Zeta.toml");
  await app.waitUntil(() => !editor(app).includes("One."));
  expect(app.dialogs()).toEqual([]);
  await app.waitFor("label:1 file with unsaved changes");
  expect(await fs.readFile(file, "utf8")).toBe(NOTES);

  // Back: the edit is still there, and undo works after the editor came back.
  await app.press("role:treeitem[notes.txt]");
  await app.waitUntil(() => editor(app) === NOTES + "One.");
  await app.waitFor("id:status:unsaved");
  let undone = 0;
  while (editor(app) !== NOTES && undone < 20) {
    await app.keyboard.press("mod+z");
    undone++;
  }
  expect(editor(app)).toBe(NOTES);
  expect(app.dialogs()).toEqual([]);
  await removeCopy(dir);
});

test("opening another file without unsaved changes does not ask", async () => {
  const dir = await copyFixture("edit-no-prompt");
  await fs.writeFile(`${dir}/notes.txt`, NOTES);
  const app = await openIn(dir, "notes.txt");
  await app.press("id:toggle-edit");
  await app.press("text:Zeta.toml");
  await app.waitUntil(() => !editor(app).startsWith("Notes"));
  expect(app.dialogs()).toEqual([]);
  await removeCopy(dir);
});

test("closing the window with unsaved changes asks first", async () => {
  const dir = await copyFixture("edit-close");
  await fs.writeFile(`${dir}/notes.txt`, NOTES);
  const app = await openIn(dir, "notes.txt");
  let answer: string | null = PROMPT_ACTIONS.cancel;
  app.onDialog(() => answer);
  await edit(app, "Unsaved.");
  await app.waitFor("id:status:unsaved");

  await app.window("main").pressClose();
  await app.waitUntil(() => app.dialogs().length === 1);
  await app.wait(200);
  expect(app.dialogs()[0]).toMatchObject({
    title: "Save the changes to notes.txt?",
    buttons: ["Save all", "Discard all", "Cancel"],
  });
  expect(app.window("main").state()).not.toBe(null);

  answer = PROMPT_ACTIONS.discardAll;
  await app.window("main").pressClose();
  await app.waitUntil(() => app.window("main").state() === null);
  expect(await fs.readFile(`${dir}/notes.txt`, "utf8")).toBe(NOTES);
  await removeCopy(dir);
});

test("quitting with unsaved changes asks first; Save saves, then quits", async () => {
  const dir = await copyFixture("edit-quit");
  await fs.writeFile(`${dir}/notes.txt`, NOTES);
  const app = await open("../App.tsx", { platform: "macos", width: 1000, height: 700, modules: native([dir]) });
  await app.waitFor("text:notes.txt");
  await app.press("text:notes.txt");
  await app.waitFor("id:toggle-edit");
  let answer: string | null = PROMPT_ACTIONS.cancel;
  app.onDialog(() => answer);

  await edit(app, "Quit.");
  await app.waitFor("id:status:unsaved");
  await app.quitRequest();
  await app.waitUntil(() => app.dialogs().length === 1);
  await app.wait(200);
  expect(app.quit()).toBe(false);
  expect(app.dialogs()[0]).toMatchObject({ buttons: ["Save all", "Discard all", "Cancel"] });

  answer = PROMPT_ACTIONS.saveAll;
  await app.quitRequest();
  await app.waitUntil(() => app.quit());
  expect(await fs.readFile(`${dir}/notes.txt`, "utf8")).toBe(NOTES + "Quit.");
  await removeCopy(dir);
});

test("quitting without unsaved changes does not ask", async () => {
  const dir = await copyFixture("edit-quit-clean");
  const app = await open("../App.tsx", { platform: "macos", width: 1000, height: 700, modules: native([dir]) });
  await app.waitFor("id:file-tree");
  await app.quitRequest();
  await app.waitUntil(() => app.quit());
  expect(app.dialogs()).toEqual([]);
  await removeCopy(dir);
});

test("annotations follow the user's own edits; one whose text is edited away goes stale", async () => {
  const dir = await copyFixture("edit-annotations");
  const file = `${dir}/src/main.rs`;
  const text = await fs.readFile(file, "utf8");
  const app = await open("../App.tsx", { platform: "macos", width: 1200, height: 800, modules: native([dir]) });
  await app.waitFor("id:file-tree");
  await app.press("text:src");
  await app.press("text:main.rs");
  await app.waitFor("text:fn main() {");

  // The caret at the start of `line` (0-based).
  const caretAt = async (line: number) => {
    await app.press("text:fn main() {");
    await app.keyboard.press("mod+up");
    for (let i = 0; i < line; i++) await app.keyboard.press("down");
    await app.keyboard.press("home");
  };
  const annotate = async (line: number, kind: string, note: string) => {
    await caretAt(line);
    await app.keyboard.press("shift+end");
    await app.press(`id:annotate-${kind}`);
    await app.waitFor("id:annotation-form");
    await app.type("id:annotation-input", note);
    await app.keyboard.press("mod+enter");
    await app.waitFor("id:annotation-form", { state: "gone" });
  };
  await annotate(2, "comment", "About greet");
  await annotate(9, "deletion", "agent is gone");
  await app.waitFor("id:annotation:3");
  await app.waitFor("id:annotation:10");

  // Two lines typed at the top: the comment moves down with its text.
  await app.press("id:toggle-edit");
  await app.waitFor("label:Stop editing");
  await caretAt(0);
  await app.type("id:code-editor", "// one\n// two\n");
  await app.waitFor("id:annotation:5");
  expect(app.shows("id:annotation:3")).toBe(false);

  // The deleted line typed over: the deletion is stale, as on a reload.
  await caretAt(11);
  await app.keyboard.press("shift+end");
  await app.type("id:code-editor", "    // gone");
  await app.waitFor("id:stale-bar");
  expect(app.texts()).toContain("1 annotation no longer matches the file");
  expect(app.shows("id:annotation:12")).toBe(false);
  // Annotations never change the file, and edits are not saved by themselves.
  expect(await fs.readFile(file, "utf8")).toBe(text);
  await removeCopy(dir);
});

test("Markdown source is edited like code, and the rendered view shows the edited text", async () => {
  const dir = await copyFixture("edit-markdown");
  const file = `${dir}/README.md`;
  const text = await fs.readFile(file, "utf8");
  const app = await open("../App.tsx", { platform: "macos", width: 1000, height: 700, modules: native([dir]) });
  await app.waitFor("id:file-tree");
  await app.press("text:README.md");
  // Markdown opens rendered; Edit goes to the source.
  await app.waitFor("id:markdown-view");
  expect(app.shows("id:code-editor")).toBe(false);

  await edit(app, "\nAn edited line.\n");
  await app.waitFor("id:code-editor");
  await app.waitFor("id:status:unsaved");

  // Rendered: the edit shows, not yet saved.
  await app.press("id:view-rendered");
  await app.waitFor("id:markdown-view");
  await app.waitFor("text:An edited line.");
  expect(await fs.readFile(file, "utf8")).toBe(text);

  // Edit goes back to the source, whose history is kept.
  await app.press("id:toggle-edit");
  await app.press("id:toggle-edit");
  await app.waitFor("label:Stop editing");
  await app.waitFor("id:markdown-view", { state: "gone" });
  // Typed key by key: undo takes it back in steps.
  let undone = 0;
  while (editor(app) !== text && undone < 40) {
    await app.keyboard.press("mod+z");
    undone++;
  }
  expect(editor(app)).toBe(text);
  await app.waitFor("id:status:unsaved", { state: "gone" });

  for (let i = 0; i < undone; i++) await app.keyboard.press("mod+shift+z");
  await app.waitUntil(() => editor(app) === text + "\nAn edited line.\n");
  await app.keyboard.press("mod+s");
  await app.waitFor("id:status:unsaved", { state: "gone" });
  expect(await fs.readFile(file, "utf8")).toBe(text + "\nAn edited line.\n");
  await removeCopy(dir);
});

// Big enough that each keystroke's work takes milliseconds, the delay at which a
// text handed back to the editor used to land after the next key.
test("text typed faster than the app follows stays in order", async () => {
  const dir = await copyFixture("edit-fast");
  const file = `${dir}/big.txt`;
  const body = Array.from({ length: 4_000 }, (_, i) => `line ${i}`).join("\n") + "\n";
  await fs.writeFile(file, body);
  const app = await openIn(dir, "big.txt");

  const typed = "the quick brown fox jumps over the lazy dog, and then naps";
  await edit(app, typed);
  await app.waitFor("id:status:unsaved");
  expect(editor(app)).toBe(body + typed);
  await app.press("id:save");
  await app.waitFor("id:status:unsaved", { state: "gone" });
  expect(await fs.readFile(file, "utf8")).toBe(body + typed);
  await removeCopy(dir);
});
