import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { copyFixture, MARKDOWN_FIXTURE, removeCopy, WORK, open, test } from "../testing/testing";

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

async function start(folder: string, data: string, settings: Record<string, unknown> = {}, clipboard?: string): Promise<App> {
  await fs.writeFile(`${data}/settings.json`, JSON.stringify({ autoClose: false, ...settings }, null, 2) + "\n");
  const app = await open("../App.tsx", { platform: "macos", width: 1100, height: 800, colorScheme: "light", clipboard, modules: native(folder, data) });
  await app.waitFor("id:file-tree");
  return app;
}

/** Opens `note.md` in the source, editable, with the caret at its end. */
async function openSource(app: App, file = "note.md"): Promise<void> {
  await app.press(`id:file-tree >> text:${file}`);
  await app.waitFor("id:markdown-view");
  await app.keyboard.press("mod+shift+e");
  await app.waitFor("id:code-editor");
  await app.waitUntil(() => app.accessibility("id:toggle-edit")?.pressed === "true");
  await app.keyboard.press("mod+down");
  await app.wait(150);
}

async function typeChars(app: App, chars: readonly string[]): Promise<void> {
  for (const ch of chars) {
    await app.type("id:code-editor", ch);
    await app.wait(80);
  }
  await app.wait(200);
}

function editor(app: App): string {
  return app.value("id:code-editor") ?? "";
}

async function noteFolder(name: string, text = "# Note\n"): Promise<string> {
  const folder = await copyFixture(name, MARKDOWN_FIXTURE);
  await fs.writeFile(path.join(folder, "note.md"), text);
  return folder;
}

test("Return continues a list item, a task and a numbered item", async () => {
  const folder = await noteFolder("editing-list");
  const data = await tempData("editing-list-data");
  const app = await start(folder, data);
  try {
    await openSource(app);
    await typeChars(app, ["\n", "-", " ", "o", "n", "e"]);
    await app.keyboard.press("enter");
    await typeChars(app, ["t", "w", "o"]);
    expect(editor(app).split("\n").slice(-2)).toEqual(["- one", "- two"]);

    // A task's box continues empty; Enter on that empty item ends the list.
    await typeChars(app, ["\n", "[", " ", "]", " ", "d", "o", "n", "e"]);
    await app.keyboard.press("enter");
    await app.wait(200);
    expect(editor(app).split("\n").slice(-1)).toEqual(["- [ ] "]);
    await app.keyboard.press("enter");
    await app.wait(200);
    expect(editor(app).split("\n").slice(-1)).toEqual([""]);

    // Numbered items count up.
    await typeChars(app, ["\n", "1", ".", " ", "f", "i", "r", "s", "t"]);
    await app.keyboard.press("enter");
    await typeChars(app, ["s", "e", "c", "o", "n", "d"]);
    expect(editor(app).split("\n").slice(-2)).toEqual(["1. first", "2. second"]);
  } finally {
    app.dispose();
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("Return in a code fence inserts a plain line", async () => {
  const folder = await noteFolder("editing-fence", "# Note\n\n```\n- not a list\n");
  const data = await tempData("editing-fence-data");
  const app = await start(folder, data);
  try {
    await openSource(app);
    await app.keyboard.press("enter");
    await typeChars(app, ["a", "f", "t", "e", "r"]);
    // Inside the fence, no marker is added.
    expect(editor(app)).toContain("- not a list\n\nafter");
  } finally {
    app.dispose();
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("Tab and Shift+Tab indent and outdent a list item", async () => {
  const folder = await noteFolder("editing-tab");
  const data = await tempData("editing-tab-data");
  const app = await start(folder, data);
  try {
    await openSource(app);
    await typeChars(app, ["\n", "-", " ", "i", "t", "e", "m"]);
    await app.keyboard.press("tab");
    await app.wait(150);
    expect(editor(app).split("\n").slice(-1)).toEqual(["  - item"]);
    await app.keyboard.press("shift+tab");
    await app.wait(150);
    expect(editor(app).split("\n").slice(-1)).toEqual(["- item"]);
  } finally {
    app.dispose();
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("Tab in prose is the editor's own, not a list indent", async () => {
  const folder = await noteFolder("editing-tab-prose");
  const data = await tempData("editing-tab-prose-data");
  const app = await start(folder, data);
  try {
    await openSource(app);
    await typeChars(app, ["\n", "w", "o", "r", "d"]);
    await app.keyboard.press("tab");
    await app.waitUntil(() => !editor(app).endsWith("word"));
    // At the caret: the line is not indented.
    expect(editor(app).split("\n").slice(-1)[0].startsWith("word")).toBe(true);
  } finally {
    app.dispose();
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("mod+b, mod+i, mod+e and mod+shift+x wrap the selection", async () => {
  const folder = await noteFolder("editing-wrap");
  const data = await tempData("editing-wrap-data");
  const app = await start(folder, data);
  try {
    await openSource(app);
    await typeChars(app, ["\n", "w", "o", "r", "d"]);
    await app.keyboard.press("shift+alt+left");
    await app.keyboard.press("mod+b");
    await app.wait(200);
    expect(editor(app).split("\n").slice(-1)).toEqual(["**word**"]);
    // Select the whole wrapped text again for the next mark.
    await app.keyboard.press("mod+l");
    await app.keyboard.press("mod+i");
    await app.wait(150);
    expect(editor(app)).toContain("*");
    await app.keyboard.press("mod+l");
    await app.keyboard.press("mod+e");
    await app.wait(150);
    expect(editor(app)).toContain("`");
    await app.keyboard.press("mod+l");
    await app.keyboard.press("mod+shift+x");
    await app.wait(150);
    expect(editor(app)).toContain("~~");
  } finally {
    app.dispose();
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("Command+K wraps the selection in a link", async () => {
  const folder = await noteFolder("editing-link");
  const data = await tempData("editing-link-data");
  const app = await start(folder, data);
  try {
    await openSource(app);
    await typeChars(app, ["\n", "t", "h", "e", " ", "g", "u", "i", "d", "e"]);
    await app.keyboard.press("shift+alt+left");
    await app.keyboard.press("shift+alt+left");
    await app.keyboard.press("mod+k");
    await app.wait(900);
    expect(editor(app)).toContain("[the guide]()");
  } finally {
    app.dispose();
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("a pasted address over a selection becomes a link", async () => {
  const folder = await noteFolder("editing-paste");
  const data = await tempData("editing-paste-data");
  const app = await start(folder, data, {}, "https://example.com/guide");
  try {
    await openSource(app);
    await typeChars(app, ["\n", "t", "h", "e", " ", "g", "u", "i", "d", "e"]);
    await app.keyboard.press("shift+alt+left");
    await app.keyboard.press("shift+alt+left");
    await app.keyboard.press("mod+v");
    await app.waitUntil(() => editor(app).endsWith("[the guide](https://example.com/guide)"));
  } finally {
    app.dispose();
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("mod+enter toggles the task at the caret", async () => {
  const folder = await noteFolder("editing-task");
  const data = await tempData("editing-task-data");
  const app = await start(folder, data);
  try {
    await openSource(app);
    await typeChars(app, ["\n", "-", " ", "[", " ", "]", " ", "t", "a", "s", "k"]);
    await app.keyboard.press("mod+enter");
    await app.wait(250);
    expect(editor(app).split("\n").slice(-1)).toEqual(["- [x] task"]);
    await app.keyboard.press("mod+enter");
    await app.wait(250);
    expect(editor(app).split("\n").slice(-1)).toEqual(["- [ ] task"]);
  } finally {
    app.dispose();
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("a press on a task's box in the preview edits the source, unsaved", async () => {
  const folder = await noteFolder("editing-checkbox", "# Note\n\n- [ ] task\n");
  const data = await tempData("editing-checkbox-data");
  const app = await start(folder, data);
  try {
    await app.press("id:file-tree >> text:note.md");
    await app.waitFor("text:task");
    expect(app.shows("role:checkbox")).toBe(true);
    await app.press("role:checkbox");
    await app.waitUntil(() => app.shows("role:checkbox") && app.accessibility("role:checkbox")?.checked === "true");
    // The file on disk did not change; the source has the box checked.
    expect(await fs.readFile(path.join(folder, "note.md"), "utf8")).toBe("# Note\n\n- [ ] task\n");
    await app.keyboard.press("mod+shift+v");
    await app.waitFor("id:code-editor");
    expect(editor(app)).toBe("# Note\n\n- [x] task\n");

    // The advertised Save key works on that edit, though editing was off when
    // the preview's box was pressed.
    await app.keyboard.press("mod+shift+v");
    await app.waitFor("id:markdown-view");
    await app.keyboard.press("mod+s");
    await app.waitUntil(() => app.shows("id:save") === false);
    expect(await fs.readFile(path.join(folder, "note.md"), "utf8")).toBe("# Note\n\n- [x] task\n");
  } finally {
    app.dispose();
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("Tab in a table aligns it and moves to the next cell", async () => {
  const folder = await noteFolder("editing-table");
  const data = await tempData("editing-table-data");
  const app = await start(folder, data);
  try {
    await openSource(app);
    await typeChars(app, ["\n", "|", " ", "a", " ", "|", " ", "b", " ", "|"]);
    await app.keyboard.press("enter");
    await typeChars(app, ["|", " ", "-", " ", "|", " ", "-", " ", "|"]);
    await app.keyboard.press("enter");
    await typeChars(app, ["|", " ", "1", " ", "|", " ", "2", " ", "|"]);
    // Back to the header row, first cell.
    await app.keyboard.press("up");
    await app.keyboard.press("up");
    await app.keyboard.press("mod+left");
    await app.keyboard.press("tab");
    await app.wait(250);
    const lines = editor(app).split("\n");
    expect(lines.slice(-3)).toEqual(["| a   | b   |", "| --- | --- |", "| 1   | 2   |"]);
  } finally {
    app.dispose();
    await removeCopy(folder);
    await removeCopy(data);
  }
});
