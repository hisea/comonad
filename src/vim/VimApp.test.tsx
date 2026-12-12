// Vim mode through the app: keys pressed on the code view, one at a time.

import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { removeCopy, WORK, open, test } from "../testing/testing";
import { parseKeys, PRINTABLE_KEYS } from "./keys";

type App = Awaited<ReturnType<typeof open>>;

const NAMED: Record<string, string> = {
  "<Esc>": "escape",
  "<CR>": "enter",
  "<BS>": "backspace",
  "<Tab>": "tab",
  "<Up>": "up",
  "<Down>": "down",
};
const STROKES = new Map(PRINTABLE_KEYS.map(([stroke, key]) => [key, stroke]));

/** Presses `keys` as a reader would; in insert mode printable keys type. */
async function keys(app: App, text: string): Promise<void> {
  for (const key of parseKeys(text)) {
    const insert = mode(app) === "INSERT";
    if (insert && key.length === 1) await app.type("id:code-editor", key);
    else {
      const control = /^<C-(.)>$/.exec(key);
      await app.keyboard.press(control ? `ctrl+${control[1]}` : (NAMED[key] ?? STROKES.get(key)!));
    }
    await app.wait(20);
  }
}

function mode(app: App): string {
  return app.shows("id:vim-mode") ? (app.accessibility("id:vim-mode")?.name ?? "") : "";
}

const editor = (app: App): string => app.value("id:code-editor") ?? "";

async function temp(name: string, files: Record<string, string>): Promise<string> {
  const dir = path.join(WORK, `${name}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  await fs.mkdir(dir, { recursive: true });
  for (const [file, text] of Object.entries(files)) await fs.writeFile(path.join(dir, file), text);
  return dir;
}

async function start(files: Record<string, string>, settings: Record<string, unknown> = {}) {
  const folder = await temp("vim-app", files);
  const data = await temp("vim-data", {
    "settings.json": JSON.stringify({ keymap: "vim", vimClipboard: false, ...settings }) + "\n",
  });
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1100,
    height: 800,
    colorScheme: "light",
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
  const done = async () => {
    await removeCopy(folder);
    await removeCopy(data);
  };
  return { app, folder, done };
}

/** Opens `file` with the code view focused. */
async function show(app: App, file: string, edit = true): Promise<void> {
  await app.press(`role:treeitem[${file}]`);
  await app.waitFor("id:code-editor");
  if (edit) {
    await app.press("id:toggle-edit");
    await app.waitUntil(() => app.accessibility("id:toggle-edit")?.pressed === "true");
  }
  await app.type("id:code-editor", "");
  await app.waitFor("id:vim-status");
  await app.wait(50);
  await keys(app, "gg0");
}

const TEXT = "alpha beta gamma\nsecond line\nthird line\n";

test("normal, insert, visual and the command line, with the mode shown", async () => {
  const { app, folder, done } = await start({ "a.txt": TEXT });
  try {
    await show(app, "a.txt");
    expect(mode(app)).toBe("NORMAL");
    await keys(app, "dw");
    await app.waitUntil(() => editor(app) === "beta gamma\nsecond line\nthird line\n");
    await keys(app, "u");
    await app.waitUntil(() => editor(app) === TEXT);
    await keys(app, "<C-r>");
    await app.waitUntil(() => editor(app).startsWith("beta"));

    await keys(app, "i");
    await app.waitUntil(() => mode(app) === "INSERT");
    await keys(app, "new <Esc>");
    await app.waitUntil(() => mode(app) === "NORMAL");
    expect(editor(app).split("\n")[0]).toBe("new beta gamma");
    // Everything typed is one step of undo, and `.` types it again.
    await keys(app, "j0.");
    await app.waitUntil(() => editor(app).split("\n")[1] === "new second line");
    await keys(app, "u");
    await app.waitUntil(() => editor(app).split("\n")[1] === "second line");
    await keys(app, "u");
    await app.waitUntil(() => editor(app).split("\n")[0] === "beta gamma");

    await keys(app, "v");
    await app.waitUntil(() => mode(app) === "VISUAL");
    await keys(app, "<Esc>Vjd");
    await app.waitUntil(() => editor(app) === "third line\n");
    await keys(app, "u");
    await app.waitUntil(() => editor(app).split("\n").length === 4);

    await keys(app, ":%s/line/row/g");
    expect((app.accessibility("id:vim-line")?.name ?? "")).toContain(":%s/line/row/g");
    await keys(app, "<CR>");
    await app.waitUntil(() => editor(app).includes("third row"));

    // Nothing reaches the disk until :w.
    expect(await fs.readFile(`${folder}/a.txt`, "utf8")).toBe(TEXT);
    await keys(app, ":w<CR>");
    await app.waitUntil(() => app.shows("id:vim-status"));
    for (let i = 0; i < 100 && (await fs.readFile(`${folder}/a.txt`, "utf8")) === TEXT; i++) await app.wait(20);
    expect(await fs.readFile(`${folder}/a.txt`, "utf8")).toBe(editor(app));
  } finally {
    await done();
  }
});

test("a read-only view takes motions and yanks and refuses edits", async () => {
  const { app, done } = await start({ "a.txt": TEXT });
  try {
    await show(app, "a.txt", false);
    await keys(app, "dd");
    await app.waitUntil(() => app.shows("id:vim-message"));
    expect((app.accessibility("id:vim-message")?.name ?? "")).toBe("This view is read-only");
    expect(editor(app)).toBe(TEXT);
    await keys(app, "jyy");
    await keys(app, "i");
    expect(mode(app)).toBe("NORMAL");
    expect(editor(app)).toBe(TEXT);
  } finally {
    await done();
  }
});

test(":q refuses unsaved edits and :q! drops them; :e opens a file", async () => {
  const { app, done } = await start({ "a.txt": TEXT, "b.txt": "other\n" });
  try {
    await show(app, "a.txt");
    await keys(app, "x:q<CR>");
    await app.waitUntil(() => app.shows("id:vim-message"));
    expect((app.accessibility("id:vim-message")?.name ?? "")).toContain("No write since last change");
    await keys(app, ":e b.txt<CR>");
    await app.waitUntil(() => editor(app) === "other\n");
    await app.waitUntil(() => mode(app) === "NORMAL");
    await app.wait(100);
    await keys(app, ":q<CR>");
    await app.waitFor("id:code-editor", { state: "gone" });
    await show(app, "a.txt", false);
    expect(editor(app).startsWith("lpha")).toBe(true);
    await keys(app, ":q!<CR>");
    await app.waitFor("id:code-editor", { state: "gone" });
  } finally {
    await done();
  }
});

test("with the VS Code keymap there is no vim", async () => {
  const { app, done } = await start({ "a.txt": TEXT }, { keymap: "vscode" });
  try {
    await app.press("text:a.txt");
    await app.waitFor("id:code-editor");
    await app.type("id:code-editor", "");
    await app.wait(100);
    expect(app.shows("id:vim-status")).toBe(false);
  } finally {
    await done();
  }
});
