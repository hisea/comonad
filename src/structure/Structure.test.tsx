import { expect } from "nsh/test";
import { SymbolIndex } from "comonad-native";
import fs from "fs/promises";
import path from "path";
import { removeCopy, WORK, expectStays, open, pastDoubleClick, test, waitFor } from "../testing/testing";

type App = Awaited<ReturnType<typeof open>>;

const LIB = `pub struct Counter {
    total: u32,
}

impl Counter {
    pub fn bump(&mut self, by: u32) -> u32 {
        let next = self.total + by;
        self.total = next;
        next
    }

    pub fn reset(&mut self) {
        self.total = 0;
    }
}

pub fn helper(value: u32) -> u32 {
    value + 1
}
`;

const MAIN = `fn main() {
    let start = helper(1);
    let again = helper(start);
    run(again);
}

fn run(count: u32) {
    count;
}
`;

const GUIDE = `# Guide

Words.

## Install

More words.

### From source

Even more.

## Use

Last words.
`;

/** A folder of the test's own with these files. */
async function folder(name: string, files: Record<string, string>): Promise<string> {
  const dir = path.join(WORK, `${name}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  for (const [file, text] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(dir, file)), { recursive: true });
    await fs.writeFile(path.join(dir, file), text);
  }
  return dir;
}

const CODE = { "src/lib.rs": LIB, "src/main.rs": MAIN, "guide.md": GUIDE, "notes.txt": "plain\n" };

async function openApp(dir: string, storage?: Record<string, string>): Promise<App> {
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1200,
    height: 800,
    storage,
    modules: {
      "comonad-native": {
        "Folders.pick": () => null,
        "Launch.args": () => [dir],
        "Launch.cwd": () => "/",
      },
    },
  });
  await app.waitFor("id:file-tree");
  return app;
}

async function openFile(app: App, file: string): Promise<void> {
  await app.keyboard.press("mod+p");
  await app.waitFor("id:quick-input");
  await app.type("id:quick-input", file);
  await app.waitFor(`id:quick:${file}`);
  await app.keyboard.press("enter");
  await app.waitFor("id:quick-input", { state: "gone" });
}

/** Runs a command from the palette, by its title. */
async function command(app: App, title: string): Promise<void> {
  await app.keyboard.press("mod+k");
  await app.waitFor("id:command-palette");
  await app.type("id:command-palette", title);
  await app.keyboard.press("enter");
  await app.waitFor("id:command-palette", { state: "gone" });
}

/** Puts the caret before column `column` of the editor's line that reads `line`. */
async function clickAt(app: App, line: string, column: number): Promise<void> {
  const advance = app.spanStyle(`text:${line}`).fontSize * 0.6;
  await app.press(`text:${line}`, {
    position: { x: column * advance + 1, y: app.layout(`text:${line}`)!.height / 2 },
  });
}

/** What the editor has selected, read through the clipboard. */
async function selected(app: App): Promise<string> {
  await app.keyboard.press("mod+c");
  return app.clipboard() ?? "";
}

/** Waits until what the editor has selected passes `matches`. */
async function selects(app: App, matches: string | ((text: string) => boolean)): Promise<void> {
  let read = "";
  await waitFor(
    async () => {
      read = await selected(app);
      return typeof matches === "string" ? read === matches : matches(read);
    },
    { app, what: "the selection" },
  ).catch((e) => {
    throw new Error(`${(e as Error).message}: it is ${JSON.stringify(read)}, not ${String(matches)}`);
  });
}

/** Waits until the rest of the caret's line reads `rest`. */
async function goesTo(app: App, rest: string): Promise<void> {
  let read = "";
  await waitFor(
    async () => {
      await app.keyboard.press("shift+end");
      read = await selected(app);
      await app.keyboard.press("left");
      return read === rest;
    },
    { app, what: "the caret's line" },
  ).catch((e) => {
    throw new Error(`${(e as Error).message}: after it is ${JSON.stringify(read)}, not ${JSON.stringify(rest)}`);
  });
}

async function openOutline(app: App): Promise<void> {
  await app.press("id:file-outline");
  await app.waitFor("id:outline-panel");
}

test("the outline lists the file's symbols as a tree, filters them, and a press goes there", async () => {
  const dir = await folder("outline", CODE);
  const app = await openApp(dir);
  await openFile(app, "src/lib.rs");
  await openOutline(app);
  for (const name of ["Counter", "total", "bump", "reset", "helper"]) await app.waitFor(`id:outline:${name}`);
  // Methods are nested under their impl, so folding it hides them.
  expect(app.layout("id:outline:bump")!.x).toBeGreaterThan(app.layout("id:outline:helper")!.x);
  // The struct and its impl share the name: the second holds the methods.
  await app.press("id:outline-toggle:Counter >> nth=1");
  await app.waitUntil(() => !app.shows("id:outline:reset"));
  await app.press("id:outline-toggle:Counter >> nth=1");
  await app.press("id:outline:reset");
  await goesTo(app, "reset(&mut self) {");
  // The outline follows the caret.
  await app.waitUntil(() => app.accessibility("id:outline:reset")?.selected === true);
  await clickAt(app, "    value + 1", 4);
  await app.waitUntil(() => app.accessibility("id:outline:helper")?.selected === true);

  await app.type("id:outline-filter", "bmp");
  await app.waitUntil(() => !app.shows("id:outline:helper"));
  expect(app.shows("id:outline:bump")).toBe(true);

  // A file without a grammar has no outline.
  await openFile(app, "notes.txt");
  await app.waitFor("id:outline-empty");
  await removeCopy(dir);
});

test("the outline of a Markdown file is its headings, and follows an edit", async () => {
  const dir = await folder("outline-md", CODE);
  const app = await openApp(dir);
  await openFile(app, "guide.md");
  await command(app, "Show Outline");
  await app.waitFor("id:outline-panel");
  for (const name of ["Guide", "Install", "From source", "Use"]) await app.waitFor(`id:outline:${name}`);
  expect(app.layout("id:outline:From source")!.x).toBeGreaterThan(app.layout("id:outline:Install")!.x);

  await openFile(app, "src/lib.rs");
  await app.waitFor("id:outline:helper");
  await app.press("id:toggle-edit");
  await app.waitFor("label:Stop editing");
  await clickAt(app, "pub struct Counter {", 0);
  // How fast it follows is timed in store.test.ts: a step here also waits
  // for the whole app to settle.
  await app.paste("id:code-editor", { text: "pub fn added() {}\n" });
  await app.waitFor("id:outline:added");
  await removeCopy(dir);
});

test("Go to Symbol in File matches fuzzily, groups by kind and goes there", async () => {
  const dir = await folder("symbols-file", CODE);
  const app = await openApp(dir);
  await openFile(app, "src/lib.rs");
  await app.waitFor("text:pub struct Counter {");
  await app.keyboard.press("mod+shift+o");
  await app.waitFor("id:symbol:helper");
  expect(app.count("id:symbol-group:Functions")).toBe(1);
  await app.waitFor("id:structure-input");
  await app.type("id:structure-input", "rst");
  await app.waitUntil(() => !app.shows("id:symbol:helper"));
  await app.keyboard.press("enter");
  await app.waitFor("id:structure-palette", { state: "gone" });
  await goesTo(app, "reset(&mut self) {");
  await removeCopy(dir);
});

test("Go to Symbol in Folder finds any file's symbols, follows changes and leaves ignored files out", async () => {
  const dir = await folder("symbols-folder", {
    ...CODE,
    ".gitignore": "generated/\n",
    "generated/out.rs": "pub fn ignored_symbol() {}\n",
  });
  const app = await openApp(dir);
  await app.keyboard.press("mod+t");
  await app.waitFor("id:structure-palette");
  await app.waitFor("id:structure-input");
  await app.type("id:structure-input", "helper");
  await app.waitFor("id:symbol:helper");
  await app.keyboard.press("enter");
  await goesTo(app, "helper(value: u32) -> u32 {");

  await fs.writeFile(path.join(dir, "src/new.rs"), "pub fn arrived_later() {}\n");
  // A query answers from what the watcher has reported so far: ask until the new file is in it.
  await waitFor(
    async () => {
      await app.keyboard.press("mod+t");
      await app.waitFor("id:structure-input");
      await app.type("id:structure-input", "arrived");
      const found = await app.waitFor("id:symbol:arrived_later", { timeout: 500 }).then(
        () => true,
        () => false,
      );
      await app.keyboard.press("escape");
      await app.waitFor("id:structure-palette", { state: "gone" });
      return found;
    },
    { app, what: "the index following the new file" },
  );

  await app.keyboard.press("mod+t");
  await app.waitFor("id:structure-input");
  await app.type("id:structure-input", "ignored_symbol");
  await app.waitFor("id:structure-empty");
  expect(app.shows("id:symbol:ignored_symbol")).toBe(false);
  await removeCopy(dir);
});

test("Go to Definition takes a local first, then the folder's definition, by key and by Mod-click", async () => {
  const dir = await folder("definition", CODE);
  const app = await openApp(dir);
  await openFile(app, "src/main.rs");
  await app.waitFor("text:fn main() {");

  // A local: the `let` above, in this file.
  await clickAt(app, "    run(again);", 9);
  await app.keyboard.press("f12");
  await goesTo(app, "again = helper(start);");

  // A function of another file, by Mod-click (after the double-click time).
  await pastDoubleClick(app);
  await app.keyboard.down("mod");
  await clickAt(app, "    let start = helper(1);", 18);
  await app.keyboard.up("mod");
  await app.waitFor("text:pub fn helper(value: u32) -> u32 {");
  await goesTo(app, "helper(value: u32) -> u32 {");
  await removeCopy(dir);
});

test("several definitions, and references, are listed in a peek list that says they are by name", async () => {
  const dir = await folder("references", { ...CODE, "src/other.rs": "pub fn helper() {}\n" });
  const app = await openApp(dir);
  await openFile(app, "src/main.rs");
  await app.waitFor("text:fn main() {");
  await clickAt(app, "    let start = helper(1);", 18);
  await app.keyboard.press("f12");
  await app.waitFor("id:location:src/lib.rs:16");
  expect(app.shows("id:location:src/other.rs:0")).toBe(true);
  expect(app.texts().some((t) => t.includes("2 definitions of “helper” · by name"))).toBe(true);
  await app.keyboard.press("escape");
  await app.waitFor("id:structure-palette", { state: "gone" });

  await clickAt(app, "    let start = helper(1);", 18);
  await app.keyboard.press("shift+f12");
  await app.waitFor("id:location:src/main.rs:1");
  expect(app.shows("id:location:src/main.rs:2")).toBe(true);
  expect(app.texts().some((t) => t.includes("references to “helper” · by name"))).toBe(true);
  await app.press("id:location:src/main.rs:2");
  await goesTo(app, "helper(start);");

  // A local's references stay in its scope.
  await clickAt(app, "    run(again);", 9);
  await app.keyboard.press("shift+f12");
  await app.waitUntil(() => app.texts().some((t) => t.includes("2 local references to “again”")));
  await removeCopy(dir);
});

test("definitions and symbols work while browsing a branch, from its git objects", async () => {
  const dir = path.join(WORK, `structure-branch-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  await SymbolIndex.fixture(dir);
  const app = await openApp(dir);
  await app.press("id:location-pill");
  await app.waitFor("id:location-branch:feature");
  await app.press("id:location-branch:feature");
  await app.waitFor("id:branch-banner");
  await app.press("id:file-tree >> text:src");
  await app.waitFor("id:file-tree >> text:use.rs");
  await app.press("id:file-tree >> text:use.rs");
  await app.waitFor("text:    only_on_feature();");

  // The read-only view: the definition is in a file the working tree lacks.
  await clickAt(app, "    only_on_feature();", 6);
  await app.keyboard.press("f12");
  await app.waitFor("text:pub fn only_on_feature() {}");

  // Under load this key can be lost just after the jump: press until the picker shows.
  await waitFor(
    async () => {
      await app.keyboard.press("mod+t");
      return app.shows("id:structure-input");
    },
    { app, every: 200, what: "Go to Symbol in Folder" },
  );
  await app.type("id:structure-input", "only_on");
  await app.waitFor("id:symbol:only_on_feature");
  await removeCopy(dir);
});

test("selection expands and shrinks by syntax node, and moves to parents and siblings", async () => {
  const dir = await folder("selection", CODE);
  const app = await openApp(dir);
  await openFile(app, "src/lib.rs");
  await app.waitFor("text:pub struct Counter {");
  await clickAt(app, "        let next = self.total + by;", 26);

  const expand = () => app.keyboard.press("ctrl+shift+right");
  await expand();
  await selects(app, "total");
  await expand();
  await selects(app, "self.total");
  await expand();
  await selects(app, "self.total + by");
  await app.keyboard.press("ctrl+shift+left");
  await selects(app, "self.total");

  await command(app, "Go to Parent Node");
  await selects(app, "self.total + by");
  await command(app, "Go to First Child Node");
  await selects(app, "self.total");
  await command(app, "Go to Next Sibling Node");
  await selects(app, "by");
  await command(app, "Go to Previous Sibling Node");
  await selects(app, "self.total");

  await command(app, "Select Enclosing Function");
  await selects(app, (text) => text.startsWith("pub fn bump("));
  await command(app, "Select Enclosing Class");
  await selects(app, (text) => text.startsWith("impl Counter {"));
  await removeCopy(dir);
});

test("folding follows the syntax tree", async () => {
  const dir = await folder("folding", CODE);
  const app = await openApp(dir);
  await openFile(app, "src/lib.rs");
  await app.waitFor("text:        self.total = 0;");
  await clickAt(app, "pub struct Counter {", 0);
  // The folds are known once the file is parsed: fold until it takes.
  await waitFor(
    async () => {
      await app.keyboard.press("mod+alt+0");
      return !app.shows("text:        self.total = 0;");
    },
    { app, what: "the file folding" },
  );
  expect(app.shows("text:    value + 1")).toBe(false);
  await app.keyboard.press("mod+alt+shift+0");
  await app.waitFor("text:    value + 1");
  await removeCopy(dir);
});

test("the sticky header pins the enclosing scopes, and the setting turns it off", async () => {
  const body = Array.from({ length: 200 }, (_, i) => `        let value_${i} = ${i};`).join("\n");
  const long = `impl Counter {\n    fn long(&self) {\n${body}\n    }\n}\n`;
  const dir = await folder("sticky", { "long.rs": long });
  const app = await openApp(dir);
  await openFile(app, "long.rs");
  await app.waitFor("text:impl Counter {");
  expect(app.shows("id:sticky-header")).toBe(false);
  await app.scroll("id:code-editor", 1000);
  await app.waitFor("id:sticky:long");
  expect(app.shows("id:sticky:Counter")).toBe(true);
  await app.press("id:sticky:long");
  await goesTo(app, "long(&self) {");

  await app.keyboard.press("mod+,");
  await app.press("id:settings-part:code");
  await app.waitFor("id:settings-sticky-header");
  await app.press("id:settings-sticky-header");
  await app.keyboard.press("escape");
  await app.waitFor("id:settings-sticky-header", { state: "gone" });
  await app.scroll("id:code-editor", 1000);
  await expectStays(() => !app.shows("id:sticky-header"), { app, what: "no sticky header" });
  await removeCopy(dir);
});
