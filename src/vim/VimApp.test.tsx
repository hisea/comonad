// Vim mode through the app: keys pressed on the code view, one at a time.

import { expect } from "nsh/test";
import { GitRepo } from "comonad-native";
import fs from "fs/promises";
import path from "path";
import { afterInput, expectStays, open, removeCopy, test, waitFor, WORK } from "../testing/testing";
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
    await afterInput(app, 20);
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

async function start(
  files: Record<string, string>,
  settings: Record<string, unknown> = {},
  bindings: unknown[] = [],
  native: Record<string, () => unknown> = {},
) {
  const folder = await temp("vim-app", files);
  const data = await temp("vim-data", {
    "settings.json": JSON.stringify({ keymap: "vim", vimClipboard: false, ...settings }) + "\n",
    "keybindings.json": JSON.stringify(bindings) + "\n",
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
        ...native,
      },
    },
  });
  await app.waitFor("id:file-tree");
  const done = async () => {
    await removeCopy(folder);
    await removeCopy(data);
  };
  return { app, folder, data, done };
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
  await afterInput(app, 50);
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
    await waitFor(async () => (await fs.readFile(`${folder}/a.txt`, "utf8")) !== TEXT, { app, what: ":w writing the file" });
    expect(await fs.readFile(`${folder}/a.txt`, "utf8")).toBe(editor(app));
  } finally {
    await done();
  }
});

const pressed = (app: App): boolean => app.accessibility("id:toggle-edit")?.pressed === "true";
const message = (app: App): string => (app.shows("id:vim-message") ? (app.accessibility("id:vim-message")?.name ?? "") : "");

/** Turns editing off with the pencil, the code view focused again after. */
async function pencilOff(app: App): Promise<void> {
  await app.press("id:toggle-edit");
  await app.waitUntil(() => !pressed(app));
  await app.type("id:code-editor", "");
  await afterInput(app, 50);
}

test("in a file not being edited, reading commands leave editing off", async () => {
  const { app, done } = await start({ "a.txt": TEXT });
  try {
    await show(app, "a.txt", false);
    await keys(app, "wjyy/third<CR>ggVj<Esc>zazR:2<CR>:y<CR>:set rnu<CR>:set nornu<CR>:noh<CR>");
    await keys(app, ":normal jj<CR>:g/line/normal yy<CR>");
    expect(pressed(app)).toBe(false);
    expect(mode(app)).toBe("NORMAL");
    expect(editor(app)).toBe(TEXT);
    // With nothing to write, :w says so and leaves editing off.
    await keys(app, ":w<CR>");
    await app.waitUntil(() => message(app) === "Written");
    expect(pressed(app)).toBe(false);
  } finally {
    await done();
  }
});

test("a command that changes the text turns editing on and loses no key", async () => {
  const rows: [keys: string, typed: string, after: string][] = [
    ["i", "new ", "new alpha beta gamma\nsecond line\nthird line\n"],
    ["a", "new ", "anew lpha beta gamma\nsecond line\nthird line\n"],
    ["o", "new", "alpha beta gamma\nnew\nsecond line\nthird line\n"],
    ["x", "", "lpha beta gamma\nsecond line\nthird line\n"],
    ["dd", "", "second line\nthird line\n"],
    ["yyp", "", "alpha beta gamma\nalpha beta gamma\nsecond line\nthird line\n"],
    ["R", "ONE", "ONEha beta gamma\nsecond line\nthird line\n"],
    [":%s/line/row/<CR>", "", "alpha beta gamma\nsecond row\nthird row\n"],
    [":g/second/d<CR>", "", "alpha beta gamma\nthird line\n"],
  ];
  const { app, folder, done } = await start(Object.fromEntries(rows.map((_, i) => [`f${i}.txt`, TEXT])));
  try {
    for (const [i, [command, typed, after]] of rows.entries()) {
      await show(app, `f${i}.txt`, false);
      expect(pressed(app)).toBe(false);
      await keys(app, command);
      // Typed at once, without waiting for the mode to show. In replace mode
      // the keys are vim's; in insert mode the editor takes the text.
      if (command === "R") await keys(app, typed);
      else if (typed) await app.type("id:code-editor", typed);
      await app.waitUntil(() => editor(app) === after);
      await app.waitUntil(() => pressed(app));
      await app.waitFor("id:status:unsaved");
      if (typed) {
        expect(mode(app)).toBe(command === "R" ? "REPLACE" : "INSERT");
        await keys(app, "<Esc>");
        await app.waitUntil(() => mode(app) === "NORMAL");
        // Escape leaves insert mode, not editing.
        expect(pressed(app)).toBe(true);
      }
    }
    // Nothing is saved until asked.
    expect(await fs.readFile(path.join(folder, "f0.txt"), "utf8")).toBe(TEXT);
  } finally {
    await done();
  }
});

test("dot repeat and undo turn editing on again", async () => {
  const { app, done } = await start({ "a.txt": TEXT });
  try {
    await show(app, "a.txt", false);
    await keys(app, "x");
    await app.waitUntil(() => editor(app).startsWith("lpha"));
    await pencilOff(app);
    await keys(app, ".");
    await app.waitUntil(() => editor(app).startsWith("pha"));
    expect(pressed(app)).toBe(true);
    await pencilOff(app);
    await keys(app, "u");
    await app.waitUntil(() => editor(app).startsWith("lpha"));
    expect(pressed(app)).toBe(true);
  } finally {
    await done();
  }
});

test("turning editing off puts vim back in Normal, and the edits stay", async () => {
  const { app, folder, done } = await start({ "a.txt": TEXT });
  try {
    await show(app, "a.txt", false);
    // A count is not typed again into a file that stopped being editable.
    await keys(app, "3i");
    await app.waitUntil(() => mode(app) === "INSERT");
    await keys(app, "-");
    await app.press("id:toggle-edit");
    await app.waitUntil(() => mode(app) === "NORMAL" && !pressed(app));
    await afterInput(app, 50);
    expect(editor(app)).toBe(`-${TEXT}`);

    // The Edit key does the same, from Replace.
    await app.type("id:code-editor", "");
    await keys(app, "R");
    await app.waitUntil(() => mode(app) === "REPLACE");
    await app.keyboard.press("mod+shift+e");
    await app.waitUntil(() => mode(app) === "NORMAL" && !pressed(app));

    // A selection is left too.
    await app.type("id:code-editor", "");
    await app.press("id:toggle-edit");
    await app.type("id:code-editor", "");
    await keys(app, "v");
    await app.waitUntil(() => mode(app) === "VISUAL");
    await pencilOff(app);
    await app.waitUntil(() => mode(app) === "NORMAL");

    // :w writes what was edited, editing on or off, and turns nothing on.
    await keys(app, ":w<CR>");
    await waitFor(async () => (await fs.readFile(path.join(folder, "a.txt"), "utf8")) === `-${TEXT}`, { app, what: ":w writing the file" });
    expect(pressed(app)).toBe(false);
    // The button is the pencil alone, with no words that a narrow pane would cut.
    expect(app.shows("text:Stop editing")).toBe(false);
  } finally {
    await done();
  }
});

test("a file without write permission is not unlocked, and the reason is said", async () => {
  const { app, done } = await start({ "a.txt": TEXT }, {}, [], { "Files.writable": () => false });
  try {
    await show(app, "a.txt", false);
    await keys(app, "yy");
    for (const command of ["i", "a", "o", "x", "dd", "p", ".", ":%s/a/b/<CR>"]) {
      await keys(app, "gg");
      await app.waitUntil(() => message(app) === "");
      await keys(app, command);
      await app.waitUntil(() => message(app) === "editing is off: no write permission");
      expect(mode(app)).toBe("NORMAL");
      expect(pressed(app)).toBe(false);
      expect(editor(app)).toBe(TEXT);
    }
  } finally {
    await done();
  }
});

test("the pencil does not let vim change a file without write permission", async () => {
  const { app, done } = await start({ "a.txt": TEXT }, {}, [], { "Files.writable": () => false });
  try {
    await show(app, "a.txt");
    await keys(app, "yy");
    for (const command of ["i", "x", "dd", "p", ":%s/a/b/<CR>"]) {
      await keys(app, "gg");
      await app.waitUntil(() => message(app) === "");
      await keys(app, command);
      await app.waitUntil(() => message(app) === "no write permission");
      expect(mode(app)).toBe("NORMAL");
      expect(editor(app)).toBe(TEXT);
    }
  } finally {
    await done();
  }
});

test("the pencil pressed on and off while permission is asked keeps editing off", async () => {
  let answer: ((writable: boolean) => void) | null = null;
  const { app, done } = await start({ "a.txt": TEXT }, {}, [], {
    "Files.writable": () => new Promise<boolean>((resolve) => (answer = resolve)),
  });
  try {
    await show(app, "a.txt", false);
    await keys(app, "x");
    await app.waitUntil(() => answer !== null);
    await app.press("id:toggle-edit");
    await app.waitUntil(() => pressed(app));
    await app.press("id:toggle-edit");
    await app.waitUntil(() => !pressed(app));
    answer!(true);
    await expectStays(() => !pressed(app) && editor(app) === TEXT && mode(app) === "NORMAL", { app, what: "editing staying off" });
  } finally {
    await done();
  }
});

test("a branch refuses every change, says why and stays in Normal", async () => {
  const root = path.join(WORK, `vim-branch-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  await fs.mkdir(root, { recursive: true });
  await GitRepo.fixture(root);
  const data = await temp("vim-data", { "settings.json": '{"keymap":"vim","vimClipboard":false}\n' });
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1200,
    height: 800,
    modules: {
      "comonad-native": {
        "Folders.pick": () => null,
        "Launch.args": () => [root],
        "Launch.cwd": () => "/",
        "Launch.storeDirForTests": () => `${data}/annotations`,
      },
      process: { run: () => ({ code: 1, stdout: "", stderr: "" }) },
    },
  });
  try {
    await app.waitFor("id:file-tree");
    await app.press("id:location-pill");
    await app.press("id:location-branch:agent");
    await app.waitFor("id:branch-banner");
    await app.press("id:file-tree >> text:src");
    await app.press("id:file-tree >> text:main.txt");
    const text = "main\nagent\n";
    await app.waitUntil(() => editor(app) === text);
    await app.type("id:code-editor", "");
    await app.waitFor("id:vim-status");
    await afterInput(app, 50);
    await keys(app, "ggyy");
    const why = /^editing is off: at [0-9a-f]{4,}$/;
    // Each command after a motion, which clears the last message.
    for (const command of ["i", "a", "o", "x", "dd", "p", "R", "cw", ">>", "u", ".", ":%s/a/b/<CR>", ":d<CR>", ":w<CR>", ":wq<CR>"]) {
      await keys(app, "gg");
      await app.waitUntil(() => message(app) === "");
      await keys(app, command);
      await app.waitUntil(() => why.test(message(app)));
      expect(mode(app)).toBe("NORMAL");
      expect(editor(app)).toBe(text);
    }
    expect(app.shows("id:toggle-edit")).toBe(false);
  } finally {
    await removeCopy(root);
    await removeCopy(data);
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
    await afterInput(app);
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
    await expectStays(() => !app.shows("id:vim-status"), { app, what: "no vim status line" });
  } finally {
    await done();
  }
});

const RUST = "struct S {\n    a: u32,\n}\n\nfn add(a: u32, b: u32) -> u32 {\n    let x = a + b;\n    x\n}\n";

test("the tree-sitter text objects: function, class and argument", async () => {
  const { app, done } = await start({ "a.rs": RUST });
  try {
    await show(app, "a.rs");
    await keys(app, "5Gfb");
    await keys(app, "daa");
    await app.waitUntil(() => editor(app).includes("fn add(a: u32) -> u32 {"));
    await keys(app, "u6Gdif");
    await app.waitUntil(() => editor(app).includes("-> u32 {\n}\n"));
    await keys(app, "uggjdic");
    await app.waitUntil(() => editor(app).startsWith("struct S {\n}\n"));
    await keys(app, "u6Gdaf");
    await app.waitUntil(() => !editor(app).includes("fn add"));
    await keys(app, "uggdac");
    await app.waitUntil(() => editor(app).startsWith("\nfn add"));
  } finally {
    await done();
  }
});

test("a Markdown file's source takes vim keys, and o does not double its list marker", async () => {
  const { app, done } = await start({ "n.md": "- one" });
  try {
    await app.press("role:treeitem[n.md]");
    await app.press("id:view-source");
    await app.press("id:toggle-edit");
    await app.type("id:code-editor", "");
    await app.waitFor("id:vim-status");
    await keys(app, "ggA<CR>");
    await app.waitUntil(() => editor(app) === "- one\n- ");
    await keys(app, "new<Esc>");
    await app.waitUntil(() => editor(app) === "- one\n- new");
    await keys(app, "yyp");
    await app.waitUntil(() => editor(app) === "- one\n- new\n- new");
  } finally {
    await done();
  }
});

test(":set changes the gutter and wrapping", async () => {
  const { app, done } = await start({ "a.txt": TEXT });
  try {
    await show(app, "a.txt");
    expect(app.shows("id:vim-gutter")).toBe(false);
    await keys(app, "j:set rnu<CR>");
    await app.waitFor("id:vim-gutter");
    await app.waitFor("id:vim-number:1");
    expect(app.accessibility("id:vim-number:0")?.name).toBe("1");
    expect(app.accessibility("id:vim-number:1")?.name).toBe("2");
    await keys(app, "j");
    await app.waitUntil(() => app.accessibility("id:vim-number:0")?.name === "2");
    await keys(app, ":set nornu nonu<CR>");
    await app.waitFor("id:vim-gutter", { state: "gone" });
    await keys(app, ":set nu<CR>");
  } finally {
    await done();
  }
});

test("the unnamed register is the clipboard unless the setting is off", async () => {
  const { app, done } = await start({ "a.txt": TEXT }, { vimClipboard: true });
  try {
    await show(app, "a.txt", false);
    await keys(app, "yy");
    await app.waitUntil(() => app.clipboard() === "alpha beta gamma\n");
  } finally {
    await done();
  }
});

test("Ctrl+O and Ctrl+I go back and forward over jumps", async () => {
  const long = Array.from({ length: 200 }, (_, i) => `line ${i + 1}`).join("\n") + "\n";
  const { app, done } = await start({ "long.txt": long });
  try {
    await show(app, "long.txt");
    await keys(app, "150G");
    await keys(app, "yy");
    await keys(app, "<C-o>");
    await afterInput(app);
    await keys(app, "x");
    await app.waitUntil(() => editor(app).startsWith("ine 1\n"));
    await keys(app, "u<C-i>");
    await afterInput(app);
    await keys(app, "x");
    await app.waitUntil(() => editor(app).includes("\nine 150\n"));
  } finally {
    await done();
  }
});

test("keybindings.json remaps vim keys by mode: jk leaves insert mode", async () => {
  const { app, done } = await start({ "a.txt": TEXT }, {}, [
    { key: "j k", command: "vim.escape", when: "vim.mode == insert" },
    { key: "shift+h", command: "vim.remap", args: { keys: "^" }, when: "vim.mode == normal" },
  ]);
  try {
    await show(app, "a.txt");
    await keys(app, "i");
    await app.waitUntil(() => mode(app) === "INSERT");
    await app.keyboard.press("j");
    await afterInput(app, 30);
    await app.keyboard.press("k");
    await app.waitUntil(() => mode(app) === "NORMAL");
    expect(editor(app)).toBe(TEXT);
    // A "j" alone is typed, and stays.
    await keys(app, "i");
    await app.keyboard.press("j");
    await afterInput(app, 30);
    await keys(app, "x<Esc>");
    await app.waitUntil(() => mode(app) === "NORMAL");
    expect(editor(app).startsWith("jxalpha")).toBe(true);
    // H is remapped to ^ in normal mode.
    await keys(app, "$Hx");
    await app.waitUntil(() => editor(app).startsWith("xalpha"));
  } finally {
    await done();
  }
});

test("in the real editor: block insert, more cursors with gl, replace mode and Ctrl+W", async () => {
  const { app, done } = await start({ "a.txt": "one x\ntwo x\nsix x\n" });
  try {
    await show(app, "a.txt");
    await keys(app, "<C-v>jjI- <Esc>");
    await app.waitUntil(() => editor(app) === "- one x\n- two x\n- six x\n");
    await keys(app, "u");
    await app.waitUntil(() => editor(app) === "one x\ntwo x\nsix x\n");
    await keys(app, "gg$gl");
    await app.waitUntil(() => mode(app) === "VISUAL");
    await keys(app, "cyy<Esc>");
    await app.waitUntil(() => editor(app) === "one yy\ntwo yy\nsix x\n");
    await keys(app, "u<Esc>gg0R");
    await app.waitUntil(() => mode(app) === "REPLACE");
    await keys(app, "ONE<Esc>");
    await app.waitUntil(() => editor(app).startsWith("ONE x\n"));
    await keys(app, "A two<C-w><Esc>");
    await app.waitUntil(() => editor(app).startsWith("ONE x \n"));
  } finally {
    await done();
  }
});

test("n takes the find bar's query, and Ctrl+[ leaves insert mode", async () => {
  const { app, done } = await start({ "a.txt": TEXT });
  try {
    await show(app, "a.txt");
    await app.keyboard.press("mod+f");
    await app.waitFor("id:find-input");
    await app.type("id:find-input", "line");
    await afterInput(app);
    // Back in the text with the bar still open: n looks for its query.
    await app.type("id:code-editor", "");
    await afterInput(app);
    await keys(app, "<Esc>gg0nx");
    await app.waitUntil(() => editor(app).includes("\nsecond ine"));
    await app.keyboard.press("escape");
    await keys(app, "u/third<CR>");
    await app.keyboard.press("mod+f");
    await app.waitFor("id:find-input");
    await app.waitUntil(() => app.value("id:find-input") === "third");
    await app.keyboard.press("escape");
    await app.type("id:code-editor", "");
    await afterInput(app);
    await keys(app, "<Esc>");
    await keys(app, "i");
    await app.waitUntil(() => mode(app) === "INSERT");
    await app.keyboard.press("ctrl+[");
    await app.waitUntil(() => mode(app) === "NORMAL");
  } finally {
    await done();
  }
});

test("a diff takes motions and yank and refuses edits", async () => {
  const folder = await temp("vim-diff", { "a.txt": "alpha\nbeta changed\ngamma\n" });
  const data = await temp("vim-data", { "settings.json": '{"keymap":"vim","vimClipboard":true}\n' });
  const base = "alpha\nbeta\ngamma\n";
  const answers: Record<string, string> = {
    "rev-parse --show-prefix": "\n",
    "status --porcelain=v2 -z --untracked-files=all -- .": `1 .M N... 100644 100644 100644 ${"7".repeat(40)} ${"7".repeat(40)} a.txt\x00`,
    "rev-parse --verify --quiet HEAD:./a.txt": "aaa1\n",
    "cat-file -s aaa1": `${base.length}\n`,
    "cat-file blob aaa1": base,
  };
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1400,
    height: 800,
    modules: {
      "comonad-native": {
        "Folders.pick": () => null,
        "Launch.args": () => [folder],
        "Launch.cwd": () => "/",
        "Launch.storeDirForTests": () => `${data}/annotations`,
      },
      process: {
        run: (_: string, args: string[]) => {
          const stdout = answers[args.slice(3).join(" ")];
          return { code: stdout === undefined ? 1 : 0, stdout: stdout ?? "", stderr: "" };
        },
      },
    },
  });
  try {
    await app.waitFor("id:file-tree");
    await app.press("id:toggle-changes");
    await app.press("id:change:a.txt");
    await app.waitFor("id:diff-editor-new");
    await app.type("id:diff-editor-new", "");
    await app.waitFor("id:vim-status");
    await afterInput(app);
    await keys(app, "ggjyy");
    await app.waitUntil(() => app.clipboard() === "beta changed\n");
    await keys(app, "dd");
    await app.waitUntil(() => app.shows("id:vim-message"));
    expect(app.accessibility("id:vim-message")?.name).toBe("This view is read-only");
    // Nothing is written from a diff, and :wq and :x leave it open.
    for (const command of [":w<CR>", ":wq<CR>", ":x<CR>"]) {
      await keys(app, "gg");
      await keys(app, command);
      await app.waitUntil(() => app.accessibility("id:vim-message")?.name === "This view is read-only");
      expect(app.shows("id:diff-editor-new")).toBe(true);
    }
  } finally {
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("vim works on the text read again after the file changes on disk", async () => {
  const { app, folder, done } = await start({ "a.txt": TEXT });
  try {
    await show(app, "a.txt");
    await fs.writeFile(path.join(folder, "a.txt"), "one\ntwo words here\nthree\nfour");
    await app.waitUntil(() => editor(app) === "one\ntwo words here\nthree\nfour");
    await afterInput(app);
    await keys(app, "jdw");
    await app.waitUntil(() => editor(app) === "one\nwords here\nthree\nfour");
    // The new text has no final newline: its last line is one of its lines.
    await keys(app, "Gdd");
    await app.waitUntil(() => editor(app) === "one\nwords here\nthree");
  } finally {
    await done();
  }
});

/** Writes `text` over a file with unsaved edits and takes it, the code view focused again. */
async function takeDisk(app: App, folder: string, file: string, text: string): Promise<void> {
  app.onDialog(() => "Take disk version");
  await fs.writeFile(path.join(folder, file), text);
  await app.waitFor("id:take-disk");
  await app.press("id:take-disk");
  await app.waitUntil(() => editor(app) === text);
  await app.type("id:code-editor", "");
  await afterInput(app);
}

// The old text has no final newline and the disk's has one: the empty line
// after it must not count as one of the text's.
const OLD = "one\ntwo\nthree";
const DISK = "alpha\nbeta\ngamma\n";
const KEPT = "ne\ntwo\nTHREE\nfour\n";

for (const [enter, shown] of [["i", "INSERT"], ["R", "REPLACE"], ["v", "VISUAL"]]) {
  test(`after Take disk version in ${shown} mode, G and dd reach the last line of the new text`, async () => {
    const { app, folder, done } = await start({ "a.txt": OLD });
    try {
      await show(app, "a.txt");
      await keys(app, "x");
      await app.waitUntil(() => editor(app) === "ne\ntwo\nthree");
      await keys(app, enter);
      await app.waitUntil(() => mode(app) === shown);
      await takeDisk(app, folder, "a.txt", DISK);
      await keys(app, "<Esc>");
      await app.waitUntil(() => mode(app) === "NORMAL");
      await keys(app, "Gdd");
      await app.waitUntil(() => editor(app) === "alpha\nbeta\n");
      // Past the last line is the last line.
      await keys(app, "10jx");
      await app.waitUntil(() => editor(app) === "alpha\neta\n");
    } finally {
      await done();
    }
  });
}

test("a linewise visual selection and a pending operator act on the text taken from disk", async () => {
  const { app, folder, done } = await start({ "a.txt": OLD, "b.txt": OLD });
  try {
    await show(app, "a.txt");
    await keys(app, "xjd");
    await takeDisk(app, folder, "a.txt", KEPT);
    await keys(app, "G");
    await app.waitUntil(() => editor(app) === "ne\n");
    await show(app, "b.txt");
    await keys(app, "xjV");
    await takeDisk(app, folder, "b.txt", KEPT);
    await keys(app, "Gd");
    await app.waitUntil(() => editor(app) === "ne\n");
  } finally {
    await done();
  }
});

test("a final newline typed or undone in the editor is not a line of its own", async () => {
  const { app, done } = await start({ "a.txt": "one\ntwo" });
  try {
    await show(app, "a.txt");
    await keys(app, "GA<CR>");
    await app.waitUntil(() => editor(app) === "one\ntwo\n");
    await keys(app, "<Esc>Gdd");
    await app.waitUntil(() => editor(app) === "one\n");
    // Back without the newline: the last line is the last line again.
    await keys(app, "uu");
    await app.waitUntil(() => editor(app) === "one\ntwo");
    await keys(app, "Gdd");
    await app.waitUntil(() => editor(app) === "one");
  } finally {
    await done();
  }
});

test(":normal Go<Esc>Gdd on a file without a final newline deletes the last real line", async () => {
  const { app, done } = await start({ "a.txt": "one\ntwo" });
  try {
    await show(app, "a.txt");
    await keys(app, ":normal Go<lt>Esc>Gdd<CR>");
    await app.waitUntil(() => editor(app) === "one\n");
    await keys(app, "Gx");
    await app.waitUntil(() => editor(app) === "ne\n");
  } finally {
    await done();
  }
});
