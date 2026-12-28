// Copy and paste everywhere: the Edit menu's standard items, and that a copy is
// the whole selection, also past what is drawn on screen.

import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { expectWithinBudget, open, removeCopy, test, timed, WORK } from "../testing/testing";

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

async function start(name: string, files: Record<string, string>, git: Record<string, string> = {}, settings?: object) {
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
    height: 700,
    modules: {
      "comonad-native": {
        "Folders.pick": () => null,
        "Launch.args": () => [folder],
        "Launch.cwd": () => "/",
        "Launch.storeDirForTests": () => `${data}/annotations`,
      },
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
  const { app, done } = await start("copy-scrolled", { "note.md": paragraphs.join("\n\n") + "\n" });
  try {
    await show(app, "note.md");
    await app.waitFor("id:md-block:0");
    // From the first block down over some more.
    await app.drag("id:md-block:0", { y: 300 });
    await app.keyboard.press("mod+c");
    await app.waitUntil(() => (app.clipboard() ?? "").includes("Paragraph 4:"));
    const selected = app.clipboard()!;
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
