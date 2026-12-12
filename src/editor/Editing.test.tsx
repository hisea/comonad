import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { copyFixture, removeCopy, WORK, open, test } from "../testing/testing";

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

async function start(folder: string, data: string, settings?: Record<string, unknown>): Promise<App> {
  if (settings) await fs.writeFile(`${data}/settings.json`, JSON.stringify(settings, null, 2) + "\n");
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1100,
    height: 800,
    colorScheme: "light",
    modules: native(folder, data),
  });
  await app.waitFor("id:file-tree");
  return app;
}

async function openEditable(app: App, file: string): Promise<void> {
  await app.press(`text:${file}`);
  await app.waitFor("id:code-editor");
  await app.press("id:toggle-edit");
  await app.waitUntil(() => app.accessibility("id:toggle-edit")?.pressed === "true");
}

function editor(app: App): string {
  return app.value("id:code-editor") ?? "";
}

async function runCommand(app: App, query: string, id: string): Promise<void> {
  await app.keyboard.press("mod+shift+p");
  await app.waitFor("id:command-palette");
  await app.type("id:quick-input", query);
  await app.waitFor(`id:command:${id}`);
  await app.press(`id:command:${id}`);
  await app.waitFor("id:command-palette", { state: "gone" });
}

async function openMain(app: App): Promise<void> {
  await app.press("text:src");
  await app.waitFor("text:main.rs");
  await openEditable(app, "main.rs");
}

test("Go to Line takes a line or a line and column through the palette's own input", async () => {
  const folder = await copyFixture("editor-goto");
  const data = await tempData("editor-goto-data");
  const app = await start(folder, data);
  try {
    await openMain(app);
    await app.keyboard.press("ctrl+g");
    await app.waitFor("id:go-to-line");
    await app.type("id:quick-input", "4:5");
    await app.keyboard.press("enter");
    await app.waitFor("id:go-to-line", { state: "gone" });
    await app.type("id:code-editor", "X");
    await app.waitUntil(() => editor(app).split("\n")[3] === '    Xformat!("Hello, {name}!")');
  } finally {
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("editor commands are in the palette, editing ones only when the text is editable", async () => {
  const folder = await copyFixture("editor-palette");
  const data = await tempData("editor-palette-data");
  const app = await start(folder, data);
  try {
    await app.press("text:src");
    await app.waitFor("text:main.rs");
    await app.press("text:main.rs");
    await app.waitFor("id:code-editor");
    await app.keyboard.press("mod+shift+p");
    await app.waitFor("id:command-palette");
    // Select All is a selection command: it applies in the read-only view too.
    await app.waitFor("id:command:editor.selectAll");
    await app.press("id:command:editor.selectAll");
    expect(app.shows("id:command-palette")).toBe(false);

    await app.keyboard.press("mod+shift+p");
    await app.waitFor("id:command-palette");
    await app.type("id:quick-input", "Delete Line");
    await app.wait(80);
    expect(app.shows("id:command:editor.deleteLine")).toBe(false);
    // Paragraph movement moves the caret: it works in a read-only view.
    await app.clear("id:quick-input");
    await app.type("id:quick-input", ">Move Paragraph Up");
    await app.waitFor("id:command:editor.moveParagraphUp");
    await app.keyboard.press("escape");
    await app.waitFor("id:command-palette", { state: "gone" });

    await app.press("id:toggle-edit");
    await app.waitUntil(() => app.accessibility("id:toggle-edit")?.pressed === "true");
    await app.keyboard.press("mod+shift+p");
    await app.waitFor("id:command-palette");
    await app.type("id:quick-input", "Delete Line");
    await app.waitFor("id:command:editor.deleteLine");
    await app.keyboard.press("escape");
    await app.waitFor("id:command-palette", { state: "gone" });
  } finally {
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("line commands edit, and undo goes through the file's own history", async () => {
  const folder = await copyFixture("editor-lines");
  const data = await tempData("editor-lines-data");
  const app = await start(folder, data);
  try {
    await openMain(app);
    const before = editor(app);
    // Comments use the language the highlighter detected: Rust's //.
    await app.keyboard.press("mod+/");
    await app.waitUntil(() => editor(app).startsWith("A small Rust file"));
    const afterComment = editor(app);
    await app.wait(400);
    // Copy the current line below, then undo it from the file's own history.
    await runCommand(app, "Copy Line Down", "editor.duplicateLinesDown");
    await app.waitUntil(
      () => editor(app).split("\n").filter((line) => line === "A small Rust file for Comonad's tests.").length === 2,
    );
    await runCommand(app, "Undo", "edit.undo");
    await app.waitUntil(() => editor(app) === afterComment);
    await runCommand(app, "Redo", "edit.redo");
    await app.waitUntil(() => editor(app) !== afterComment);
  } finally {
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("multiple carets add above and below and type on every line", async () => {
  const folder = await copyFixture("editor-carets");
  const data = await tempData("editor-carets-data");
  const app = await start(folder, data);
  try {
    await openMain(app);
    await app.keyboard.press("mod+alt+down");
    await app.keyboard.press("mod+alt+down");
    await app.type("id:code-editor", "X");
    await app.waitUntil(() => editor(app).split("\n").slice(0, 3).every((line) => line.startsWith("X")));
  } finally {
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("auto-closing brackets and auto-indent follow their settings", async () => {
  const folder = await copyFixture("editor-auto");
  const data = await tempData("editor-auto-data");
  await fs.writeFile(`${folder}/auto.txt`, "    indented\n");
  const app = await start(folder, data);
  try {
    await app.press("id:file-tree >> text:auto.txt");
    // The file is already open: toggle from the editor instead of pressing
    // its name again, which the merged file header also shows.
    await app.press("id:toggle-edit");
    await app.waitUntil(() => app.accessibility("id:toggle-edit")?.pressed === "true");
    await app.keyboard.press("mod+down");
    await app.type("id:code-editor", "(");
    await app.waitUntil(() => editor(app).endsWith("()"));
    await app.keyboard.press("enter");
    await app.type("id:code-editor", "X");
    await app.waitUntil(() => editor(app).includes("\n    X"));

    // Both settings off: the bracket stays alone, and the next line starts at the left.
    await app.keyboard.press("mod+,");
    await app.waitFor("id:settings-view");
    await app.press("id:settings-part:code");
    await app.press("id:settings-auto-close");
    await app.press("id:settings-auto-indent");
    await app.wait(100);
    await app.keyboard.press("escape");
    await app.waitFor("id:settings-view", { state: "gone" });
    await app.type("id:code-editor", "[");
    await app.waitUntil(() => editor(app).includes("X["));
    await app.keyboard.press("enter");
    await app.type("id:code-editor", "Y");
    await app.waitUntil(() => editor(app).split("\n").some((line) => line === "Y"));
  } finally {
    await removeCopy(folder);
    await removeCopy(data);
  }
});
