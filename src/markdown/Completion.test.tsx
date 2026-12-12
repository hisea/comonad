import { expect, open, test } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { copyFixture, OBSIDIAN_FIXTURE, removeCopy, WORK } from "../testing/testing";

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

/** A vault copy, with auto-close off so what a completion inserts is plain. */
async function start(folder: string, data: string): Promise<App> {
  await fs.writeFile(`${data}/settings.json`, JSON.stringify({ autoClose: false }, null, 2) + "\n");
  const app = await open("../App.tsx", { platform: "macos", width: 1100, height: 800, colorScheme: "light", modules: native(folder, data) });
  await app.waitFor("id:file-tree");
  return app;
}

async function openEditable(app: App, file: string): Promise<void> {
  await app.press(`text:${file}`);
  await app.waitFor("id:markdown-view");
  await app.keyboard.press("mod+shift+e");
  await app.waitFor("id:code-editor");
  await app.waitUntil(() => app.accessibility("id:toggle-edit")?.pressed === "true");
  await app.keyboard.press("mod+down");
  await app.wait(200);
}

function editor(app: App): string {
  return app.value("id:code-editor") ?? "";
}

/** Types the characters one at a time, as a person does: each asks for completions. */
async function typeChars(app: App, chars: readonly string[]): Promise<void> {
  for (const ch of chars) {
    await app.type("id:code-editor", ch);
    await app.wait(120);
  }
  await app.wait(400);
}

test("[[ suggests the vault's notes, aliases included, and accepting one inserts it", async () => {
  const folder = await copyFixture("completion-notes", OBSIDIAN_FIXTURE);
  const data = await tempData("completion-notes-data");
  const app = await start(folder, data);
  try {
    await openEditable(app, "Note.md");
    await typeChars(app, ["\n", "\n", "[", "[", "N", "o"]);
    expect(app.shows("text:Note")).toBe(true);
    await app.keyboard.press("enter");
    await app.waitUntil(() => editor(app).endsWith("[[Note]]"));

    // By an alias: "Alter" finds Aliased.md, which is called "Alternative".
    await typeChars(app, ["\n", "\n", "[", "[", "A", "l", "t", "e", "r"]);
    expect(app.shows("text:Aliased")).toBe(true);
    await app.keyboard.press("enter");
    await app.waitUntil(() => editor(app).endsWith("[[Aliased]]"));
  } finally {
    app.dispose();
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("# after [[Note suggests its headings, and ^ its block ids", async () => {
  const folder = await copyFixture("completion-headings", OBSIDIAN_FIXTURE);
  const data = await tempData("completion-headings-data");
  const app = await start(folder, data);
  try {
    await openEditable(app, "Note.md");
    await typeChars(app, ["\n", "\n", "[", "[", "N", "o", "t", "e", "#", "H", "e"]);
    expect(app.shows("text:Heading")).toBe(true);
    await app.keyboard.press("enter");
    await app.waitUntil(() => editor(app).endsWith("[[Note#Heading]]"));

    await typeChars(app, ["\n", "\n", "[", "[", "N", "o", "t", "e", "^", "b", "l"]);
    expect(app.shows("text:block-id")).toBe(true);
    await app.keyboard.press("enter");
    await app.waitUntil(() => editor(app).endsWith("[[Note^block-id]]"));
  } finally {
    app.dispose();
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("# in the text suggests the vault's tags, front matter's too", async () => {
  const folder = await copyFixture("completion-tags", OBSIDIAN_FIXTURE);
  const data = await tempData("completion-tags-data");
  const app = await start(folder, data);
  try {
    await openEditable(app, "Fold.md");
    await typeChars(app, ["\n", "\n", "#", "s", "a"]);
    // Note.md's properties give it note and sample; the properties table of
    // another note is not on screen here.
    expect(app.shows("text:#sample")).toBe(true);
    await app.keyboard.press("enter");
    await app.waitUntil(() => editor(app).endsWith("#sample"));
  } finally {
    app.dispose();
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("![[ suggests attachments, and a standard link completes paths", async () => {
  const folder = await copyFixture("completion-files", OBSIDIAN_FIXTURE);
  const data = await tempData("completion-files-data");
  await fs.writeFile(path.join(folder, "Copy of Note.md"), await fs.readFile(path.join(folder, "Note.md")));
  await fs.writeFile(path.join(folder, "picture.png"), "not really a png");
  const app = await start(folder, data);
  try {
    await openEditable(app, "Fold.md");
    await typeChars(app, ["\n", "\n", "!", "[", "[", "p", "i", "c"]);
    expect(app.shows("text:picture.png")).toBe(true);
    await app.keyboard.press("enter");
    await app.waitUntil(() => editor(app).endsWith("![[picture.png]]"));

    await typeChars(app, ["\n", "\n", "[", "l", "i", "n", "k", "]", "(", "N", "e", "s"]);
    expect(app.shows("text:Nested.md")).toBe(true);
    await app.keyboard.press("enter");
    await app.waitUntil(() => /\[link\]\((folder\/)?Nested\.md$/.test(editor(app)));
  } finally {
    app.dispose();
    await removeCopy(folder);
    await removeCopy(data);
  }
});
