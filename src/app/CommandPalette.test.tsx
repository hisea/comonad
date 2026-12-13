import { expect } from "nsh/test";
import fs from "fs/promises";
import { copyFixture, removeCopy, open, test } from "../testing/testing";

function native(args: string[]) {
  return {
    "comonad-native": {
      "Folders.pick": () => null,
      "Launch.args": () => args,
      "Launch.cwd": () => "/",
    },
  };
}

type App = Awaited<ReturnType<typeof open>>;

async function start(dir: string): Promise<App> {
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1000,
    height: 700,
    modules: native([dir]),
  });
  await app.waitFor("id:file-tree");
  return app;
}

async function openPalette(app: App): Promise<void> {
  await app.keyboard.press("mod+shift+p");
  await app.waitFor("id:command-palette");
  await app.waitFor("id:quick-input");
}

test("cmd+shift+P opens the command palette with each row's title and key", async () => {
  const dir = await copyFixture("commands-open");
  const app = await start(dir);
  await openPalette(app);

  expect(app.shows("id:command:folder.open")).toBe(true);
  expect(app.shows("id:command:palette.commands")).toBe(true);
  expect(app.shows("id:command:quick-open")).toBe(true);
  expect(app.texts()).toContain("Open Folder");
  // The mock's section heading, in place of a category on each row.
  expect(app.texts()).toContain("Commands");
  // The key comes from the registry, as keymap shows it here.
  expect(app.texts()).toContain("⇧⌘P");

  // No file is open: commands that need one are hidden.
  expect(app.shows("id:command:file.save")).toBe(false);
  expect(app.shows("id:command:edit.toggle")).toBe(false);
  expect(app.shows("id:command:file.reveal")).toBe(false);
  expect(app.shows("id:command:file.copyRelativePath")).toBe(false);
  expect(app.shows("id:command:markdown.toggle")).toBe(false);
  expect(app.shows("id:command:search.files")).toBe(true);
  expect(app.texts()).toContain("⇧⌘F");

  await app.keyboard.press("escape");
  await app.waitFor("id:command-palette", { state: "gone" });
  await removeCopy(dir);
});

test("typing filters commands with the fuzzy matcher, and Enter runs the chosen one", async () => {
  const dir = await copyFixture("commands-filter");
  const app = await start(dir);
  await openPalette(app);

  await app.type("id:quick-input", "zoom");
  await app.waitUntil(() => app.shows("id:command:zoom-in"));
  expect(app.shows("id:command:folder.open")).toBe(false);
  await app.keyboard.press("enter");
  await app.waitFor("id:command-palette", { state: "gone" });
  await app.waitFor("text:110%");

  // Recently run commands come first on an empty command query.
  await openPalette(app);
  await app.waitUntil(() => app.accessibility("id:command:zoom-in")?.selected === true);
  const recent = app.layout("id:command:zoom-in")!;
  const other = app.layout("id:command:folder.open")!;
  expect(recent.y).toBeLessThan(other.y);
  await removeCopy(dir);
});

test("typing > in Quick Open switches to commands, and deleting it switches back", async () => {
  const dir = await copyFixture("commands-prefix");
  const app = await start(dir);
  await app.press("text:Zeta.toml");
  await app.waitFor("id:code-editor");

  await app.keyboard.press("mod+p");
  await app.waitFor("id:quick-open");
  await app.waitFor("id:quick:Zeta.toml");

  await app.type("id:quick-input", ">");
  await app.waitFor("id:command-palette");
  await app.waitFor("id:command:folder.open");
  expect(app.shows("id:quick:Zeta.toml")).toBe(false);

  await app.keyboard.press("backspace");
  await app.waitFor("id:quick-open");
  await app.waitFor("id:quick:Zeta.toml");
  await app.waitFor("id:command-palette", { state: "gone" });
  await removeCopy(dir);
});

test("commands that do not apply are hidden, and a Markdown command runs from the palette", async () => {
  const dir = await copyFixture("commands-when");
  const app = await start(dir);
  await app.press("text:README.md");
  await app.waitFor("id:markdown-view");

  await openPalette(app);
  expect(app.shows("id:command:markdown.toggle")).toBe(true);
  expect(app.shows("id:command:find.inFile")).toBe(true);
  expect(app.shows("id:command:edit.toggle")).toBe(true);
  // Read-only until Edit, so Save does not apply yet.
  expect(app.shows("id:command:file.save")).toBe(false);

  await app.type("id:quick-input", "markdown");
  await app.waitFor("id:command:markdown.toggle");
  await app.keyboard.press("enter");
  await app.waitFor("id:code-editor");
  await app.waitFor("id:command-palette", { state: "gone" });
  await removeCopy(dir);
});

test("Search in Files opens from the palette and opens a result at its line", async () => {
  const dir = await copyFixture("commands-search");
  await fs.writeFile(`${dir}/needle.txt`, "one\nneedle here\nthree\n");
  const app = await start(dir);
  await openPalette(app);
  await app.type("id:quick-input", "search in files");
  await app.waitFor("text:Search in Files");
  await app.keyboard.press("enter");
  await app.waitFor("id:search-files-panel");

  await app.type("id:search-files-input", "needle");
  await app.waitFor("id:search-result:needle.txt:1");
  // The search streams: press only once it is done, so the row is final.
  await app.waitFor("text:1 result in 6 files");
  await app.press("id:search-result:needle.txt:1");
  await app.waitUntil(() => (app.value("id:code-editor") ?? "").includes("needle here"));
  await removeCopy(dir);
});

test("Reveal, copy paths and Connect an Agent run from the palette", async () => {
  const dir = await copyFixture("commands-file");
  const app = await start(dir);
  await app.keyboard.press("mod+p");
  await app.type("id:quick-input", "main.rs");
  await app.keyboard.press("enter");
  await app.waitFor("id:code-editor");
  // The tree has not opened src: the file is only in the code view.
  expect(app.accessibility("role:treeitem[main.rs]")).toBe(null);

  await openPalette(app);
  await app.type("id:quick-input", "reveal");
  await app.waitUntil(() => app.shows("id:command:file.reveal"));
  await app.keyboard.press("enter");
  await app.waitUntil(() => app.accessibility("role:treeitem[main.rs]") !== null);

  await openPalette(app);
  await app.type("id:quick-input", "relative");
  await app.waitUntil(() => app.shows("id:command:file.copyRelativePath"));
  await app.keyboard.press("enter");
  await app.waitUntil(() => app.clipboard() === "src/main.rs");

  await openPalette(app);
  await app.type("id:quick-input", "absolute");
  await app.waitUntil(() => app.shows("id:command:file.copyAbsolutePath"));
  await app.keyboard.press("enter");
  await app.waitUntil(() => app.clipboard() === `${dir}/src/main.rs`);

  await openPalette(app);
  await app.type("id:quick-input", "connect");
  await app.waitUntil(() => app.shows("id:command:annotations.connect"));
  await app.keyboard.press("enter");
  await app.waitFor("id:annotations-panel");
  await app.waitFor("id:agent-config");
  await removeCopy(dir);
});
