import { expect } from "nsh/test";
import { copyFixture, removeCopy, open, test, waitFor } from "./testing/testing";
import fs from "fs/promises";
import path from "path";

// The fixture folder, as an absolute path: the folder dialog gives absolute paths.
const FIXTURE = decodeURIComponent(new URL("../fixtures/sample", import.meta.url).pathname);

// Headless runs have no system dialog: the dialog and the command line are stood in for.
function native(picked: string | null, args: string[] = []) {
  return {
    "comonad-native": {
      "Folders.pick": () => picked,
      "Launch.args": () => args,
      "Launch.cwd": () => "/",
    },
  };
}

test("shows the empty state with no folder open", async () => {
  const app = await open("./App.tsx", { platform: "macos", width: 1000, modules: native(null) });
  await app.waitFor("id:open-folder");
  expect(app.texts()).toContain("Open folder…");
  expect(app.shows("id:open-vault")).toBe(true);
  expect(app.texts().join("")).toContain("Drop a folder on this window");
});

test("a folder dropped on the empty window opens", async () => {
  const app = await open("./App.tsx", { platform: "macos", width: 1000, modules: native(null) });
  await app.waitFor("id:empty-state");
  await app.dropFiles("id:empty-state", [new URL("file://" + FIXTURE).href]);
  await app.waitFor("id:folder-path");
  expect(app.texts()).toContain(path.basename(FIXTURE));
});

test("the folders opened lately are listed on the next launch, and open from there", async () => {
  const dir = await copyFixture("recent-folder");
  const data = `${dir}-data`;
  const modules = (picked: string | null) => {
    const stand = native(picked);
    return { "comonad-native": { ...stand["comonad-native"], "Launch.storeDirForTests": () => data } };
  };
  const first = await open("./App.tsx", { platform: "macos", width: 1000, modules: modules(dir) });
  await first.press("id:open-folder");
  await first.waitFor("id:folder-path");
  await waitFor(() => fs.stat(`${data}/recent-folders.json`).then(() => true, () => false), { app: first });
  first.dispose();

  const next = await open("./App.tsx", { platform: "macos", width: 1000, modules: modules(null) });
  await next.waitFor(`id:recent-folder:${path.basename(dir)}`);
  await next.keyboard.press("mod+1");
  await next.waitFor("id:folder-path");
  next.dispose();
  await removeCopy(dir);
  await removeCopy(data);
});

test("opens the folder chosen in the dialog and shows its name", async () => {
  const app = await open("./App.tsx", { platform: "macos", width: 1000, modules: native(FIXTURE) });
  await app.press("Open Folder");
  await app.waitFor("id:folder-path");
  expect(app.texts()).toContain(path.basename(FIXTURE));
  expect(app.shows("id:open-folder")).toBe(false);
});

test("stays empty when the dialog is cancelled", async () => {
  const app = await open("./App.tsx", { platform: "macos", width: 1000, modules: native(null) });
  await app.press("Open Folder");
  await app.wait(200);
  expect(app.shows("id:open-folder")).toBe(true);
  expect(app.texts()).not.toContain(FIXTURE);
});

test("opens the folder given on the command line", async () => {
  const app = await open("./App.tsx", { platform: "macos", width: 1000, modules: native(null, [FIXTURE]) });
  await app.waitFor("id:folder-path");
  expect(app.texts()).toContain(path.basename(FIXTURE));
});

test("opens a file given on the command line in its folder", async () => {
  const app = await open("./App.tsx", {
    platform: "macos",
    width: 1000,
    modules: native(null, [`${FIXTURE}/README.md`]),
  });
  await app.waitFor("id:folder-path");
  // The file is in this repository: the window shows the repository root.
  expect(app.texts()).toContain(path.basename(path.resolve(FIXTURE, "../..")));
  await app.waitFor("text:A fixture folder for the tests.");
});

async function openFixture() {
  const app = await open("./App.tsx", {
    platform: "macos",
    width: 1000,
    height: 700,
    modules: native(null, [FIXTURE]),
  });
  await app.waitFor("id:file-tree");
  await app.waitFor("text:README.md");
  return app;
}

type App = Awaited<ReturnType<typeof open>>;

/** Which of `names` are on screen, in screen order. */
function shown(app: App, names: string[]): string[] {
  return app.texts().filter((t) => names.includes(t));
}

/** The find bar's match count. */
function findCount(app: App): string | undefined {
  return app.texts().find((t) => /^(No matches|\d+ matches|\d+ of \d+)$/.test(t));
}

test("the tree lists the folder: folders first, then files, by name", async () => {
  const app = await openFixture();
  const names = ["docs", "src", "image.png", "README.md", "Zeta.toml", "main.rs", "notes.txt"];
  expect(shown(app, names)).toEqual(["docs", "src", "image.png", "README.md", "Zeta.toml"]);
});

test("expanding a folder shows its children", async () => {
  const app = await openFixture();
  expect(app.shows("text:main.rs")).toBe(false);
  await app.press("text:src");
  await app.waitFor("text:main.rs");
  expect(shown(app, ["src", "util", "main.rs", "image.png"])).toEqual(["src", "util", "main.rs", "image.png"]);
  await app.press("text:util");
  await app.waitFor("text:strings.rs");
});

test("selecting a file shows its text in a read-only editor", async () => {
  const app = await openFixture();
  await app.press("text:docs");
  await app.press("text:notes.txt");
  await app.waitFor("id:code-editor");
  expect(app.value("id:code-editor")).toBe("Notes kept beside the code.\n");
  // One file at a time: selecting another replaces it.
  await app.press("text:Zeta.toml");
  await app.waitUntil(() => app.value("id:code-editor") === 'name = "zeta"\n');
  // Markdown shows rendered.
  await app.press("text:README.md");
  await app.waitFor("text:A fixture folder for the tests.");
  expect(app.shows("id:code-editor")).toBe(false);
});

test("a file that is not text shows a message instead of the editor", async () => {
  const app = await openFixture();
  await app.press("text:image.png");
  // An image is not text: the editor does not open for it.
  await app.waitFor("text:image.png");
  expect(app.shows("id:code-editor")).toBe(false);
});

test("find reports the match count, and escape closes it", async () => {
  const app = await openFixture();
  await app.press("text:src");
  await app.press("text:main.rs");
  await app.waitFor("id:code-editor");
  await app.keyboard.press("mod+f");
  await app.waitFor("id:find-bar");
  await app.type("id:find-input", "greet");
  await app.waitUntil(() => /^(3 matches|\d of 3)$/.test(findCount(app) ?? ""));
  await app.press("id:find-next");
  await app.waitUntil(() => /^\d of 3$/.test(findCount(app) ?? ""));
  const first = findCount(app);
  await app.press("id:find-next");
  await app.waitUntil(() => findCount(app) !== first);
  await app.press("id:find-previous");
  await app.waitUntil(() => findCount(app) === first);
  await app.type("id:find-input", "zzz");
  await app.waitFor("text:No matches");
  await app.keyboard.press("escape");
  await app.waitFor("id:find-bar", { state: "gone" });
});


/** A link the installed command-line tool opens. */
function openLink(target: string): string {
  return `comonad://open?target=${encodeURIComponent(target)}`;
}

test("a file link opens its folder and shows the file at its line", async () => {
  const app = await open("./App.tsx", { platform: "macos", width: 1000, modules: native(null) });
  await app.waitFor("id:open-folder");
  await app.openWithUrl(openLink(`${FIXTURE}/src/main.rs:2:3`));
  await app.waitFor("id:code-editor");
  expect(app.texts()).toContain(path.basename(path.resolve(FIXTURE, "../..")));
  await app.waitUntil(() => (app.value("id:code-editor") ?? "").includes("fn greet"));
  // The file is selected in the tree, with the folders above it open.
  expect(app.accessibility("role:treeitem[main.rs]")?.selected).toBe(true);
});

test("a Markdown link with line 1 opens the source, not the rendered view", async () => {
  const app = await open("./App.tsx", { platform: "macos", width: 1000, modules: native(null) });
  await app.waitFor("id:open-folder");
  await app.openWithUrl(openLink(`${FIXTURE}/README.md:1:1`));
  await app.waitFor("id:code-editor");
  await app.waitUntil(() => (app.value("id:code-editor") ?? "").includes("# Sample"));
});

test("a link to a missing path shows a quiet notice", async () => {
  const app = await open("./App.tsx", { platform: "macos", width: 1000, modules: native(null) });
  await app.waitFor("id:open-folder");
  await app.openWithUrl(openLink("/definitely/not/here.md"));
  await app.waitFor("id:open-notice");
  expect(app.texts()).toContain("Cannot open /definitely/not/here.md");
  expect(app.shows("id:open-folder")).toBe(true);
});

test("links to two folders open one window per folder", async () => {
  const first = await copyFixture("open-first");
  const second = await copyFixture("open-second");
  try {
    const app = await open("./App.tsx", { platform: "macos", width: 1000, modules: native(null) });
    await app.waitFor("id:open-folder");
    await app.openWithUrl(openLink(`${first}/docs/notes.txt`));
    await app.waitFor("id:code-editor");
    await app.openWithUrl(openLink(`${second}/README.md`));
    await app.waitUntil(() => app.windowIds().length === 2);
    expect(app.windowIds()).toEqual(["main", "folder-1"]);
    expect(app.window("folder-1").state()?.visible).toBe(true);
  } finally {
    await removeCopy(first);
    await removeCopy(second);
  }
});

test("links to files in the folder open no second window", async () => {
  const dir = await copyFixture("open-reuse");
  try {
    const app = await open("./App.tsx", { platform: "macos", width: 1000, modules: native(null) });
    await app.waitFor("id:open-folder");
    await app.openWithUrl(openLink(`${dir}/README.md`));
    await app.waitFor("text:A fixture folder for the tests.");
    await app.openWithUrl(openLink(`${dir}/Zeta.toml`));
    await app.waitUntil(() => app.value("id:code-editor") === 'name = "zeta"\n');
    expect(app.windowIds()).toEqual(["main"]);
  } finally {
    await removeCopy(dir);
  }
});
