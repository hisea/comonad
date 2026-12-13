// Typing keeps every visible row colored: the colors of the rows that were not
// edited do not change, at any point between a keystroke and the new parse.

import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { afterInput, expectStays, removeCopy, WORK, open, test } from "../testing/testing";

type App = Awaited<ReturnType<typeof open>>;

// The text color of the Night theme: what a row without token colors is drawn in.
const PLAIN = "#e6e8ebff";

async function temp(name: string, files: Record<string, string>): Promise<string> {
  const dir = path.join(WORK, `${name}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  await fs.mkdir(dir, { recursive: true });
  for (const [file, text] of Object.entries(files)) await fs.writeFile(path.join(dir, file), text);
  return dir;
}

const number = (i: number) => String(i).padStart(5, "0");

const FILES = {
  "big.ts": () => Array.from({ length: 26_000 }, (_, i) => `const v${number(i)} = "s${number(i)}";`),
  "lib.rs": () => Array.from({ length: 26_000 }, (_, i) => `const V${number(i)}: &str = "s${number(i)}";`),
  "note.md": markdown,
};

/** A 260-line note: front matter, headings, block quotes, CJK text and long links. */
function markdown(): string[] {
  const lines = ["---", "title: Note", "tags: [a, b]", "---", ""];
  while (lines.length < 260) {
    const i = lines.length;
    switch (i % 5) {
      case 0:
        lines.push(`## h${number(i)} 标题`);
        break;
      case 1:
        lines.push(`> h${number(i)} 引用：**重要** 内容和一些中文文字。`);
        break;
      case 2:
        lines.push(`- [a long link](https://example.com/a/very/long/path/segment/${"x".repeat(80)}) \`h${number(i)}\``);
        break;
      case 3:
        lines.push(`### h${number(i)} \`code\``);
        break;
      default:
        lines.push("");
    }
  }
  return lines;
}

/** The rows whose first character has a color of its own: all of code, and a note's headings and quotes. */
function colored(file: string, i: number): boolean {
  return file !== "note.md" || (i > 4 && [0, 1, 3].includes(i % 5));
}

async function start(folder: string, data: string): Promise<App> {
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1100,
    height: 800,
    colorScheme: "dark",
    modules: {
      "comonad-native": {
        "Folders.pick": () => null,
        "Launch.args": () => [folder],
        "Launch.cwd": () => "/",
        "Launch.storeDirForTests": () => `${data}/annotations`,
      },
    },
  });
  await app.waitFor("id:file-tree");
  return app;
}

const row = (text: string) => `id:code-editor >> text:${text} >> nth=0`;

/** The color each of `rows` starts with. */
function colors(app: App, rows: readonly string[]): string[] {
  return rows.map((text) => app.spanStyle(row(text)).color);
}

for (const [file, vim] of [
  ["big.ts", false],
  ["big.ts", true],
  ["lib.rs", false],
  ["note.md", false],
  ["note.md", true],
] as const) {
  test(`typing in ${file}${vim ? " with vim" : ""} never leaves a row uncolored`, async () => {
    const lines = FILES[file]();
    const folder = await temp("typing", { [file]: lines.join("\n") + "\n" });
    const data = await temp("typing-data", {
      "settings.json": JSON.stringify({ keymap: vim ? "vim" : "vscode", vimClipboard: false, theme: "night", appearance: "dark" }) + "\n",
    });
    const app = await start(folder, data);
    try {
      await app.press(`text:${file}`);
      // A Markdown file opens rendered.
      if (file === "note.md") await app.press("id:view-source");
      await app.waitFor("id:code-editor");
      await app.press("id:toggle-edit");
      await app.waitUntil(() => app.accessibility("id:toggle-edit")?.pressed === "true");
      // The rows looked at are below the edited one, line 0.
      const rows = lines.slice(1, 30).filter((text, i) => colored(file, i + 1) && app.shows(`id:code-editor >> text:${text}`));
      expect(rows.length).toBeGreaterThan(8);
      await app.waitUntil(() => !colors(app, rows).includes(PLAIN));
      await afterInput(app, 300);
      const before = colors(app, rows);
      console.log(`${file}: colors ${[...new Set(before)].join(" ")}`);

      // Line 0: the start of a .ts or .rs file, the front matter fence of the note.
      await app.press(row(lines[0]));
      await afterInput(app);
      if (vim) await app.keyboard.press("shift+a");
      const value = () => app.value("id:code-editor") ?? "";
      const typed = value();
      const unchanged = () => colors(app, rows).every((color, i) => color === before[i]);
      const stays = (ms: number) => expectStays(unchanged, { app, ms, what: "the colors of the rows not edited" });
      const work: { layouts: number; textMeasures: number }[] = [];
      for (let key = 0; key < 10; key++) {
        const count = app.workCounts();
        await app.type("id:code-editor", "x");
        // Right after the key, while the new parse is waiting, and after it.
        expect(colors(app, rows)).toEqual(before);
        const after = app.workCounts();
        work.push({ layouts: after.layouts - count.layouts, textMeasures: after.textMeasures - count.textMeasures });
        await stays(key % 3 === 0 ? 0 : key % 3 === 1 ? 40 : 200);
      }
      expect(value().length).toBe(typed.length + 10);
      console.log(`${file}${vim ? " (vim)" : ""} per key: ${work.map((w) => `${w.layouts}/${w.textMeasures}`).join(" ")} layouts/measures`);
      // The edited row's text is measured again, not every row on screen.
      for (const w of work) expect(w.textMeasures).toBeLessThan(rows.length);

      // A new line moves the rows down with their colors.
      if (vim) await app.keyboard.press("escape");
      await app.keyboard.press(vim ? "shift+o" : "enter");
      expect(colors(app, rows)).toEqual(before);
      await stays(400);

      // Undone, the text is pushed back into the editor: still every row's own color.
      if (vim) {
        await app.keyboard.press("escape");
        await app.keyboard.press("u");
      } else await app.keyboard.press("mod+z");
      await stays(400);
    } finally {
      app.dispose();
      await removeCopy(folder);
      await removeCopy(data);
    }
  });
}
