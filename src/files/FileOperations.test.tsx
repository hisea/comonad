import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { copyFixture, removeCopy, WORK, open, test, waitFor } from "../testing/testing";

type App = Awaited<ReturnType<typeof open>>;

const NOTES = "Notes kept beside the code.\n";

/** Removes a file or folder without the system trash, as the test's delete stand-in does. */
async function removeOnDisk(target: string): Promise<void> {
  try {
    const stats = await fs.lstat(target);
    if (stats.isDirectory()) {
      for (const entry of await fs.readdir(target, { withFileTypes: true })) {
        await removeOnDisk(path.join(target, entry.name));
      }
      await fs.rmdir(target);
    } else {
      await fs.unlink(target);
    }
  } catch {
    // Already gone: the operation is the same.
  }
}

async function dataDir(name: string): Promise<string> {
  const dir = path.join(WORK, `${name}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

/**
 * The app on `folder`, with a data directory of its own. Deleting is stood in
 * for with a direct removal, so tests never put their copies in the machine's
 * trash; restoring says this platform's trash cannot, as macOS does.
 */
function native(folder: string, data: string) {
  return {
    "comonad-native": {
      "Folders.pick": () => null,
      "Launch.args": () => [folder],
      "Launch.cwd": () => "/",
      "Launch.storeDirForTests": () => `${data}/annotations`,
      "FileOps.delete": async (_root: string, target: string) => {
        await removeOnDisk(target);
        return { restorable: false, trashId: "" };
      },
      "FileOps.restore": () => {
        throw new Error("this platform's trash cannot put files back");
      },
      "FileOps.reveal": () => {},
    },
  };
}

async function start(folder: string, data: string, platform: "macos" | "windows" = "macos"): Promise<App> {
  const app = await open("../App.tsx", {
    platform,
    width: 1100,
    height: 800,
    modules: native(folder, data),
  });
  await app.waitFor("id:file-tree");
  // The tree shows its root's entries once it has read the folder.
  await app.waitUntil(() => !app.shows("id:tree-loading"));
  return app;
}

async function openFile(app: App, name: string): Promise<void> {
  await app.waitFor(`text:${name}`);
  await app.press(`text:${name}`);
  await app.waitFor("id:code-editor");
}

/** Opens a file and adds unsaved text at its end. */
async function editFile(app: App, text: string): Promise<void> {
  if (app.shows("id:toggle-edit")) await app.press("id:toggle-edit");
  await app.waitFor("label:Stop editing");
  await app.keyboard.press("mod+down");
  await app.type("id:code-editor", text);
}

test("the tree's menu creates a nested file and opens it in edit mode", async () => {
  const folder = await copyFixture("tree-new");
  const data = await dataDir("tree-new-data");
  const app = await start(folder, data);
  try {
    await app.rightClick("text:README.md");
    expect(app.menu()?.map((entry) => entry.label)).toEqual([
      "New File",
      "New Folder",
      "Rename",
      "Duplicate",
      "Delete",
      "Copy Path",
      "Copy Relative Path",
      "Reveal in Finder",
    ]);
    await app.chooseMenuItem("New File");
    await app.waitFor("id:tree-name-input");
    await app.type("id:tree-name-input", "a/b/c.ts");
    await app.submit("id:tree-name-input");
    await app.waitFor("id:code-editor");
    expect(await fs.readFile(`${folder}/a/b/c.ts`, "utf8")).toBe("");
    // A new file opens in edit mode.
    await app.waitFor("label:Stop editing");
    await app.type("id:code-editor", "export const made = true;\n");
    await app.keyboard.press("mod+s");
    await waitFor(async () => (await fs.readFile(`${folder}/a/b/c.ts`, "utf8")).includes("made"));

    // New Folder in a folder goes in that folder.
    await app.rightClick("text:docs");
    await app.chooseMenuItem("New Folder");
    await app.waitFor("id:tree-name-input");
    await app.type("id:tree-name-input", "made");
    await app.submit("id:tree-name-input");
    await waitFor(async () => (await fs.stat(`${folder}/docs/made`)).isDirectory(), { app });
  } finally {
    app.dispose();
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("a bad or taken name is refused inline with the reason", async () => {
  const folder = await copyFixture("tree-name-error");
  const data = await dataDir("tree-name-error-data");
  const app = await start(folder, data);
  try {
    await app.rightClick("text:README.md");
    await app.chooseMenuItem("New File");
    await app.waitFor("id:tree-name-input");
    await app.type("id:tree-name-input", "README.md");
    await app.submit("id:tree-name-input");
    await app.waitFor("text:A file or folder with this name already exists.");
    expect(await fs.readdir(folder)).not.toContain("README.md copy");

    await app.clear("id:tree-name-input");
    await app.type("id:tree-name-input", "a//b.ts");
    await app.submit("id:tree-name-input");
    await app.waitFor("text:A name cannot have an empty folder.");

    await app.keyboard.press("escape");
    await app.waitFor("id:tree-name-input", { state: "gone" });
  } finally {
    app.dispose();
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("a rename keeps the open file's unsaved edits and undo history under its new name", async () => {
  const folder = await copyFixture("tree-rename");
  const data = await dataDir("tree-rename-data");
  await fs.writeFile(`${folder}/notes.txt`, NOTES);
  const app = await start(folder, data);
  try {
    await openFile(app, "notes.txt");
    await editFile(app, "Mine.");
    await app.waitFor("id:status:unsaved");

    await app.press("role:treeitem[notes.txt]");
    await app.keyboard.press("enter");
    await app.waitFor("id:tree-name-input");
    await app.clear("id:tree-name-input");
    await app.type("id:tree-name-input", "renamed.txt");
    await app.submit("id:tree-name-input");
    await waitFor(async () => {
      try {
        await fs.lstat(`${folder}/renamed.txt`);
        return true;
      } catch {
        return false;
      }
    }, { app });
    expect(await fs.exists(`${folder}/notes.txt`)).toBe(false);
    // The same session, with its edits and the file still open.
    await app.waitUntil(() => (app.value("id:code-editor") ?? "").includes("Mine."));
    await app.waitFor("id:status:unsaved");
    await app.keyboard.press("mod+s");
    await waitFor(async () => (await fs.readFile(`${folder}/renamed.txt`, "utf8")) === NOTES + "Mine.", { app });
    expect(await fs.exists(`${folder}/notes.txt`)).toBe(false);

    // Back and forward remember the file under its new path.
    await app.press("text:Zeta.toml");
    await app.waitUntil(() => (app.value("id:code-editor") ?? "").includes("zeta"));
    await app.keyboard.press("ctrl+minus");
    await app.waitUntil(() => (app.value("id:code-editor") ?? "").includes("Mine."));
    await app.keyboard.press("ctrl+shift+minus");
    await app.waitUntil(() => (app.value("id:code-editor") ?? "").includes("zeta"));
  } finally {
    app.dispose();
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("delete names the file, asks first, and undo says the trash cannot put it back here", async () => {
  const folder = await copyFixture("tree-delete");
  const data = await dataDir("tree-delete-data");
  await fs.writeFile(`${folder}/notes.txt`, NOTES);
  const app = await start(folder, data);
  try {
    let answer = "Cancel";
    app.onDialog(() => answer);
    await openFile(app, "notes.txt");
    await app.rightClick("role:treeitem[notes.txt]");
    await app.chooseMenuItem("Delete");
    await app.waitUntil(() => app.dialogs().length === 1);
    expect(app.dialogs()[0]).toMatchObject({
      title: "Delete notes.txt?",
      buttons: ["Cancel", "Delete"],
    });
    // Cancel keeps the file.
    await app.waitFor("text:Notes kept beside the code.");
    expect(await fs.readFile(`${folder}/notes.txt`, "utf8")).toBe(NOTES);

    answer = "Delete";
    await app.rightClick("role:treeitem[notes.txt]");
    await app.chooseMenuItem("Delete");
    await app.waitUntil(() => app.dialogs().length === 2);
    await waitFor(async () => {
      try {
        await fs.lstat(`${folder}/notes.txt`);
        return false;
      } catch {
        return true;
      }
    }, { app });
    // The open file is closed, not left in conflict.
    await app.waitFor("text:No file open");

    await app.press("text:README.md");
    await app.keyboard.press("mod+z");
    await app.waitFor("id:tree-notice");
    expect(app.texts().some((text) => text.includes("Cannot restore notes.txt"))).toBe(true);
  } finally {
    app.dispose();
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("settings can stop the delete question, and an unsaved file still asks", async () => {
  const folder = await copyFixture("tree-delete-quiet");
  const data = await dataDir("tree-delete-quiet-data");
  await fs.writeFile(`${folder}/notes.txt`, NOTES);
  const app = await start(folder, data);
  try {
    // Turn the confirmation off in Settings, as the user would.
    await app.keyboard.press("mod+,");
    await app.waitFor("id:settings-view");
    await app.press("id:settings-confirm-delete");
    await app.keyboard.press("escape");
    await app.waitFor("id:settings-view", { state: "gone" });
    await openFile(app, "notes.txt");
    await app.rightClick("role:treeitem[notes.txt]");
    await app.chooseMenuItem("Delete");
    await waitFor(async () => {
      try {
        await fs.lstat(`${folder}/notes.txt`);
        return false;
      } catch {
        return true;
      }
    }, { app });
    expect(app.dialogs()).toEqual([]);

    // An unsaved file asks even when deleting asks nothing.
    const other = `${folder}/other.txt`;
    await fs.writeFile(other, "other\n");
    await app.waitUntil(() => app.shows("text:other.txt"));
    await app.press("text:other.txt");
    await app.waitFor("id:code-editor");
    await app.press("id:toggle-edit");
    await app.waitFor("label:Stop editing");
    await app.keyboard.press("mod+down");
    await app.type("id:code-editor", "unsaved");
    await app.rightClick("role:treeitem[other.txt]");
    await app.chooseMenuItem("Delete");
    await app.waitUntil(() => app.dialogs().length === 1);
    expect(app.dialogs()[0].title).toBe("Delete other.txt?");
    expect(app.dialogs()[0].message).toContain("unsaved changes");
    app.onDialog(() => "Cancel");
  } finally {
    app.dispose();
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("duplicate, copy path and copy relative path are in the menu", async () => {
  const folder = await copyFixture("tree-menu");
  const data = await dataDir("tree-menu-data");
  const app = await start(folder, data);
  try {
    await app.rightClick("text:README.md");
    await app.chooseMenuItem("Duplicate");
    await waitFor(async () => {
      try {
        return (await fs.readFile(`${folder}/README copy.md`, "utf8")).includes("A fixture folder");
      } catch {
        return false;
      }
    }, { app });

    await app.rightClick("text:Zeta.toml");
    await app.chooseMenuItem("Copy Path");
    expect(app.clipboard()).toBe(`${folder}/Zeta.toml`);
    await app.rightClick("text:Zeta.toml");
    await app.chooseMenuItem("Copy Relative Path");
    expect(app.clipboard()).toBe("Zeta.toml");
    await app.rightClick("text:Zeta.toml");
    expect(app.menu()?.map((entry) => entry.label)).toContain("Reveal in Finder");
    await app.closeMenu();

    // The menu key opens the selected row's menu too.
    await app.press("role:treeitem[Zeta.toml]");
    await app.keyboard.press("shift+f10");
    await app.waitUntil(() => app.menu()?.some((entry) => entry.label === "Delete") === true);
    await app.closeMenu();
  } finally {
    app.dispose();
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("dragging a file onto a folder moves it, and resting on the folder opens it", async () => {
  const folder = await copyFixture("tree-move");
  const data = await dataDir("tree-move-data");
  const app = await start(folder, data);
  try {
    expect(app.shows("text:main.rs")).toBe(false);
    const source = app.layout("text:README.md")!;
    const target = app.layout("text:src")!;
    await app.dragAndHold(
      "text:README.md",
      {
        x: target.x + target.width / 2 - (source.x + source.width / 2),
        y: target.y + target.height / 2 - (source.y + source.height / 2),
      },
      { hold: 100 },
    );
    // The folder is the drop target, and opens under the pointer while the drag rests on it.
    await app.waitFor("id:drop-target");
    await app.waitFor("text:main.rs");
    await app.drop();
    await waitFor(async () => {
      try {
        return (await fs.readFile(`${folder}/src/README.md`, "utf8")).includes("A fixture folder");
      } catch {
        return false;
      }
    }, { app });
    expect(await fs.readdir(folder)).not.toContain("README.md");
  } finally {
    app.dispose();
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("the palette renames the open file, and new files and duplicates are commands", async () => {
  const folder = await copyFixture("tree-palette");
  const data = await dataDir("tree-palette-data");
  await fs.writeFile(`${folder}/notes.txt`, NOTES);
  const app = await start(folder, data);
  try {
    await openFile(app, "notes.txt");
    await app.keyboard.press("mod+shift+p");
    await app.waitFor("id:command-palette");
    for (const id of ["file.new", "file.rename", "file.duplicate", "file.delete"]) {
      expect(app.shows(`id:command:${id}`)).toBe(true);
    }
    await app.type("id:quick-input", "rename file");
    await app.waitFor("id:command:file.rename");
    await app.keyboard.press("enter");
    await app.waitFor("id:tree-name-input");
    await app.clear("id:tree-name-input");
    await app.type("id:tree-name-input", "palette.txt");
    await app.submit("id:tree-name-input");
    await waitFor(async () => {
      try {
        return (await fs.readFile(`${folder}/palette.txt`, "utf8")) === NOTES;
      } catch {
        return false;
      }
    }, { app });
  } finally {
    app.dispose();
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("on Windows and Linux Delete is the delete key and F2 renames", async () => {
  const folder = await copyFixture("tree-windows-keys");
  const data = await dataDir("tree-windows-keys-data");
  await fs.writeFile(`${folder}/notes.txt`, NOTES);
  const app = await start(folder, data, "windows");
  try {
    await openFile(app, "notes.txt");
    await app.press("role:treeitem[notes.txt]");
    await app.keyboard.press("f2");
    await app.waitFor("id:tree-name-input");
    await app.keyboard.press("escape");
    await app.waitFor("id:tree-name-input", { state: "gone" });

    app.onDialog(() => "Delete");
    await app.keyboard.press("delete");
    await waitFor(async () => {
      try {
        await fs.lstat(`${folder}/notes.txt`);
        return false;
      } catch {
        return true;
      }
    }, { app });
  } finally {
    app.dispose();
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("mod+z in the tree undoes a new file, a duplicate and a rename", async () => {
  const folder = await copyFixture("tree-undo");
  const data = await dataDir("tree-undo-data");
  await fs.writeFile(`${folder}/notes.txt`, NOTES);
  const app = await start(folder, data);
  // Presses the row, so the tree has the keys, then mod+z. Call it once the
  // operation is over: its file is on disk before the app has recorded how to
  // undo it, and the tree takes no keys while its name input is open.
  const undoAt = async (row: string) => {
    await app.press(`id:tree-row:${row}`);
    await app.waitUntil(() => app.accessibility(`role:treeitem[${row}]`)?.selected === true);
    await app.keyboard.press("mod+z");
  };
  try {
    // A new file.
    await app.rightClick("text:README.md");
    await app.chooseMenuItem("New File");
    await app.waitFor("id:tree-name-input");
    await app.type("id:tree-name-input", "temp.txt");
    await app.submit("id:tree-name-input");
    await waitFor(async () => fs.exists(`${folder}/temp.txt`), { app });
    await app.waitFor("id:tree-name-input", { state: "gone" });
    await undoAt("temp.txt");
    await waitFor(async () => !(await fs.exists(`${folder}/temp.txt`)), { app });

    // A duplicate.
    await app.rightClick("text:README.md");
    await app.chooseMenuItem("Duplicate");
    await waitFor(async () => fs.exists(`${folder}/README copy.md`), { app });
    await app.waitFor("text:Duplicated as README copy.md");
    await undoAt("README copy.md");
    await waitFor(async () => !(await fs.exists(`${folder}/README copy.md`)), { app });

    // A rename, back to the old name.
    await app.rightClick("text:notes.txt");
    await app.chooseMenuItem("Rename");
    await app.waitFor("id:tree-name-input");
    await app.clear("id:tree-name-input");
    await app.type("id:tree-name-input", "renamed.txt");
    await app.submit("id:tree-name-input");
    await waitFor(async () => fs.exists(`${folder}/renamed.txt`), { app });
    await app.waitFor("id:tree-name-input", { state: "gone" });
    await undoAt("renamed.txt");
    await waitFor(async () => (await fs.exists(`${folder}/notes.txt`)) && !(await fs.exists(`${folder}/renamed.txt`)), { app });
  } finally {
    app.dispose();
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("the explorer keys do nothing when another view has the focus", async () => {
  const folder = await copyFixture("tree-unfocused");
  const data = await dataDir("tree-unfocused-data");
  await fs.writeFile(`${folder}/notes.txt`, NOTES);
  const app = await start(folder, data);
  try {
    await openFile(app, "notes.txt");
    await app.press("id:tree-row:notes.txt");

    // Settings is not a place for the explorer's keys.
    await app.keyboard.press("mod+,");
    await app.waitFor("id:settings-view");
    await app.keyboard.press("mod+backspace");
    await app.wait(200);
    expect(app.dialogs()).toEqual([]);
    await app.keyboard.press("enter");
    await app.wait(200);
    expect(app.shows("id:tree-name-input")).toBe(false);
    await app.keyboard.press("shift+f10");
    await app.wait(200);
    expect(app.menu()).toBe(null);

    // Back in the tree, the keys work again.
    await app.keyboard.press("escape");
    await app.waitFor("id:settings-view", { state: "gone" });
    // Another row, then back: selecting a row gives the tree the keys again.
    await app.press("id:tree-row:Zeta.toml");
    await app.press("id:tree-row:notes.txt");
    await app.waitUntil(() => app.accessibility("role:treeitem[notes.txt]")?.selected === true);
    await app.keyboard.press("enter");
    await app.waitFor("id:tree-name-input");
  } finally {
    app.dispose();
    await removeCopy(folder);
    await removeCopy(data);
  }
});


test("one window's tree focus does not make another window's stale selection act", async () => {
  const first = await copyFixture("tree-windows-first");
  const second = await copyFixture("tree-windows-second");
  const data = await dataDir("tree-windows-data");
  await fs.writeFile(`${first}/first-note.txt`, "First window.\n");
  await fs.writeFile(`${second}/second-note.txt`, "Second window.\n");
  const app = await start(first, data);
  try {
    const link = (file: string) => `comonad://open?target=${encodeURIComponent(file)}`;
    await app.openWithUrl(link(`${second}/README.md`));
    await app.waitUntil(() => app.windowIds().length === 2);
    await app.waitUntil(() => app.window("folder-1").state()?.focused === true);
    await app.press("id:tree-row:second-note.txt");
    await app.waitFor("id:code-editor");

    // The second window's editor has the focus, so its tree is inactive.
    await app.keyboard.press("mod+shift+e");
    await app.waitFor("label:Stop editing");
    await app.type("id:code-editor", "x");
    await app.keyboard.press("mod+shift+e");
    await app.waitFor("label:Edit");

    // The first window's tree takes the focus.
    await app.reopen();
    await app.waitUntil(() => app.window("main").state()?.focused === true);
    await app.press("id:tree-row:first-note.txt");
    await app.waitFor("id:code-editor");

    // Back in the second window, on a non-editor view: its stale tree selection stays quiet.
    await app.openWithUrl(link(`${second}/README.md`));
    await app.waitUntil(() => app.window("folder-1").state()?.focused === true);
    await app.waitFor("text:A fixture folder for the tests.");
    await app.keyboard.press("enter");
    await app.wait(200);
    expect(app.shows("id:tree-name-input")).toBe(false);
    await app.keyboard.press("shift+f10");
    await app.wait(200);
    expect(app.menu()).toBe(null);
  } finally {
    app.dispose();
    await removeCopy(first);
    await removeCopy(second);
    await removeCopy(data);
  }
});

// The file takes longer to open than the pause the tree once told a double
// press from Return by.
test("a double press on a file that is slow to open does not start renaming it", async () => {
  const folder = await copyFixture("tree-double");
  const data = await dataDir("tree-double-data");
  const lines = Array.from({ length: 30_000 }, (_, i) => `## Heading ${i}\n\nSome *styled* text with [a link](${i}.md).\n`);
  await fs.writeFile(`${folder}/slow.md`, lines.join("\n"));
  const app = await start(folder, data);
  try {
    await app.press("text:slow.md");
    await app.press("id:tree-row:slow.md");
    await app.wait(100);
    expect(app.shows("id:tree-name-input")).toBe(false);
  } finally {
    app.dispose();
    await removeCopy(folder);
    await removeCopy(data);
  }
});
