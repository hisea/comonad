import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { copyFixture, OBSIDIAN_FIXTURE, removeCopy, WORK, open, test, waitFor } from "../testing/testing";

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

async function start(folder: string, data: string): Promise<App> {
  await fs.writeFile(`${data}/settings.json`, JSON.stringify({ autoClose: false }, null, 2) + "\n");
  const app = await open("../App.tsx", { platform: "macos", width: 1200, height: 900, colorScheme: "light", modules: native(folder, data) });
  await app.waitFor("id:file-tree");
  return app;
}

async function typeChars(app: App, chars: readonly string[]): Promise<void> {
  for (const ch of chars) {
    await app.type("id:code-editor", ch);
    await app.wait(80);
  }
}

/** Opens `file`'s backlinks in the sidebar. */
async function backlinks(app: App, file: string): Promise<void> {
  await app.press(`id:file-tree >> text:${file}`);
  await app.waitFor("id:file-path");
  await app.keyboard.press("mod+shift+l");
  await app.waitFor("id:backlinks-panel");
}

test("renaming a note offers to update the vault's links, showing the count first", async () => {
  const folder = await copyFixture("vault-rename", OBSIDIAN_FIXTURE);
  const data = await tempData("vault-rename-data");
  const app = await start(folder, data);
  let asked: string | null = null;
  app.onDialog((dialog) => {
    asked = dialog.title ?? "";
    return "Update links";
  });
  try {
    await app.press("id:file-tree >> text:Note.md");
    await app.waitFor("id:markdown-view");
    await app.keyboard.press("enter");
    await app.waitFor("id:tree-name-input");
    await app.clear("id:tree-name-input");
    await app.type("id:tree-name-input", "Renamed.md");
    await app.submit("id:tree-name-input");
    await app.waitUntil(() => asked !== null);
    // The dialog says how many links it would update, before any is touched.
    expect(asked).toMatch(/^Update \d+ links? to Note\?$/);
    await app.waitUntil(() => app.shows("id:tree-name-input") === false);
    // The links are written once the file has moved.
    const linked = (file: string, text: string) =>
      waitFor(async () => (await fs.readFile(path.join(folder, file), "utf8")).includes(text), { app });
    await linked("Note With Spaces.md", "[[Renamed]]");
    await linked("Home.md", "![[Renamed]]");

    const home = await fs.readFile(path.join(folder, "Home.md"), "utf8");
    expect(home).toContain("[[Renamed]]");
    expect(home).toContain("[[Renamed|an alias]]");
    expect(home).toContain("![[Renamed]]");
    // The folder's own Note is a different note: its links stay.
    expect(await fs.readFile(path.join(folder, "folder", "Nested.md"), "utf8")).toContain("[[Note]]");
    expect(await fs.readFile(path.join(folder, "folder", "Note.md"), "utf8")).toBeTruthy();
    // A note in the same folder linked by name, and it follows.
    expect(await fs.readFile(path.join(folder, "Note With Spaces.md"), "utf8")).toContain("[[Renamed]]");
    expect(await fs.exists(path.join(folder, "Renamed.md"))).toBe(true);
  } finally {
    app.dispose();
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("an Obsidian note is editable, and its vault sees the edit on save, not while it is unsaved", async () => {
  const folder = await copyFixture("vault-edit", OBSIDIAN_FIXTURE);
  const data = await tempData("vault-edit-data");
  const app = await start(folder, data);
  try {
    // Edit a note: add a link to Fold.md, unsaved.
    await app.press("id:file-tree >> text:Note With Spaces.md");
    await app.waitFor("id:markdown-view");
    await app.keyboard.press("mod+shift+e");
    await app.waitFor("id:code-editor");
    await app.keyboard.press("mod+down");
    await typeChars(app, ["\n", "\n", "[", "[", "F", "o", "l", "d", "]", "]"]);
    expect(app.shows("id:save")).toBe(true);
    // The disk still has the old note: the vault index reads it, not the buffer.
    expect(await fs.readFile(path.join(folder, "Note With Spaces.md"), "utf8")).not.toContain("[[Fold]]");

    // Fold's backlinks do not show the unsaved link.
    await backlinks(app, "Fold.md");
    await app.waitFor("id:no-backlinks");
    expect(app.shows("id:backlink-group:Note With Spaces.md")).toBe(false);

    // Save: the vault follows, and the panel shows the note that links now.
    await app.press("id:file-tree >> text:Note With Spaces.md");
    await app.waitFor("id:code-editor");
    await app.keyboard.press("mod+s");
    await app.waitUntil(() => app.shows("id:save") === false);
    await app.wait(300);
    expect(await fs.readFile(path.join(folder, "Note With Spaces.md"), "utf8")).toContain("[[Fold]]");
    await backlinks(app, "Fold.md");
    await app.waitFor("id:backlink-group:Note With Spaces.md");
  } finally {
    app.dispose();
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("a standard link with spaces in its path is rewritten whole", async () => {
  const folder = await copyFixture("vault-spaces", OBSIDIAN_FIXTURE);
  const data = await tempData("vault-spaces-data");
  await fs.writeFile(path.join(folder, "Old Note.md"), "# Old\n");
  await fs.writeFile(
    path.join(folder, "Links.md"),
    '# Links\n\n[read](Old Note.md)\n',
  );
  const app = await start(folder, data);
  let asked: string | null = null;
  app.onDialog((dialog) => {
    asked = dialog.title ?? "";
    return "Update links";
  });
  try {
    await app.press("id:file-tree >> text:Old Note.md");
    await app.waitFor("id:markdown-view");
    await app.keyboard.press("enter");
    await app.waitFor("id:tree-name-input");
    await app.clear("id:tree-name-input");
    await app.type("id:tree-name-input", "New.md");
    await app.submit("id:tree-name-input");
    await app.waitUntil(() => asked !== null);
    await app.wait(600);
    const links = await fs.readFile(path.join(folder, "Links.md"), "utf8");
    expect(links).toContain("[read](New.md)");
    expect(links).not.toContain("New.md Note.md");
  } finally {
    app.dispose();
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("a rename that fails leaves the vault's links exactly as they were", async () => {
  const folder = await copyFixture("vault-fail", OBSIDIAN_FIXTURE);
  const data = await tempData("vault-fail-data");
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1200,
    height: 900,
    colorScheme: "light",
    modules: {
      "comonad-native": {
        ...native(folder, data)["comonad-native"],
        "FileOps.rename": () => {
          throw new Error("permission denied");
        },
      },
    },
  });
  await app.waitFor("id:file-tree");
  let asked: string | null = null;
  app.onDialog((dialog) => {
    asked = dialog.title ?? "";
    return "Update links";
  });
  try {
    const before = await fs.readFile(path.join(folder, "Note With Spaces.md"), "utf8");
    await app.press("id:file-tree >> text:Note.md");
    await app.waitFor("id:markdown-view");
    await app.keyboard.press("enter");
    await app.waitFor("id:tree-name-input");
    await app.clear("id:tree-name-input");
    await app.type("id:tree-name-input", "Renamed.md");
    expect(app.value("id:tree-name-input")).toBe("Renamed.md");
    await app.submit("id:tree-name-input");
    await app.waitUntil(() => asked !== null);
    await app.wait(500);
    expect(await fs.exists(path.join(folder, "Note.md"))).toBe(true);
    expect(await fs.readFile(path.join(folder, "Note With Spaces.md"), "utf8")).toBe(before);
    expect(await fs.readFile(path.join(folder, "Home.md"), "utf8")).toContain("[[Note]]");
  } finally {
    app.dispose();
    await removeCopy(folder);
    await removeCopy(data);
  }
});
