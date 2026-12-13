// The application menu's Edit and Selection items belong to the window with
// the keyboard focus, as its keys do: choosing one edits that window's file.

import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { afterInput, open, removeCopy, test, WORK } from "../testing/testing";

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

function link(file: string): string {
  return `comonad://open?target=${encodeURIComponent(file)}`;
}

// Waits until window `nth`'s file is editable. The editor takes the keyboard
// a tick later, which nothing reports.
async function editing(app: App, nth: number): Promise<void> {
  await app.waitUntil(() => app.accessibility(`id:toggle-edit >> nth=${nth}`)?.pressed === "true");
  await afterInput(app);
}

test("an editor command acts on the focused window's file only", async () => {
  const root = path.join(WORK, `menu-scope-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  const first = path.join(root, "first");
  const second = path.join(root, "second");
  const data = path.join(root, "data");
  const firstFile = path.join(first, "First.rs");
  const secondFile = path.join(second, "Second.rs");
  await fs.mkdir(first, { recursive: true });
  await fs.mkdir(second, { recursive: true });
  await fs.mkdir(data, { recursive: true });
  await fs.writeFile(firstFile, "let first = 1;\n");
  await fs.writeFile(secondFile, "let second = 2;\n");

  const app: App = await open("../App.tsx", {
    platform: "macos",
    width: 1000,
    height: 700,
    modules: native(first, data),
  });
  try {
    await app.waitFor("id:file-tree");

    // The second folder opens its own window, focused, with its file editable.
    await app.openWithUrl(link(secondFile));
    await app.waitFor("id:code-editor");
    await app.press("id:toggle-edit >> nth=0");
    await editing(app, 0);

    // The main window opens its file and takes the focus.
    await app.reopen();
    await app.waitUntil(() => app.window("main").state()?.focused === true);
    await app.openWithUrl(link(firstFile));
    // The second window's editor is there already: wait for the main window's,
    // which comes first, or the press below could reach the second's button.
    await app.waitUntil(() => app.count("id:code-editor") === 2);
    await app.press("id:toggle-edit >> nth=0");
    await editing(app, 0);

    // The main window's command comments its line, not the other window's.
    await app.keyboard.press("mod+/");
    await app.waitUntil(() => app.texts().includes("// let first = 1;"));
    expect(app.texts()).toContain("let second = 2;");

    // The second window's command comments its own line, leaving main's as it was.
    await app.openWithUrl(link(secondFile));
    await app.waitUntil(() => app.window("folder-1").state()?.focused === true);
    await editing(app, 1);
    await app.keyboard.press("mod+/");
    await app.waitUntil(() => app.texts().includes("// let second = 2;"));
    expect(app.texts()).toContain("// let first = 1;");
  } finally {
    await removeCopy(root);
  }
});

// The headless engine cannot choose an item of the application menu, and a
// stand-in does not get its `onSelect`: what is checked is what each set of
// the menu enables.
test("the Edit menu enables what the focused window's file allows", async () => {
  const root = path.join(WORK, `menu-enabled-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  const first = path.join(root, "first");
  const second = path.join(root, "second");
  const data = path.join(root, "data");
  for (const folder of [first, second, data]) await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(path.join(first, "First.rs"), "let first = 1;\n");
  await fs.writeFile(path.join(second, "Second.rs"), "let second = 2;\n");

  type Item = { label?: string; disabled?: boolean };
  let edit: Item[] = [];
  const disabled = (label: string) => edit.find((item) => item.label === label)?.disabled;
  const app: App = await open("../App.tsx", {
    platform: "macos",
    width: 1000,
    height: 700,
    modules: {
      ...native(first, data),
      "nsh/desktop": {
        "Menu.setApplicationMenu": (menus: { label: string; submenu: Item[] }[]) => {
          edit = menus.find((menu) => menu.label === "Edit")?.submenu ?? [];
        },
      },
    },
  });
  try {
    await app.waitFor("id:file-tree");

    // The second window's file is editable.
    await app.openWithUrl(link(path.join(second, "Second.rs")));
    await app.waitFor("id:code-editor");
    await app.press("id:toggle-edit >> nth=0");
    await app.waitUntil(() => disabled("Toggle Line Comment") === false);

    // The main window's file is read-only: it can be selected in, not changed.
    await app.reopen();
    await app.waitUntil(() => app.window("main").state()?.focused === true);
    await app.openWithUrl(link(path.join(first, "First.rs")));
    await app.waitUntil(() => disabled("Toggle Line Comment") === true && disabled("Select All") === false);

    await app.openWithUrl(link(path.join(second, "Second.rs")));
    await app.waitUntil(() => app.window("folder-1").state()?.focused === true);
    await app.waitUntil(() => disabled("Toggle Line Comment") === false);
    expect(disabled("Select All")).toBe(false);
  } finally {
    await removeCopy(root);
  }
});
