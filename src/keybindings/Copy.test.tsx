// Copy and paste everywhere: the Edit menu's standard items, and that a copy is
// the whole selection, also past what is drawn on screen.

import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { expectStays, expectWithinBudget, open, removeCopy, stopwatch, test, timed, WORK } from "../testing/testing";

type App = Awaited<ReturnType<typeof open>>;
type Item = { label?: string; role?: string; shortcut?: string; disabled?: boolean };

/** Line `i` of `text`. */
const line = (i: number, word = "line") => `${word} ${i}: 中文、かな、한글 😀👩‍💻 é`;

/** `count` lines with CJK text and emoji; line 7 is far wider than the window. */
function text(count: number): string {
  const lines = Array.from({ length: count }, (_, i) => line(i));
  lines[7] = `long ${"很长的一行 long 🚀 ".repeat(200)}end`;
  return lines.join("\n") + "\n";
}

async function start(name: string, files: Record<string, string>, git: Record<string, string> = {}, settings?: object, height = 700, native: Record<string, unknown> = {}, nsh: Record<string, () => unknown> = {}) {
  const root = path.join(WORK, `${name}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  const folder = path.join(root, "folder");
  const data = path.join(root, "data");
  await fs.mkdir(folder, { recursive: true });
  await fs.mkdir(data, { recursive: true });
  for (const [file, content] of Object.entries(files)) await fs.writeFile(path.join(folder, file), content);
  if (settings) await fs.writeFile(path.join(data, "settings.json"), JSON.stringify(settings) + "\n");
  const menu: { edit: Item[] } = { edit: [] };
  const app: App = await open("../App.tsx", {
    platform: "macos",
    width: 1200,
    height,
    modules: {
      "comonad-native": {
        "Folders.pick": () => null,
        "Launch.args": () => [folder],
        "Launch.cwd": () => "/",
        "Launch.storeDirForTests": () => `${data}/annotations`,
        ...native,
      },
      nsh,
      "nsh/desktop": {
        "Menu.setApplicationMenu": (menus: { label: string; submenu: Item[] }[]) => {
          menu.edit = menus.find((m) => m.label === "Edit")?.submenu ?? [];
        },
      },
      process: {
        run: (_: string, args: string[]) => {
          const stdout = git[args.slice(3).join(" ")];
          return { code: stdout === undefined ? 1 : 0, stdout: stdout ?? "", stderr: "" };
        },
      },
    },
  });
  await app.waitFor("id:file-tree");
  return { app, menu, folder, done: () => removeCopy(root) };
}

async function show(app: App, file: string): Promise<void> {
  await app.press(`text:${file}`);
}

async function copyAll(app: App): Promise<void> {
  await app.keyboard.press("mod+a");
  await app.keyboard.press("mod+c");
}

/** Waits for the clipboard, and says how far it is from `expected` instead of printing both. */
async function expectClipboard(app: App, expected: string): Promise<void> {
  await app.waitUntil(() => app.clipboard() === expected).catch(() => {
    const got = app.clipboard() ?? "";
    let at = 0;
    while (at < got.length && got[at] === expected[at]) at++;
    throw new Error(`clipboard has ${got.length} of ${expected.length} units, differing at ${at}: ${JSON.stringify(got.slice(at, at + 80))}`);
  });
}

const role = (edit: Item[], name: string) => edit.some((item) => item.role === name);
const named = (edit: Item[], label: string) => edit.find((item) => item.label === label);
const ROLES = ["undo", "redo", "cut", "copy", "paste", "selectAll"];

test("the Edit menu has the standard items, and the editor's own while the code has the keyboard", async () => {
  const { app, menu, done } = await start("copy-menu", { "a.ts": "const a = 1;\n" });
  try {
    // Nothing focused, so a field or selected text takes the keys.
    await app.waitUntil(() => ROLES.every((name) => role(menu.edit, name)));
    expect(named(menu.edit, "Copy")).toBeUndefined();

    // A role would go to the editor's hidden text view, which has no selection.
    await show(app, "a.ts");
    await app.press("id:code-editor >> text:const a = 1;");
    await app.waitUntil(() => named(menu.edit, "Copy")?.shortcut === "mod+c");
    expect(named(menu.edit, "Select All")?.shortcut).toBe("mod+a");
    expect(named(menu.edit, "Paste")?.shortcut).toBe("mod+v");
    expect(role(menu.edit, "copy")).toBe(false);

    // A field again.
    await app.keyboard.press("mod+p");
    await app.waitFor("id:quick-input");
    await app.waitUntil(() => ROLES.every((name) => role(menu.edit, name)));
  } finally {
    await done();
  }
});

const DIFF_BASE = text(400);
const DIFF_NEW = DIFF_BASE.replace("line 3:", "changed 3:").replace("line 390:", "changed 390:");
const DIFF_GIT = {
  "rev-parse --show-prefix": "\n",
  "status --porcelain=v2 -z --untracked-files=all -- .": `1 .M N... 100644 100644 100644 ${"7".repeat(40)} ${"7".repeat(40)} a.ts\x00`,
  "rev-parse --verify --quiet HEAD:./a.ts": "aaa1\n",
  "cat-file -s aaa1": `${new TextEncoder().encode(DIFF_BASE).length}\n`,
  "cat-file blob aaa1": DIFF_BASE,
};

test("a diff's editors copy everything selected, folded lines too, and have Copy in the menu", async () => {
  const { app, menu, done } = await start("copy-diff", { "a.ts": DIFF_NEW }, DIFF_GIT);
  try {
    await app.press("id:toggle-changes");
    await app.press("id:change:a.ts");
    await app.waitFor("id:diff-editor-new");
    await app.drag(`id:diff-editor-new >> text:${line(1)}`, { x: 30 });
    await app.waitUntil(() => named(menu.edit, "Copy")?.shortcut === "mod+c");
    expect(named(menu.edit, "Copy")?.disabled).toBe(false);
    expect(named(menu.edit, "Select All")?.shortcut).toBe("mod+a");
    // Read-only: cut and paste stay the platform's, which disables them.
    expect(role(menu.edit, "cut") && role(menu.edit, "paste")).toBe(true);

    await copyAll(app);
    await expectClipboard(app, DIFF_NEW);

    await app.press("id:diff-layout");
    await app.drag(`id:diff-editor-old >> text:${line(1)}`, { x: 30 });
    await copyAll(app);
    await expectClipboard(app, DIFF_BASE);
  } finally {
    await done();
  }
});

test("the code view copies a selection far longer than the screen exactly", async () => {
  const source = text(3000);
  const { app, done } = await start("copy-code", { "a.ts": source });
  try {
    await show(app, "a.ts");
    await app.press(`id:code-editor >> text:${line(0)}`);
    await copyAll(app);
    await expectClipboard(app, source);

    // From the top to the end by the keys, which scrolls.
    await app.keyboard.press("mod+up");
    await app.keyboard.press("mod+shift+down");
    await app.keyboard.press("mod+c");
    await expectClipboard(app, source);
  } finally {
    await done();
  }
});

test("the Markdown source copies everything, and the preview every block", async () => {
  const paragraphs = Array.from({ length: 300 }, (_, i) => `Paragraph ${i}: 中文 😀 text.`);
  const source = paragraphs.join("\n\n") + "\n";
  const { app, done } = await start("copy-markdown", { "note.md": source });
  try {
    await show(app, "note.md");
    // The preview is a virtualized list: only the first blocks are drawn.
    await app.drag("id:md-block:0", { x: 40 });
    expect(app.shows("text:Paragraph 299: 中文 😀 text.")).toBe(false);
    await copyAll(app);
    await expectClipboard(app, paragraphs.join("\n\n"));

    await app.press("id:view-source");
    await app.press("id:code-editor >> text:Paragraph 0: 中文 😀 text.");
    await copyAll(app);
    await expectClipboard(app, source);
  } finally {
    await done();
  }
});

test("a preview selection that is scrolled away from keeps the blocks between its ends", async () => {
  const paragraphs = Array.from({ length: 300 }, (_, i) => `Paragraph ${i}: 中文 😀 text.`);
  // The selection starts and ends inside formatted blocks, whose markers and tabs count.
  const blocks = ["- first **item** 中文\n- second item 😀\n  1. nested", "| a | b |\n|---|---|\n| one | two |", ...paragraphs];
  const { app, done } = await start("copy-scrolled", { "note.md": blocks.join("\n\n") + "\n" });
  try {
    await show(app, "note.md");
    await app.waitFor("id:md-block:0");
    // From the first block down over some more.
    await app.drag("text:first item 中文", { y: 300 });
    await app.keyboard.press("mod+c");
    await app.waitUntil(() => (app.clipboard() ?? "").includes("Paragraph 1:"));
    const selected = app.clipboard()!;
    expect(selected).toContain("• second item 😀\n1. nested\na\tb\n");
    expect(selected.startsWith("first")).toBe(false);
    // Scrolled by Find: a test scroll is a drag, which would select.
    await app.keyboard.press("mod+f");
    await app.waitFor("id:find-input");
    await app.type("id:find-input", "Paragraph 250:");
    await app.waitUntil(() => !app.shows("text:Paragraph 3: 中文 😀 text."));
    // Out of the find field, whose Copy is its own.
    await app.keyboard.press("escape");
    await app.keyboard.press("mod+c");
    await expectClipboard(app, selected);
  } finally {
    await done();
  }
});

test("while the preview has the keyboard the Edit menu's Select All and Copy are the app's", async () => {
  const paragraphs = Array.from({ length: 100 }, (_, i) => `Paragraph ${i}: 中文 😀 text.`);
  const { app, menu, done } = await start("copy-preview-menu", { "note.md": paragraphs.join("\n\n") + "\n" });
  try {
    await show(app, "note.md");
    await app.waitFor("id:md-block:0");
    await app.drag("id:md-block:0", { y: 60 });
    await app.waitUntil(() => named(menu.edit, "Select All") !== undefined);
    // A short selection's Copy stays the platform's, with its rich text.
    expect(role(menu.edit, "copy")).toBe(true);
    // Choosing them is checked on macOS (CopyMacos.test.tsx): a stand-in gets no callbacks.
    await app.keyboard.press("mod+a");
    await app.waitUntil(() => named(menu.edit, "Copy")?.shortcut === "mod+c");
    expect(named(menu.edit, "Select All")?.shortcut).toBe("mod+a");

    await app.keyboard.press("mod+p");
    await app.waitFor("id:quick-input");
    await app.waitUntil(() => ROLES.every((name) => role(menu.edit, name)));
  } finally {
    await done();
  }
});

test("a preview copy still being built is dropped for a newer selection or copy", async () => {
  const paragraphs = Array.from({ length: 300 }, (_, i) => `Paragraph ${i}: 中文 😀 text.`);
  // The builder answers when the test says, in the order the test says.
  const builds: ((text: string) => void)[] = [];
  const { app, done } = await start("copy-overlap", { "note.md": paragraphs.join("\n\n") + "\n" }, {}, undefined, 700, {
    "MarkdownCopy.text": () => new Promise<string>((resolve) => builds.push(resolve)),
  });
  try {
    await show(app, "note.md");
    await app.waitFor("id:md-block:0");
    await app.drag("id:md-block:0", { x: 40 });

    // Two copies of everything: the older one answers last and is ignored.
    await copyAll(app);
    await app.keyboard.press("mod+c");
    await app.waitUntil(() => builds.length === 2).catch(() => {
      throw new Error(`builds: ${builds.length}, clipboard ${JSON.stringify(app.clipboard()?.slice(0, 80))}`);
    });
    builds[1]("newer");
    await app.waitUntil(() => app.clipboard() === "newer");
    builds[0]("older");
    await expectStays(() => app.clipboard() === "newer", { ms: 200 });

    // A new selection, copied by the platform, while a copy is being built.
    await copyAll(app);
    await app.waitUntil(() => builds.length === 3);
    // Down from a block into the next ones.
    await app.drag("id:md-block:4", { y: 60 });
    await app.keyboard.press("mod+c");
    await app.waitUntil(() => app.clipboard() !== "newer");
    const selected = app.clipboard()!;
    builds[2]("stale");
    await expectStays(() => app.clipboard() === selected, { ms: 200 });
  } finally {
    await done();
  }
});

test("a pending preview copy never lands on a copy made elsewhere, or after the preview is left", async () => {
  const paragraphs = Array.from({ length: 300 }, (_, i) => `Paragraph ${i}: 中文 😀 text.`);
  const builds: ((text: string) => void)[] = [];
  // The system's change count, as another application's copy or a native menu moves it.
  let writes = 0;
  const { app, done } = await start("copy-elsewhere", { "note.md": paragraphs.join("\n\n") + "\n" }, {}, undefined, 700, {
    "MarkdownCopy.text": () => new Promise<string>((resolve) => builds.push(resolve)),
    "Pasteboard.changeCount": () => writes,
    // The native write, which checks the count itself; a headless run has no system clipboard of its own.
    "Pasteboard.write": (expected: number) => (expected === writes ? "unavailable" : "superseded"),
  });
  try {
    await show(app, "note.md");
    await app.waitFor("id:md-block:0");
    await app.drag("id:md-block:0", { x: 40 });
    await copyAll(app);
    await app.waitUntil(() => builds.length === 1);
    writes++;
    builds[0]("stale");
    await expectStays(() => app.clipboard() !== "stale", { app, ms: 200 });

    // Still wanted when nothing else wrote.
    await app.keyboard.press("mod+c");
    await app.waitUntil(() => builds.length === 2);
    builds[1]("wanted");
    await app.waitUntil(() => app.clipboard() === "wanted");

    // Another field has the keyboard: its copy need not be seen to drop this one.
    await app.keyboard.press("mod+c");
    await app.waitUntil(() => builds.length === 3);
    await app.keyboard.press("mod+p");
    await app.waitFor("id:quick-input");
    builds[2]("late");
    await expectStays(() => app.clipboard() === "wanted", { app, ms: 200 });
  } finally {
    await done();
  }
});

test("without a change count, a pending preview copy is dropped once the clipboard's text changed", async () => {
  const paragraphs = Array.from({ length: 300 }, (_, i) => `Paragraph ${i}: 中文 😀 text.`);
  const builds: ((text: string) => void)[] = [];
  // The system clipboard as Linux shows it: its text, which another application writes.
  let system = "before";
  let reads = 0;
  const { app, done } = await start("copy-no-count", { "note.md": paragraphs.join("\n\n") + "\n" }, {}, undefined, 700, {
    "MarkdownCopy.text": () => new Promise<string>((resolve) => builds.push(resolve)),
    "Pasteboard.changeCount": () => -1,
    "Pasteboard.write": () => "unavailable",
  }, {
    "Clipboard.readText": () => {
      reads++;
      return system;
    },
  });
  try {
    await show(app, "note.md");
    await app.waitFor("id:md-block:0");
    await app.drag("id:md-block:0", { x: 40 });
    await copyAll(app);
    await app.waitUntil(() => builds.length === 1 && reads === 1);
    system = "theirs";
    builds[0]("stale");
    await expectStays(() => app.clipboard() !== "stale", { app, ms: 200 });

    await app.keyboard.press("mod+c");
    await app.waitUntil(() => builds.length === 2 && reads === 3);
    builds[1]("wanted");
    await app.waitUntil(() => app.clipboard() === "wanted");
  } finally {
    await done();
  }
});

// Embedded notes, whole, by heading and by block, in the places a note can name them.
const EMBEDS: Record<string, string> = {
  "Emb.md": "---\ntitle: x\n---\n# Emb title\n\nFirst **para** [[Other]].\n\n- a\n- b\n\n## Sec\n\nSection text. ^blk\n\n> [!tip] Q\n> quoted\n\n## Next\n\n| c | d |\n|---|---|\n| 1 | 2 |\n\n```\ncode 中 😀\n```\n\nFoot.^[inline]\n",
  "Nest.md": "Nest start\n\n![[Self]]\n\nNest end\n",
  "Self.md": "Self text ![[Nest]] tail\n",
  "One.md": "Only line\n",
  "Empty.md": "",
  "doc.pdf": "x",
  "pic.png": "x",
  "note.md":
    [
      "Top paragraph.",
      "![[One]]",
      "Middle.",
      "![[Emb]]",
      "![[Emb#Sec]]",
      "![[Emb#^blk]]",
      "before ![[One]] after",
      "![[One]] ![[One]]",
      "![[Nest]]",
      "![[note]]",
      "![[Empty]]",
      "![[Emb#Nope]]",
      "- item ![[One]]\n- ![[One]]",
      "> ![[One]]",
      "> [!note] T\n> ![[One]]",
      "| h | i |\n|---|---|\n| ![[One]] | z |",
      "x ![[missing]] y",
      "file ![[doc.pdf]] and ![[pic.png]] end",
      "![[Emb#Sec|shown]]",
      "**bold ![[One]] bold** tail",
      "Para *em [link ![[One]] text](a.md) em* tail.",
      "# Head ![[One]] tail",
      "After the head.",
      "## ![[One]]",
      "Setext ![[Emb#Sec]] head\n===",
      "- # In list ![[One]]",
      "1. first\n2. ![[One]]\n3. third",
      "Last paragraph.",
    ].join("\n\n") + "\n",
};

test("a rebuilt preview copy has the embedded notes' text, as the platform's has", async () => {
  const { app, done } = await start("copy-embeds", EMBEDS, {}, undefined, 8000);
  try {
    await show(app, "note.md");
    // Every embedded note is read and drawn before the platform copies.
    await app.waitFor("text:Last paragraph.");
    await app.waitFor("text:Only line >> nth=13");
    await app.waitFor("text:code 中 😀");
    await app.drag("text:Top paragraph.", { x: 800, y: 7600 });
    await app.keyboard.press("mod+c");
    await app.waitUntil(() => (app.clipboard() ?? "").includes("Last paragraph"));
    const platform = app.clipboard()!;
    for (const piece of ["↪ \tOne\nOnly line", "Emb title", "code 中 😀", "This embed would contain itself."]) expect(platform).toContain(piece);

    await copyAll(app);
    await app.waitUntil(() => app.clipboard() !== platform);
    // The rebuilt copy is the platform's, with the start the drag left out.
    await expectClipboard(app, "Top paragraph.\n" + platform);
  } finally {
    await done();
  }
});

test("Vim yanks a whole selection to the clipboard and puts it back", async () => {
  const source = text(1000);
  const { app, folder, done } = await start("copy-vim", { "a.ts": source }, {}, { keymap: "vim", vimClipboard: true });
  try {
    await show(app, "a.ts");
    await app.press("id:toggle-edit");
    await app.press(`id:code-editor >> text:${line(0)}`);
    await app.waitFor("id:vim-status");
    // The platform key takes what Vim shows selected, the cursor character too.
    for (const key of ["g", "g", "0", "v", "l", "l", "mod+c"]) await app.keyboard.press(key);
    await expectClipboard(app, source.slice(0, 3));
    for (const key of ["escape", "g", "g", "shift+v", "shift+g", "y"]) await app.keyboard.press(key);
    await expectClipboard(app, source);
    for (const key of ["shift+g", "p"]) await app.keyboard.press(key);
    await app.waitUntil(() => app.value("id:code-editor") === source + source);
    // Only the buffer changed.
    expect(await fs.readFile(path.join(folder, "a.ts"), "utf8")).toBe(source);
  } finally {
    await done();
  }
});

test("copying a whole 26,000-line file does not stall", async () => {
  const source = text(26_000);
  const { app, done } = await start("copy-big", { "big.ts": source });
  try {
    await show(app, "big.ts");
    await app.press(`id:code-editor >> text:${line(0)}`);
    await app.keyboard.press("mod+a");
    const { ms } = await timed(async () => {
      await app.keyboard.press("mod+c");
      await app.waitUntil(() => app.clipboard()?.length === source.length);
    });
    console.log(`copy of ${source.length} units, 26,000 lines: ${ms.toFixed(1)} ms`);
    expectWithinBudget("copy 26,000 lines", ms, 150);
    await expectClipboard(app, source);
  } finally {
    await done();
  }
});

test("the preview copies a whole 26,000-line note from its blocks without stalling", async () => {
  const paragraphs = Array.from({ length: 13_000 }, (_, i) => `Paragraph ${i}: **中文** 😀 [text](a.md).`);
  const { app, done } = await start("copy-big-note", { "note.md": paragraphs.join("\n\n") + "\n" });
  try {
    await show(app, "note.md");
    await app.waitFor("id:md-block:0");
    await app.drag("id:md-block:0", { x: 40 });
    await app.keyboard.press("mod+a");
    const expected = paragraphs.map((_, i) => `Paragraph ${i}: 中文 😀 text.`).join("\n\n");
    const { ms } = await timed(async () => {
      await app.keyboard.press("mod+c");
      await app.waitUntil(() => app.clipboard()?.length === expected.length);
    });
    console.log(`preview copy of 13,000 blocks: ${ms.toFixed(1)} ms`);
    expectWithinBudget("preview copy 13,000 blocks", ms, 1500);
    await expectClipboard(app, expected);
  } finally {
    await done();
  }
});

// Every kind of block the preview draws, with syntax it hides.
const MIXED = [
  '---\ntitle: Front\ntags: [a, b]\ndone: true\nup: "[[Home|start]]"\n---',
  "# Heading **one**",
  "Para with *emph*, `code`, [link](a.md), [[Wiki|alias]], [[other#Part]], #tag, ==hl== and foot^[inline note]. %%hidden%% ^id1\nSecond line.  \nHard break.",
  "- bullet one\n- bullet two\n  - nested 中\n    - deeper 😀",
  "* [ ] todo\n* [x] done\n* [/] partial\n\n* loose item\n\n  its second paragraph",
  "3. third\n4. fourth",
  "> quoted line\n>\n> second quoted",
  "> [!tip] A title\n> Body of callout.\n> - item in callout",
  "> [!note]\n> Untitled body.",
  "> [!warning]- Folded\n> hidden body",
  "| h1 | h2 |\n|----|----|\n| a  | b  |\n| c 中 |    |",
  "| only |\n|------|\n| one  |\n| two  |",
  "```rust\nfn main() {}\n\n// end\n```",
  "---",
  "![alt text](missing.png)",
  "Math $x^2$ inline.",
  "$$\ny = 1\n$$",
  "<b>html</b> block",
  "Ref[^1] and [ref][r].",
  "[r]: a.md",
  "[^1]: The footnote.",
  "![[missing]]",
  "Text ![pic](missing.png) around an image.",
  "> | q1 | q2 |\n> |----|----|\n> | x  | y  |\n>\n> ```js\n> quoted();\n> ```\n>\n> 1. in quote\n> > deeper quote",
  "- item with code\n\n  ```sh\n  ls\n  ```\n\n  | n1 | n2 |\n  |----|----|\n  | 1  | 2  |",
  "<details open>\n<summary>Opened</summary>\n<p>Held inside.</p>\n</details>",
  "Line one<br>line two and a footnote^[second note].",
  "Last paragraph 😀.",
].join("\n\n");

test("a rebuilt preview copy of every kind of block is the platform's, character for character", async () => {
  const { app, done } = await start("copy-mixed", { "note.md": MIXED + "\n" }, {}, undefined, 6000);
  try {
    // The window is tall enough that every block is drawn: the platform copies it all itself.
    await show(app, "note.md");
    await app.waitFor("text:Last paragraph 😀.");
    // From the middle of the first word to past the last.
    await app.drag("text:PROPERTIES", { x: -600, y: 5500 });
    await app.keyboard.press("mod+c");
    await app.waitUntil(() => (app.clipboard() ?? "").includes("Last paragraph"));
    const platform = app.clipboard()!;
    for (const piece of ["• bullet one", "✓ done", "3. third", "h1\th2"]) expect(platform).toContain(piece);

    await copyAll(app);
    await app.waitUntil(() => app.clipboard() !== platform);
    // The rebuilt copy is the platform's, with the start the drag left out.
    const all = app.clipboard()!;
    const missed = all.length - platform.length;
    expect(all.startsWith("PROPERTIES\t▾\n")).toBe(true);
    await expectClipboard(app, "PROPERTIES".slice(0, missed) + platform);
  } finally {
    await done();
  }
});

test("a preview copy of 13,000 blocks leaves the UI thread only the asking for them", async () => {
  const paragraphs = Array.from({ length: 13_000 }, (_, i) => `Paragraph ${i}: **中文** 😀 [text](a.md).`);
  // The builder answers only at the end: what is timed is what the app does before it.
  let blocks = 0;
  let answer = (_: string) => {};
  // Stopped as the builder is asked: the key's own step waits for the app to settle.
  let lap = () => 0;
  let ms = 0;
  const { app, done } = await start("copy-responsive", { "note.md": paragraphs.join("\n\n") + "\n" }, {}, undefined, 700, {
    "MarkdownCopy.text": (_: string, first: number, last: number) => {
      blocks = last - first + 1;
      ms = lap();
      return new Promise<string>((resolve) => (answer = resolve));
    },
  });
  try {
    await show(app, "note.md");
    await app.waitFor("id:md-block:0");
    await app.drag("id:md-block:0", { y: 60 });
    await app.keyboard.press("mod+a");
    lap = stopwatch();
    await app.keyboard.press("mod+c");
    await app.waitUntil(() => blocks === paragraphs.length);
    console.log(`UI thread for a preview copy of 13,000 blocks: ${ms.toFixed(1)} ms`);
    expectWithinBudget("preview copy, UI thread", ms, 40);
    // With the copy still being built, the app answers.
    await app.keyboard.press("mod+p");
    await app.waitFor("id:quick-input");
    answer("");
  } finally {
    await done();
  }
});
