// Opening a file from the tree on the real macOS host: a git repository with a
// few thousand files, the real app entry and native module. Run with:
//
//     nsh test --target macos src/app/OpenFromTree.test.tsx

import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { expectStays, open, removeCopy, test, waitFor, WORK } from "../testing/testing";

type App = Awaited<ReturnType<typeof open>>;

/** The lines of `text` written to `file`, its folders made. */
async function put(file: string, text: string): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
}

/**
 * A repository with a linked worktree, both with no commit yet, written by
 * hand: a test file on the host cannot run git or the native module. Paths are
 * resolved ones, as git reports them.
 */
async function fixture(): Promise<{ base: string; folder: string; linked: string; data: string }> {
  const name = `open-tree-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const base = path.join(WORK, name);
  await fs.mkdir(base, { recursive: true });
  // macOS keeps /tmp in /private, and git reports the resolved path.
  const real = `/private${base}`;
  const folder = path.join(real, "repo");
  const linked = path.join(real, "linked");
  const data = path.join(real, "data");
  await fs.mkdir(data, { recursive: true });
  for (const d of ["objects", "refs/heads"]) await fs.mkdir(path.join(folder, ".git", d), { recursive: true });
  await put(path.join(folder, ".git/HEAD"), "ref: refs/heads/main\n");
  await put(path.join(folder, ".git/config"), "[core]\n\trepositoryformatversion = 0\n\tbare = false\n");
  const admin = path.join(folder, ".git/worktrees/linked");
  await put(path.join(admin, "HEAD"), "ref: refs/heads/other\n");
  await put(path.join(admin, "commondir"), "../..\n");
  await put(path.join(admin, "gitdir"), `${linked}/.git\n`);
  await put(path.join(linked, ".git"), `gitdir: ${admin}\n`);
  for (const [root, where] of [[folder, "main"], [linked, "linked"]] as const) {
    await put(path.join(root, ".gitignore"), `ignored-in-${where}\n`);
    await put(path.join(root, "a.txt"), `alpha in ${where}\n`);
    await put(path.join(root, "b.txt"), `bravo in ${where}\n`);
    for (let d = 0; d < 30; d++) {
      const dir = path.join(root, `dir${d}`);
      await fs.mkdir(dir);
      await Promise.all(
        Array.from({ length: 100 }, (_, i) => fs.writeFile(path.join(dir, `file${i}.ts`), `export const v${i} = ${d};\n`)),
      );
    }
  }
  return { base, folder, linked, data };
}

/** Waits until the editor shows the line `text`. */
async function shows(app: App, text: string): Promise<void> {
  await app.waitUntil(() => app.texts().includes(text));
}

/**
 * The app on the macOS host with `folder` open, or `null` headless: there a
 * press reaches the Tree through the row and sends no touch, so these tests
 * would prove nothing.
 */
async function onScreen(folder: string, store: string): Promise<App | null> {
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1200,
    height: 820,
    colorScheme: "dark",
    host: { params: { folder, storeDir: store } },
  });
  try {
    await app.screenshot(); // a headless run has none
  } catch {
    app.dispose();
    return null;
  }
  return app;
}

async function switchTo(app: App, folder: string): Promise<void> {
  await app.keyboard.press("mod+shift+b");
  await app.waitFor(`id:location-worktree:${folder}`);
  await app.press(`id:location-worktree:${folder}`);
}

test("on screen: a press in the tree shows the file, across a launch and worktree switches", async () => {
  const { base, folder, linked, data } = await fixture();
  const app = await onScreen(folder, `${data}/annotations`);
  if (!app) {
    await removeCopy(base);
    return;
  }
  try {
    // Right after launch, as soon as the row is there.
    await app.waitFor("id:tree-row:a.txt");
    await app.press("id:tree-row:a.txt");
    await shows(app, "alpha in main");
    await app.press("id:tree-row:.gitignore");
    await shows(app, "ignored-in-main");
    await app.press("id:tree-row:a.txt");
    await shows(app, "alpha in main");

    // After a switch, a press is newer than the restored file.
    await switchTo(app, linked);
    await app.waitFor("id:tree-row:b.txt");
    await app.press("id:tree-row:b.txt");
    await shows(app, "bravo in linked");
    await expectStays(() => app.texts().includes("bravo in linked"), { app, ms: 1000, what: "the pressed file" });

    // And after switching back.
    await switchTo(app, folder);
    await shows(app, "bravo in main");
    await app.press("id:tree-row:a.txt");
    await shows(app, "alpha in main");

    // Back, and Quick Open.
    await app.keyboard.press("mod+[");
    await shows(app, "bravo in main");
    await app.keyboard.press("mod+p");
    await app.waitFor("id:quick-input");
    await app.type("id:quick-input", ".gitignore");
    await app.waitFor("id:quick:.gitignore");
    await app.keyboard.press("enter");
    await shows(app, "ignored-in-main");
  } finally {
    app.dispose();
    await removeCopy(base);
  }
}, 180_000);

test("on screen: a second press does not rename, and a drag still moves a file", async () => {
  const base = path.join(WORK, `open-drag-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  const folder = `/private${base}/repo`;
  await put(path.join(folder, "a.txt"), "alpha\n");
  await put(path.join(folder, "dir/kept.txt"), "kept\n");
  const app = await onScreen(folder, `/private${base}/data`);
  if (!app) {
    await removeCopy(base);
    return;
  }
  try {
    await app.waitFor("id:tree-row:a.txt");
    await app.press("id:tree-row:a.txt");
    await app.press("id:tree-row:a.txt");
    await shows(app, "alpha");
    await expectStays(() => !app.shows("id:tree-name-input"), { app, ms: 500, what: "no rename field" });

    const from = app.layout("id:tree-row:a.txt")!;
    const to = app.layout("id:tree-row:dir")!;
    await app.drag("id:tree-row:a.txt", { y: to.y - from.y });
    const moved = () => fs.stat(path.join(folder, "dir/a.txt")).then((s) => s.isFile(), () => false);
    await waitFor(moved, { app, what: "the file moving" });
    expect(await moved()).toBe(true);
    await shows(app, "alpha");
  } finally {
    app.dispose();
    await removeCopy(base);
  }
}, 120_000);
