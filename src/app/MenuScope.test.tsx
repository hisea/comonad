// The application menu's Edit and Selection items belong to the window with
// the keyboard focus, as its keys do: choosing one edits that window's file.

import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { removeCopy, WORK, open, test } from "../testing/testing";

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
    await app.wait(100);

    // The main window opens its file and takes the focus.
    await app.reopen();
    await app.waitUntil(() => app.window("main").state()?.focused === true);
    await app.openWithUrl(link(firstFile));
    await app.waitFor("id:code-editor");
    await app.press("id:toggle-edit >> nth=0");
    await app.wait(100);

    // The main window's command comments its line, not the other window's.
    await app.keyboard.press("mod+/");
    await app.waitUntil(() => app.texts().includes("// let first = 1;"));
    expect(app.texts()).toContain("let second = 2;");

    // The second window's command comments its own line, leaving main's as it was.
    await app.openWithUrl(link(secondFile));
    await app.waitUntil(() => app.window("folder-1").state()?.focused === true);
    await app.keyboard.press("mod+/");
    await app.waitUntil(() => app.texts().includes("// let second = 2;"));
    expect(app.texts()).toContain("// let first = 1;");
  } finally {
    await removeCopy(root);
  }
});
