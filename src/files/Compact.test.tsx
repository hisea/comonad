// Folders that hold one folder share a row in the tree, below the top level.

import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { WORK, open, removeCopy, test } from "../testing/testing";

test("a chain of single folders is one row, and parts again when a file joins it", async () => {
  const dir = path.join(WORK, `tree-compact-${Date.now()}`);
  await fs.mkdir(path.join(dir, "ext/native/src"), { recursive: true });
  await fs.writeFile(path.join(dir, "ext/native/src/lib.rs"), "// lib\n");
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1200,
    height: 800,
    modules: {
      "comonad-native": {
        "Folders.pick": () => null,
        "Launch.args": () => [dir],
        "Launch.cwd": () => "/",
      },
    },
    host: {},
  });
  try {
    await app.waitFor("id:file-tree");
    // A top-level folder keeps its own row.
    await app.press("id:file-tree >> text:ext");
    await app.waitFor("id:tree-row:native/src");
    await app.press("id:file-tree >> text:native/src");
    await app.waitFor("id:tree-row:lib.rs");
    await app.press("id:file-tree >> text:lib.rs");
    await app.waitUntil(() => app.value("id:code-editor") === "// lib\n");
    // The folder above holds more than a folder now: a row each.
    await fs.writeFile(path.join(dir, "ext/native/Cargo.toml"), "[package]\n");
    await app.waitFor("id:tree-row:native", { timeout: 10_000 });
    expect(app.shows("id:tree-row:native/src")).toBe(false);
  } finally {
    app.dispose();
    await removeCopy(dir);
  }
});
