import { afterEach, beforeEach, expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { open, removeCopy, test, waitFor, WORK } from "../testing/testing";

// Switch Folder: plain folders, and the list of recent ones in a data directory
// of the test's own.

let root = "";
let data = "";

const folder = (name: string) => path.join(root, name);
const row = (name: string) => `id:switch-folder:${folder(name)}`;
const list = () => path.join(data, "recent-folders.json");

beforeEach(async () => {
  root = path.join(WORK, `folders-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  data = `${root}-data`;
  await fs.mkdir(data, { recursive: true });
  for (const name of ["alpha", "beta", "gamma", "delta", "epsilon", "zeta"]) {
    await fs.mkdir(folder(name), { recursive: true });
    await fs.writeFile(path.join(folder(name), `${name}.txt`), `this is ${name}\n`);
  }
});

afterEach(async () => {
  await removeCopy(root);
  await removeCopy(data);
});

/** The app on `alpha`, with `names` (and `alpha`) as its recent folders. */
async function launch(names: string[], platform: "macos" | "linux" | "windows" = "macos") {
  await fs.writeFile(list(), JSON.stringify(names.map(folder)));
  const app = await open("../App.tsx", {
    platform,
    width: 1200,
    height: 760,
    host: { params: { folder: folder("alpha"), storeDir: data } },
  });
  await app.waitFor("id:folder-path");
  return app;
}

type App = Awaited<ReturnType<typeof launch>>;

async function openPicker(app: App, key = "mod+r"): Promise<void> {
  await app.keyboard.press(key);
  await app.waitFor("id:folder-input");
  await app.waitFor("id:switch-folder-open");
}

const gone = (app: App) => app.waitFor("id:folder-picker", { state: "gone" });

test("lists the recent folders that exist, without the current one, and filters them", async () => {
  const app = await launch(["beta", "missing", "gamma"]);
  await openPicker(app);
  await app.waitFor(row("beta"));
  expect(app.shows(row("gamma"))).toBe(true);
  expect(app.shows(row("alpha"))).toBe(false);
  expect(app.shows(row("missing"))).toBe(false);

  await app.type("id:folder-input", "gam");
  await app.waitFor(row("beta"), { state: "gone" });
  expect(app.shows(row("gamma"))).toBe(true);

  await app.type("id:folder-input", "qqqq");
  await app.waitFor("id:folder-empty");
  expect(app.shows("id:switch-folder-open")).toBe(true);
  await app.keyboard.press("escape");
  await gone(app);
});

test("filters by the whole path, home directory and all, and by a leading ~", async () => {
  // A folder every Mac has under /Users, which the rows write "~".
  const shared = "/Users/Shared";
  if (!(await fs.stat(shared).then((s) => s.isDirectory(), () => false))) return;
  await fs.writeFile(list(), JSON.stringify([shared, folder("beta")]));
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1200,
    height: 760,
    host: { params: { folder: folder("alpha"), storeDir: data } },
  });
  await app.waitFor("id:folder-path");
  const home = `id:switch-folder:${shared}`;

  // Each query goes into a picker of its own: typing adds to what is there.
  for (const query of ["users/shared", "~", "~/shared"]) {
    await openPicker(app);
    await app.waitFor(row("beta"));
    await app.type("id:folder-input", query);
    await app.waitFor(row("beta"), { state: "gone" });
    await app.waitFor(home);
    await app.keyboard.press("escape");
    await gone(app);
  }
});

test("Enter switches in place, and Back returns to the folder and file", async () => {
  const app = await launch(["beta"]);
  await app.keyboard.press("mod+p");
  await app.type("id:quick-input", "alpha.txt");
  await app.waitFor("id:quick:alpha.txt");
  await app.keyboard.press("enter");
  await app.waitFor("text:this is alpha");

  await openPicker(app);
  await app.waitFor(row("beta"));
  await app.keyboard.press("enter");
  expect(app.shows("id:folder-picker")).toBe(false);
  await app.waitFor("id:file-tree >> text:beta.txt");
  expect(app.windowIds().length).toBe(1);
  // The switch counts as an opening.
  await waitFor(async () => JSON.parse(String(await fs.readFile(list(), "utf8")))[0] === folder("beta"), { app });

  await app.keyboard.press("ctrl+minus");
  await app.waitFor("id:file-tree >> text:alpha.txt");
  await app.waitFor("text:this is alpha");
});

test("Command+Enter opens the folder in a new window", async () => {
  const app = await launch(["beta"]);
  await openPicker(app);
  await app.waitFor(row("beta"));
  await app.keyboard.press("mod+enter");
  await app.waitUntil(() => app.windowIds().length === 2);
  expect(app.shows("id:folder-picker")).toBe(false);
  expect(app.shows("id:file-tree >> text:alpha.txt")).toBe(true);
});

test("Command+Backspace drops a row, and the folder from the file", async () => {
  const app = await launch(["beta", "gamma"]);
  await openPicker(app);
  await app.waitFor(row("beta"));
  await app.keyboard.press("mod+backspace");
  await app.waitFor(row("beta"), { state: "gone" });
  expect(app.shows(row("gamma"))).toBe(true);
  expect(JSON.parse(String(await fs.readFile(list(), "utf8")))).toEqual([folder("alpha"), folder("gamma")]);
  // Only the list forgets it.
  expect((await fs.stat(folder("beta"))).isDirectory()).toBe(true);
});

test("the last row asks for a folder", async () => {
  await fs.writeFile(list(), "[]");
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1200,
    height: 760,
    host: { params: { folder: folder("alpha"), storeDir: data } },
    modules: { "comonad-native": { "Folders.pick": () => folder("gamma") } },
  });
  await app.waitFor("id:folder-path");
  await openPicker(app);
  await app.waitFor("id:folder-empty");
  await app.keyboard.press("enter");
  await app.waitFor("id:file-tree >> text:gamma.txt");
  expect(app.shows("id:folder-picker")).toBe(false);
});

test("the palette finds Switch Folder, and it opens the picker", async () => {
  const app = await launch(["beta"]);
  for (const query of ["Switch Folder", "open recent", "project"]) {
    await app.keyboard.press("mod+shift+p");
    await app.type("id:quick-input", query);
    await app.waitFor("id:command:folder.switch");
    await app.keyboard.press("escape");
    await app.waitFor("id:command-palette", { state: "gone" });
  }
  await app.keyboard.press("mod+shift+p");
  await app.press("id:command:folder.switch");
  await app.waitFor(row("beta"));
});

for (const platform of ["linux", "windows"] as const) {
  test(`Ctrl+Shift+R opens the picker on ${platform}`, async () => {
    const app = await launch(["beta"], platform);
    await openPicker(app, "ctrl+shift+r");
    await app.waitFor(row("beta"));
  });
}

test("the empty state shows four of the folders remembered", async () => {
  await fs.writeFile(list(), JSON.stringify(["alpha", "beta", "gamma", "delta", "epsilon", "zeta"].map(folder)));
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1200,
    height: 760,
    host: { params: { folder: null, storeDir: data } },
  });
  await app.waitFor("id:recent-folder:delta");
  expect(app.shows("id:recent-folder:epsilon")).toBe(false);
  expect(app.shows("id:recent-folder:zeta")).toBe(false);
});
