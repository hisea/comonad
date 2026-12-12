import { expect } from "nsh/test";
import fs from "fs/promises";
import { copyFixture, removeCopy, open, test, bestOf, expectWithinBudget } from "../testing/testing";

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

async function openCopy(dir: string) {
  const app = await open("../App.tsx", { platform: "macos", width: 1000, height: 700, modules: native([dir]) });
  await app.waitFor("id:file-tree");
  await app.waitFor("text:README.md");
  return app;
}

const LINES = Array.from({ length: 400 }, (_, i) => `line ${i}`);

test("a write on disk shows within a second, keeps the scroll, and says so for a while", async () => {
  const dir = await copyFixture("sync-write");
  const file = `${dir}/long.txt`;
  await fs.writeFile(file, LINES.join("\n") + "\n");
  const app = await openCopy(dir);
  await app.press("text:long.txt");
  await app.waitFor("text:line 0");
  expect(app.shows("id:status:changed")).toBe(false);

  await app.scroll("id:code-editor", 2000);
  await app.waitFor("text:line 150");
  const before = app.layout("text:line 150")!.y;
  expect(before).toBeLessThan(1500); // scrolled: unscrolled, line 150 is about 3000 points down

  // Five writes, the fastest to show: the watcher's own delay is in each.
  let writes = 0;
  const edited = [...LINES];
  const followed = await bestOf(
    async () => {
      await fs.writeFile(file, edited.join("\n") + "\n");
      const line = `line 200, changed ${writes}`;
      await app.waitUntil(() => app.value("id:code-editor")?.includes(`${line}\n`) ?? false);
    },
    {
      reset: () => {
        edited[200] = `line 200, changed ${++writes}`;
      },
    },
  );
  expectWithinBudget("a write on disk shown", followed.ms, 1000);
  expect(app.layout("text:line 150")!.y).toBe(before);
  await app.waitFor("label:Changed on disk: reloaded");

  // The notice goes away by itself; the text stays as reloaded.
  await app.waitFor("id:status:changed", { state: "gone" });
  expect(app.value("id:code-editor")).toContain("line 200, changed");
  await removeCopy(dir);
});

test("a deleted file stays on screen, marked gone, until it comes back", async () => {
  const dir = await copyFixture("sync-gone");
  const file = `${dir}/Zeta.toml`;
  const text = await fs.readFile(file, "utf8");
  const app = await openCopy(dir);
  await app.press("text:Zeta.toml");
  await app.waitUntil(() => app.value("id:code-editor") === text);

  await fs.unlink(file);
  await app.waitFor("label:Deleted or renamed on disk: showing the last text read", { timeout: 1000 });
  expect(app.value("id:code-editor")).toBe(text);
  // It stays: it does not go away by itself.
  await app.wait(1500);
  expect(app.shows("id:status:changed")).toBe(true);

  // Re-created as it was: in step again, no notice.
  await fs.writeFile(file, text);
  await app.waitFor("id:status:changed", { state: "gone", timeout: 1000 });
  expect(app.value("id:code-editor")).toBe(text);
  await removeCopy(dir);
});

test("the gone notice goes when another file is opened", async () => {
  const dir = await copyFixture("sync-other");
  const app = await openCopy(dir);
  await app.press("text:README.md");
  await app.waitFor("id:markdown-view");
  await fs.rename(`${dir}/README.md`, `${dir}/README.old.md`);
  await app.waitFor("id:status:changed", { timeout: 1000 });
  await app.press("text:Zeta.toml");
  await app.waitFor("id:status:changed", { state: "gone" });
  await removeCopy(dir);
});

test("the tree follows the disk, keeping open folders and the selection, and marks new changes", async () => {
  const dir = await copyFixture("sync-tree");
  const app = await openCopy(dir);
  await app.press("text:src");
  await app.waitFor("text:main.rs");
  await app.press("text:main.rs");
  await app.waitFor("id:code-editor");

  await fs.writeFile(`${dir}/src/added.rs`, "fn added() {}\n");
  await fs.unlink(`${dir}/Zeta.toml`);
  await app.waitFor("text:added.rs", { timeout: 3000 });
  await app.waitFor("text:Zeta.toml", { state: "gone", timeout: 3000 });
  await app.waitFor("id:recent:added.rs", { timeout: 3000 });

  // Still expanded, still selected.
  expect(app.shows("text:main.rs")).toBe(true);
  expect(app.shows("text:util")).toBe(true);
  expect(app.accessibility("role:treeitem[main.rs]")?.selected).toBe(true);
  expect(app.shows("id:file-path")).toBe(true);
  await removeCopy(dir);
});
