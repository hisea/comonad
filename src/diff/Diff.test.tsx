import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { copyFixture, removeCopy, open, test, timed, expectWithinBudget, waitFor } from "../testing/testing";
import { lineFate } from "./diffAnnotations";
import { diffTexts } from "./nativeDiff";

// The headless engine cannot start processes (nsh 0.9.0): git's answers are
// stood in for, as in Changes.test.tsx, and the files are a copy of the
// fixture folder, so a test can change them on disk.

type Answer = { code?: number; stdout?: string; stderr?: string };

const STATUS = "status --porcelain=v2 -z --untracked-files=all -- .";
const H = "78981922613b2afb6025042ff6bd878ac1994e85";
const ZERO = "0000000000000000000000000000000000000000";

const modified = (p: string) => `1 .M N... 100644 100644 100644 ${H} ${H} ${p}\x00`;
const deleted = (p: string) => `1 D. N... 100644 000000 000000 ${H} ${ZERO} ${p}\x00`;
const untracked = (p: string) => `? ${p}\x00`;

/** main.rs at HEAD: its first line and the reader's name differ from the fixture's. */
const MAIN_BASE = `// A small Rust file.

fn greet(name: &str) -> String {
    format!("Hello, {name}!")
}

fn main() {
    let name = "world";
    println!("{}", greet(name));
    println!("{}", greet("agent"));
}
`;
const README_BASE = "# Sample\n\nA folder for the tests.\n";
const GONE_BASE = "fn gone() {}\n";

/** Answers for a blob at HEAD: its id, size and text. */
function blob(file: string, id: string, text: string): Record<string, Answer> {
  return {
    [`rev-parse --verify --quiet HEAD:./${file}`]: { stdout: `${id}\n` },
    [`cat-file -s ${id}`]: { stdout: `${new TextEncoder().encode(text).length}\n` },
    [`cat-file blob ${id}`]: { stdout: text },
  };
}

/** Stands in for git in `folder`: answers by the arguments after `git --no-optional-locks -C <folder>`. */
function fakeGit(folder: string, answers: Record<string, Answer>) {
  const run = (command: string, args: string[]) => {
    if (command !== "git" || args[0] !== "--no-optional-locks" || args[1] !== "-C" || args[2] !== folder) {
      throw Object.assign(new Error(`unexpected ${command} ${args.join(" ")}`), { code: "ERR_ACCESS_DENIED" });
    }
    const a = answers[args.slice(3).join(" ")] ?? { code: 1, stderr: "fatal: no answer" };
    return { code: a.code ?? 0, stdout: a.stdout ?? "", stderr: a.stderr ?? "" };
  };
  return { answers, run };
}

/** The fixture copied, with main.rs, README.md and a deleted file changed against HEAD, opened with the Changes panel. */
async function openChanged(name: string, more: { status?: string; answers?: Record<string, Answer> } = {}) {
  const dir = await copyFixture(name);
  const git = fakeGit(dir, {
    "rev-parse --show-prefix": { stdout: "\n" },
    [STATUS]: { stdout: modified("README.md") + deleted("src/gone.rs") + modified("src/main.rs") + (more.status ?? "") },
    ...blob("src/main.rs", "aaa1", MAIN_BASE),
    ...blob("README.md", "bbb1", README_BASE),
    ...blob("src/gone.rs", "ccc1", GONE_BASE),
    ...more.answers,
  });
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1400,
    height: 800,
    modules: {
      "comonad-native": { "Folders.pick": () => null, "Launch.args": () => [dir], "Launch.cwd": () => "/" },
      process: { run: git.run },
    },
  });
  await app.waitFor("id:file-tree");
  await app.press("id:toggle-changes");
  await app.waitFor("id:change:src/main.rs");
  return { app, dir, git };
}

type App = Awaited<ReturnType<typeof open>>;

const position = (app: App) => app.texts().find((t) => /^(Change \d+ of \d+|\d+ changes?|No changes)$/.test(t));

/** Each number the gutter should draw, with the code row it numbers. */
async function numberChecks(oldText: string, newText: string, layout: "unified" | "split") {
  const r = await diffTexts(oldText, newText);
  const oldLines = oldText.split("\n");
  const newLines = newText.split("\n");
  const out: { id: string; code: string | null }[] = [];
  if (layout === "unified") {
    for (let i = 0; i < r.newLines; i++) {
      const code = newLines[i] ? `text:${newLines[i]}` : null;
      out.push({ id: `id:diff-number:new:${i}`, code });
      if (lineFate(r.hunks, "new", i).kind === "kept") out.push({ id: `id:diff-number:old:${i}`, code });
    }
    for (const h of r.hunks) {
      for (let i = 0; i < h.oldLines; i++) {
        const line = h.oldStart + i;
        out.push({ id: `id:diff-number:removed:old:${line}`, code: `id:diff-removed-code:${line}` });
      }
    }
  } else {
    for (let i = 0; i < r.oldLines; i++) {
      out.push({ id: `id:diff-number:old:${i}`, code: oldLines[i] ? `id:diff-editor-old >> text:${oldLines[i]}` : null });
    }
    for (let i = 0; i < r.newLines; i++) {
      out.push({ id: `id:diff-number:new:${i}`, code: newLines[i] ? `id:diff-editor-new >> text:${newLines[i]}` : null });
    }
  }
  return out;
}

/**
 * Waits until every drawn number sits on its row and nothing moved since the
 * last look. Standing still is not enough: the gutter's offset is measured a
 * moment after the editors are laid out, later still on a busy machine, and
 * until then it stands still where it started.
 */
async function settled(app: App, checks: Awaited<ReturnType<typeof numberChecks>>): Promise<void> {
  let before = "";
  const look = async () => {
    await app.wait(50);
    const now = JSON.stringify(
      checks.map((c) => (app.shows(c.id) ? [app.layout(c.id)?.y, c.code ? app.layout(c.code)?.y : null] : null)),
    );
    const still = now === before;
    before = now;
    if (!still) return false;
    try {
      return expectGutterPlaced(app, checks) > 0;
    } catch {
      return false;
    }
  };
  try {
    await waitFor(look, { app, what: "the gutter settling on its rows" });
  } catch (e) {
    // Which number is off, and by how much, says more than the timeout.
    expectGutterPlaced(app, checks);
    throw e;
  }
}

/** Every drawn number sits on its row's top and no two numbers cover each other. */
function expectGutterPlaced(app: App, checks: Awaited<ReturnType<typeof numberChecks>>): number {
  const drawn: { id: string; x: number; y: number; width: number; height: number }[] = [];
  for (const check of checks) {
    if (!app.shows(check.id)) continue;
    const number = app.layout(check.id)!;
    if (check.code) {
      const code = app.layout(check.code);
      if (code) expect(Math.abs(number.y - code.y)).toBeLessThanOrEqual(1);
    }
    drawn.push({ id: check.id, x: number.x, y: number.y, width: number.width, height: number.height });
  }
  for (let i = 0; i < drawn.length; i++) {
    for (let j = i + 1; j < drawn.length; j++) {
      const a = drawn[i];
      const b = drawn[j];
      const overlap = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
      if (overlap) throw new Error(`numbers overlap: ${a.id} and ${b.id}`);
    }
  }
  return drawn.length;
}

test("a file pressed in the Changes panel shows its diff, unified by default and side by side on demand", async () => {
  const { app } = await openChanged("diff-show");
  await app.press("id:change:src/main.rs");
  await app.waitFor("id:diff-view");
  expect(app.shows("id:code-editor")).toBe(false);
  expect(app.texts()).toContain("src/main.rs");
  expect(app.texts()).toContain('    let name = "world";');
  expect(app.texts()).toContain('    let name = "reader";');
  await app.waitUntil(() => app.texts().includes("+2 −2"));
  expect(position(app)).toBe("2 changes");
  expect(app.texts()).toContain("3 / 3");

  expect(app.accessibility("id:diff-layout")?.label).toBe("Show side by side");
  await app.press("id:diff-layout");
  await app.waitUntil(() => app.accessibility("id:diff-layout")?.label === "Show unified");
  expect(app.texts()).toContain('    let name = "world";');
  expect(app.texts()).toContain('    let name = "reader";');
  // Not Markdown: no rendered view.
  expect(app.shows("id:diff-rendered")).toBe(false);
});

test("the keyboard goes through the changes and the files", async () => {
  const { app } = await openChanged("diff-keys");
  await app.press("id:change:src/main.rs");
  await app.waitUntil(() => position(app) === "2 changes");
  await app.keyboard.press("alt+down");
  await app.waitUntil(() => position(app) === "Change 1 of 2");
  await app.keyboard.press("alt+down");
  await app.waitUntil(() => position(app) === "Change 2 of 2");
  await app.keyboard.press("alt+up");
  await app.waitUntil(() => position(app) === "Change 1 of 2");

  // The previous file is a deleted one: all of it deleted, and nothing to open.
  await app.keyboard.press("alt+shift+up");
  await app.waitUntil(() => app.texts().includes("src/gone.rs"));
  await app.waitUntil(() => app.texts().includes("fn gone() {}"));
  expect(app.texts()).toContain("2 / 3");
  expect(app.shows("id:diff-open")).toBe(false);
  expect(app.accessibility("id:change:src/gone.rs")?.selected).toBe(true);
  await app.keyboard.press("alt+shift+down");
  await app.waitUntil(() => app.texts().includes("3 / 3"));
  // The last file: no next one.
  expect(app.accessibility("id:file-next")?.disabled).toBe(true);
});

test("Open in code opens the file in the code view at the change", async () => {
  const { app } = await openChanged("diff-open");
  await app.press("id:change:src/main.rs");
  await app.waitUntil(() => position(app) === "2 changes");
  await app.keyboard.press("alt+down");
  await app.keyboard.press("alt+down");
  await app.waitUntil(() => position(app) === "Change 2 of 2");
  await app.press("id:diff-open");
  await app.waitUntil(() => app.value("id:code-editor")?.includes('let name = "reader"') ?? false);
  expect(app.shows("id:diff-pane")).toBe(false);
  // The caret is on the change's line (7): find goes to the first match of "greet" after it, the second of three.
  await app.keyboard.press("mod+f");
  await app.type("id:find-input", "greet");
  await app.waitUntil(() => app.texts().includes("2 of 3"));
});

test("the diff follows the file and the base, and stays at the change it was at", async () => {
  const { app, dir, git } = await openChanged("diff-follow");
  await app.press("id:change:src/main.rs");
  await app.waitUntil(() => position(app) === "2 changes");
  await app.keyboard.press("alt+down");
  await app.keyboard.press("alt+down");
  await app.waitUntil(() => position(app) === "Change 2 of 2");

  // The file changes on disk: a line added between the two changes.
  const file = path.join(dir, "src", "main.rs");
  const text = (await fs.readFile(file, "utf8")) as string;
  await fs.writeFile(file, text.replace("fn main() {", "// Added by the agent.\nfn main() {"));
  await app.waitUntil(() => app.texts().includes("// Added by the agent."));
  await app.waitUntil(() => position(app) === "Change 3 of 3");
  expect(app.texts()).toContain("+3 −2");

  // The base changes (a commit): its main.rs has the first line as the file has it now.
  Object.assign(git.answers, blob("src/main.rs", "aaa2", MAIN_BASE.replace("// A small Rust file.", "// A small Rust file for Comonad's tests.")));
  await app.waitUntil(() => app.texts().includes("+2 −1"));
  await app.waitUntil(() => position(app) === "Change 2 of 2");
});

test("a refresh keeps the change scrolled to, not the one last gone to by keyboard", async () => {
  // Three changes of 40 lines each, far apart: the diff is taller than the view.
  const base = Array.from({ length: 400 }, (_, i) => `line ${i}`);
  const changed = base.map((l, i) => ((i >= 20 && i < 60) || (i >= 180 && i < 220) || (i >= 340 && i < 380) ? `${l} changed` : l));
  const { app, dir } = await openChanged("diff-scrolled", {
    status: modified("long.txt"),
    answers: blob("long.txt", "eee1", base.join("\n") + "\n"),
  });
  const file = path.join(dir, "long.txt");
  await fs.writeFile(file, changed.join("\n") + "\n");
  await app.press("id:change:long.txt");
  await app.waitUntil(() => position(app) === "3 changes");
  await app.keyboard.press("alt+down");
  await app.waitUntil(() => position(app) === "Change 1 of 3");

  // The reader scrolls down to the last change, then the file changes above the first one.
  await app.scroll("id:diff-view", 4000);
  await fs.writeFile(file, ["line 0 changed", ...changed.slice(1)].join("\n") + "\n");
  await app.waitUntil(() => position(app)?.endsWith("of 4") ?? false);
  // The change scrolled to (the third, or the second near it), not the first plus one.
  expect(["Change 3 of 4", "Change 4 of 4"]).toContain(position(app));
});

test("a byte order mark is not a change of the first line; one added or removed is noted", async () => {
  const BOM = "\uFEFF";
  const base = "first\nsecond\nthird\n";
  const { app, dir } = await openChanged("diff-bom", {
    status: modified("kept.txt") + modified("added.txt") + modified("removed.txt") + untracked("new.txt") + deleted("old.txt"),
    answers: {
      ...blob("old.txt", "fff4", BOM + base),
      ...blob("kept.txt", "fff1", BOM + base),
      ...blob("added.txt", "fff2", base),
      ...blob("removed.txt", "fff3", BOM + base),
    },
  });
  await fs.writeFile(path.join(dir, "kept.txt"), BOM + base.replace("third", "THIRD"));
  await fs.writeFile(path.join(dir, "added.txt"), BOM + base);
  await fs.writeFile(path.join(dir, "removed.txt"), base);
  await fs.writeFile(path.join(dir, "new.txt"), BOM + base);

  // Both have one: only the third line changed.
  await app.press("id:change:kept.txt");
  await app.waitUntil(() => app.texts().includes("+1 −1"));
  expect(app.texts()).toContain("first");
  expect(app.shows("id:diff-bom")).toBe(false);

  // One added: a note, not a change of the first line.
  await app.press("id:change:added.txt");
  await app.waitFor("text:Byte order mark added");
  await app.waitUntil(() => position(app) === "No changes");

  await app.press("id:change:removed.txt");
  await app.waitFor("text:Byte order mark removed");
  await app.waitUntil(() => position(app) === "No changes");

  // A file added or deleted with one: the note too.
  await app.press("id:change:new.txt");
  await app.waitFor("text:Byte order mark added");
  await app.waitUntil(() => app.texts().includes("+3 −0"));
  await app.press("id:change:old.txt");
  await app.waitFor("text:Byte order mark removed");
  await app.waitUntil(() => app.texts().includes("+0 −3"));
});

test("a binary file and a file too large show a note; a 10,000-line change shows", async () => {
  const lines = (n: number, word: string) => Array.from({ length: n }, (_, i) => `${word} ${i}`).join("\n") + "\n";
  const { app, dir } = await openChanged("diff-large", {
    status: untracked("data.bin") + untracked("huge.txt") + modified("big.txt"),
    answers: blob("big.txt", "ddd1", lines(10_000, "old")),
  });
  await fs.writeFile(path.join(dir, "data.bin"), new Uint8Array([0, 1, 2, 255]));
  await fs.writeFile(path.join(dir, "huge.txt"), lines(100_001, "x"));
  await fs.writeFile(path.join(dir, "big.txt"), lines(10_000, "new"));

  await app.press("id:change:data.bin");
  await app.waitFor("text:This file is not text: there is no diff to show.");
  expect(app.shows("id:diff-view")).toBe(false);

  await app.press("id:change:huge.txt");
  await app.waitFor("text:This file is too large to show as a diff.");

  // Opened once, not the best of several: opening this diff a second time runs
  // the app out of memory (a known problem of the diff view, not of this test).
  const opened = await timed(async () => {
    await app.press("id:change:big.txt");
    await app.waitUntil(() => app.texts().includes("+10000 −10000"));
  });
  expectWithinBudget("a 10,000-line diff opened", opened.ms, 5_000);
  await app.press("id:diff-layout");
  await app.waitUntil(() => app.accessibility("id:diff-layout")?.label === "Show unified");
});

test("a Markdown file's rendered view marks the changed blocks", async () => {
  const { app } = await openChanged("diff-markdown");
  await app.press("id:change:README.md");
  await app.waitFor("id:diff-view");
  await app.press("id:diff-rendered");
  await app.waitFor("id:diff-markdown");
  expect(app.shows("id:change-position")).toBe(false);
  expect(app.accessibility("id:md-block:2")?.label).toBe("Changed");
  expect(app.accessibility("id:md-block:0")?.label).not.toBe("Changed");
  expect(app.texts()).toContain("A fixture folder for the tests.");
  await app.press("id:diff-rendered");
  await app.waitFor("id:diff-markdown", { state: "gone" });
  expect(app.shows("id:change-position")).toBe(true);
});

/** A long file whose one change is at the top: its line 200, far below it, is collapsed in the diff. */
const LONG_BASE = Array.from({ length: 300 }, (_, i) => (i === 200 ? "fn needle() {}" : `// line ${i}`)).join("\n") + "\n";
const LONG_NEW = LONG_BASE.replace("// line 2\n", "// changed here\n");

const findCount = (app: App) => app.texts().find((t) => /^(No matches|Invalid regex|\d+ matches|\d+ of \d+)$/.test(t)) ?? "";

test("find in the diff: the new text by default, the old one on demand; a collapsed match is expanded and scrolled to", async () => {
  const { app, dir } = await openChanged("diff-find", {
    status: modified("src/long.rs"),
    answers: blob("src/long.rs", "ddd1", LONG_BASE),
  });
  await fs.writeFile(path.join(dir, "src", "long.rs"), LONG_NEW);
  await app.press("id:change:src/long.rs");
  await app.waitUntil(() => position(app) === "1 change");
  expect(app.texts()).not.toContain("fn needle() {}");

  await app.keyboard.press("mod+f");
  await app.type("id:find-input", "changed here");
  await app.waitUntil(() => findCount(app) === "1 of 1");
  // The old text has it not.
  await app.press("id:find-old");
  await app.waitUntil(() => findCount(app) === "No matches");
  expect(String(app.accessibility("id:find-old")?.pressed)).toBe("true");
  await app.press("id:find-old");
  await app.waitUntil(() => findCount(app) === "1 of 1");

  // Far below the change, in collapsed lines: they are shown, and the view goes there.
  await app.clear("id:find-input");
  await app.type("id:find-input", "needle");
  await app.waitUntil(() => findCount(app) === "1 of 1");
  await app.waitUntil(() => app.texts().includes("fn needle() {}"));
  expect(app.texts()).not.toContain("// changed here");
  // The view scrolled there: its new number is drawn beside it.
  await app.waitUntil(() => app.shows("id:diff-number:new:200"));
  expect(app.accessibility("id:diff-number:new:200")?.label).toBe("New line 201");

  // Next and previous go around; an invalid regex is a quiet note.
  await app.clear("id:find-input");
  await app.type("id:find-input", "line 29");
  await app.waitUntil(() => findCount(app) === "1 of 11");
  await app.keyboard.press("mod+shift+g");
  await app.waitUntil(() => findCount(app) === "11 of 11");
  await app.keyboard.press("mod+g");
  await app.waitUntil(() => findCount(app) === "1 of 11");
  await app.press("id:find-regex");
  await app.type("id:find-input", "(");
  await app.waitUntil(() => findCount(app) === "Invalid regex");

  await app.keyboard.press("escape");
  await app.waitFor("id:find-bar", { state: "gone" });
});

test("find in the diff keeps each occurrence's place on a line, not only the line", async () => {
  const { app, dir } = await openChanged("diff-find-same-line", {
    status: modified("same.txt"),
    answers: blob("same.txt", "ddd2", "foo\n"),
  });
  await fs.writeFile(path.join(dir, "same.txt"), "foo foo\n");
  await app.press("id:change:same.txt");
  await app.waitUntil(() => position(app) === "1 change");

  await app.keyboard.press("mod+f");
  await app.type("id:find-input", "foo");
  await app.waitUntil(() => findCount(app) === "1 of 2");
  const at = () => app.accessibility("id:diff-find-match")?.label ?? "";
  await app.waitUntil(() => at().includes("column 1"));

  // The second occurrence is another match, not the same line again.
  await app.keyboard.press("mod+g");
  await app.waitUntil(() => findCount(app) === "2 of 2");
  await app.waitUntil(() => at().includes("column 5"));
  await app.keyboard.press("mod+g");
  await app.waitUntil(() => findCount(app) === "1 of 2");
  await app.waitUntil(() => at().includes("column 1"));

  // A line selected in the diff fills the query with its text.
  await app.keyboard.press("escape");
  await app.waitFor("id:find-bar", { state: "gone" });
  await app.press("text:foo foo");
  await app.keyboard.press("mod+f");
  await app.waitUntil(() => app.value("id:find-input") === "foo foo");
  await removeCopy(dir);
});

test("side by side keeps its two editors scrolled together", async () => {
  const base = Array.from({ length: 200 }, (_, i) => `line ${i}`);
  const changed = base.map((line, i) => (i % 40 === 20 ? `${line} changed` : line));
  const { app, dir } = await openChanged("diff-sync", {
    status: modified("sync.txt"),
    answers: blob("sync.txt", "ddd8", base.join("\n") + "\n"),
  });
  await fs.writeFile(path.join(dir, "sync.txt"), changed.join("\n") + "\n");
  await app.press("id:change:sync.txt");
  await app.waitUntil(() => app.texts().includes("+5 −5"));
  await app.press("id:diff-layout");
  await app.waitUntil(() => app.accessibility("id:diff-layout")?.label === "Show unified");

  // Scrolling the old side moves the new side to the same row: both the old
  // line and the new changed line at 180 are on screen.
  await app.scroll("id:diff-editor-old", 3200);
  await app.waitUntil(() => app.texts().includes("line 180 changed"));
  expect(app.texts()).toContain("line 180");
  await removeCopy(dir);
});

test("a scroll on the other side right after a synced scroll still moves both", async () => {
  const base = Array.from({ length: 200 }, (_, i) => `line ${i}`);
  const changed = base.map((line, i) => (i % 40 === 20 ? `${line} changed` : line));
  const { app, dir } = await openChanged("diff-sync-back", {
    status: modified("back.txt"),
    answers: blob("back.txt", "ddd7", base.join("\n") + "\n"),
  });
  await fs.writeFile(path.join(dir, "back.txt"), changed.join("\n") + "\n");
  await app.press("id:change:back.txt");
  await app.waitUntil(() => app.texts().includes("+5 −5"));
  await app.press("id:diff-layout");
  await app.waitUntil(() => app.accessibility("id:diff-layout")?.label === "Show unified");

  // The old side scrolls, then the new side is scrolled back at once: that is
  // real input, not the echo of the first move, so the old side follows.
  await app.scroll("id:diff-editor-old", 3200);
  await app.scroll("id:diff-editor-new", -1600);
  await app.waitUntil(() => app.texts().includes("line 100 changed"));
  expect(app.texts()).toContain("line 100");
  await removeCopy(dir);
});

test("removed lines after the first use their own source line's token colors", async () => {
  const base = Array.from({ length: 30 }, (_, i) => `let line${i} = ${i};`);
  base[20] = 'let removed = "old_token";';
  const next = [...base];
  next[20] = 'let added = "new_token";';
  const { app, dir } = await openChanged("diff-removed-colors", {
    status: modified("src/tokens.rs"),
    answers: blob("src/tokens.rs", "ddd9", base.join("\n") + "\n"),
  });
  await fs.writeFile(path.join(dir, "src", "tokens.rs"), next.join("\n") + "\n");
  await app.press("id:change:src/tokens.rs");
  await app.waitUntil(() => app.texts().includes("+1 −1"));
  await app.wait(700);
  // The hunk starts at old line 20: its runs are keyed by that line, not by
  // the removed row's index within the hunk.
  const removed = app.spanStyle('id:diff-view >> text:old_token');
  const added = app.spanStyle('id:diff-view >> text:new_token');
  expect(removed.color).toBe(added.color);
  expect(removed.backgroundColor).toBeTruthy();
  await removeCopy(dir);
});

test("switching the color theme recolors an open diff", async () => {
  const { app, dir } = await openChanged("diff-theme");
  await app.press("id:change:src/main.rs");
  await app.waitUntil(() => app.texts().includes("+2 −2"));
  await app.wait(500);
  const token = "id:diff-view >> text:fn >> nth=0";
  const before = app.spanStyle(token).color;
  expect(before).toBeTruthy();

  await app.keyboard.press("mod+shift+p");
  await app.type("id:quick-input", "color theme");
  await app.waitFor("id:command:theme.color");
  await app.keyboard.press("enter");
  await app.waitFor("id:theme-palette");
  await app.keyboard.press("down");
  await app.keyboard.press("enter");
  await app.waitFor("id:theme-palette", { state: "gone" });
  await app.waitUntil(() => app.spanStyle(token).color !== before);
  expect(app.spanStyle(token).color).not.toBe(before);
  await removeCopy(dir);
});

test("unified numbering shows old and new columns on context, only new on added and only old on removed", async () => {
  const base = ["gone top", "line 1", "line 2", "line 3", "old middle", "line 5", "line 6", "line 7", "gone end"].join("\n") + "\n";
  const next = ["line 1", "line 2", "line 3", "new middle", "line 5", "line 6", "line 7", "added end"].join("\n") + "\n";
  const { app, dir } = await openChanged("diff-numbering", {
    status: modified("num.txt"),
    answers: blob("num.txt", "n1", base),
  });
  await fs.writeFile(path.join(dir, "num.txt"), next);
  await app.press("id:change:num.txt");
  await app.waitUntil(() => app.texts().includes("+2 −3"));
  await app.waitUntil(() => app.shows("id:diff-number:new:0"));

  // A context line after the removal at the top: old line 2 is new line 1.
  expect(app.accessibility("id:diff-number:old:0")?.label).toBe("Old line 2");
  expect(app.accessibility("id:diff-number:new:0")?.label).toBe("New line 1");
  // An added line has no old number.
  expect(app.accessibility("id:diff-number:new:3")?.label).toBe("New line 4");
  expect(app.shows("id:diff-number:old:3")).toBe(false);
  // A removed line has only its old number, at the top and at the end.
  expect(app.accessibility("id:diff-number:removed:old:0")?.label).toBe("Old line 1");
  expect(app.accessibility("id:diff-number:removed:old:8")?.label).toBe("Old line 9");
  expect(app.shows("id:diff-number:new:removed:0")).toBe(false);

  // The first character of removed, added and context rows starts at one x.
  const contextX = Math.round(app.layout("text:line 1")!.x);
  expect(Math.round(app.layout("id:diff-removed-code:0")!.x)).toBe(contextX);
  expect(Math.round(app.layout("text:new middle")!.x)).toBe(contextX);

  // Side by side keeps one number column per side, and their code columns line up too.
  await app.press("id:diff-layout");
  await app.waitUntil(() => app.accessibility("id:diff-layout")?.label === "Show unified");
  const oldContextX = Math.round(app.layout("id:diff-editor-old >> text:line 1")!.x);
  expect(Math.round(app.layout("id:diff-editor-old >> text:gone top")!.x)).toBe(oldContextX);
  const newContextX = Math.round(app.layout("id:diff-editor-new >> text:line 1")!.x);
  expect(Math.round(app.layout("id:diff-editor-new >> text:new middle")!.x)).toBe(newContextX);
  await removeCopy(dir);
});

test("a whole-file add numbers only new lines, and a whole-file delete only old ones", async () => {
  const { app, dir } = await openChanged("diff-whole-file", {
    status: untracked("added.txt") + deleted("gone.txt"),
    answers: blob("gone.txt", "g1", "one\ntwo\nthree\n"),
  });
  await fs.writeFile(path.join(dir, "added.txt"), "alpha\nbeta\ngamma\n");

  await app.press("id:change:added.txt");
  await app.waitUntil(() => app.texts().includes("+3 −0"));
  await app.waitUntil(() => app.shows("id:diff-number:new:0"));
  expect(app.accessibility("id:diff-number:new:0")?.label).toBe("New line 1");
  expect(app.accessibility("id:diff-number:new:2")?.label).toBe("New line 3");
  expect(app.shows("id:diff-number:old:0")).toBe(false);
  expect(app.shows("id:diff-number:removed:old:0")).toBe(false);

  await app.press("id:change:gone.txt");
  await app.waitUntil(() => app.texts().includes("+0 −3"));
  await app.waitUntil(() => app.shows("id:diff-number:removed:old:0"));
  expect(app.accessibility("id:diff-number:removed:old:0")?.label).toBe("Old line 1");
  expect(app.accessibility("id:diff-number:removed:old:2")?.label).toBe("Old line 3");
  expect(app.shows("id:diff-number:new:0")).toBe(false);
  await removeCopy(dir);
});

test("a collapsed region is a separator row with its count and range, expanded up, down or all", async () => {
  const base = Array.from({ length: 100 }, (_, i) => `line ${i}`);
  const next = base.map((line, i) => (i === 5 || i === 90 ? `changed ${i}` : line));
  const { app, dir } = await openChanged("diff-separators", {
    status: modified("long.txt"),
    answers: blob("long.txt", "s1", base.join("\n") + "\n"),
  });
  await fs.writeFile(path.join(dir, "long.txt"), next.join("\n") + "\n");
  await app.press("id:change:long.txt");
  await app.waitUntil(() => app.texts().includes("+2 −2"));
  await app.waitFor("text:⋯ 78 unchanged lines (10–87)");

  // Side by side draws the same full-width separator.
  await app.press("id:diff-layout");
  await app.waitUntil(() => app.accessibility("id:diff-layout")?.label === "Show unified");
  await app.waitFor("text:⋯ 78 unchanged lines (10–87)");
  await app.press("id:diff-layout");
  await app.waitUntil(() => app.accessibility("id:diff-layout")?.label === "Show side by side");

  // Expanding down shows the lines just above the next change.
  await app.press("id:diff-expand-down:1");
  await app.waitFor("text:⋯ 58 unchanged lines (10–67)");
  // Expanding up moves the separator down; the lines above it keep their numbers.
  await app.press("id:diff-expand-up:1");
  await app.waitFor("text:⋯ 38 unchanged lines (30–67)");
  await app.waitUntil(() => app.shows("id:diff-number:new:9"));
  expect(app.accessibility("id:diff-number:old:9")?.label).toBe("Old line 10");
  // Expand all shows the whole gap.
  await app.press("id:diff-expand-all:1");
  await app.waitFor("id:diff-separator:1", { state: "gone" });
  await removeCopy(dir);
});

const GUTTER_BASE = Array.from({ length: 240 }, (_, i) => `base line ${i}`);
const GUTTER_NEXT = [...GUTTER_BASE];
GUTTER_NEXT[0] = "edited at the top";
GUTTER_NEXT.splice(10, 3, ...Array.from({ length: 12 }, (_, i) => `replacement line ${i}`));
GUTTER_NEXT[80] = "one line changed";
GUTTER_NEXT.splice(150, 0, "inserted blank line", "", "after the blank line");

const gutterOld = GUTTER_BASE.join("\n");
const gutterNew = GUTTER_NEXT.join("\n");

test("every drawn number sits on its row and none covers another, at the top and scrolled, unified and split", async () => {
  const { app, dir } = await openChanged("diff-gutter", {
    status: modified("gutter.txt"),
    answers: blob("gutter.txt", "gut1", gutterOld),
  });
  await fs.writeFile(path.join(dir, "gutter.txt"), gutterNew);
  await app.press("id:change:gutter.txt");
  await app.waitFor("id:diff-number:new:0");

  const unified = await numberChecks(gutterOld, gutterNew, "unified");
  await settled(app, unified);
  expect(expectGutterPlaced(app, unified)).toBeGreaterThan(0);
  await app.scroll("id:diff-editor-new", 2400);
  // The first line has left the view: the scroll happened.
  await app.waitFor("id:diff-number:new:0", { state: "gone" });
  await settled(app, unified);
  expect(expectGutterPlaced(app, unified)).toBeGreaterThan(0);

  await app.press("id:diff-layout");
  await app.waitUntil(() => app.accessibility("id:diff-layout")?.label === "Show unified");
  const split = await numberChecks(gutterOld, gutterNew, "split");
  await app.waitFor("id:diff-number:old:0");
  await settled(app, split);
  expect(expectGutterPlaced(app, split)).toBeGreaterThan(0);
  await app.scroll("id:diff-editor-old", 2400);
  // Both sides went there, and stayed.
  await app.waitFor("id:diff-number:old:0", { state: "gone" });
  await app.waitFor("id:diff-number:new:0", { state: "gone" });
  await settled(app, split);
  expect(expectGutterPlaced(app, split)).toBeGreaterThan(0);
  await removeCopy(dir);
});

test("a 26,000-line diff with scattered changes opens within today's budget", async () => {
  const base = Array.from({ length: 26_000 }, (_, i) => `fn line_${i}() { let value = ${i}; }`);
  const changed = base.map((line, i) => (i % 100 === 7 ? line.replace("value =", "value2 =") : line));
  const { app, dir } = await openChanged("diff-big", {
    status: modified("src/big.rs"),
    answers: blob("src/big.rs", "ddd3", base.join("\n") + "\n"),
  });
  await fs.writeFile(path.join(dir, "src", "big.rs"), changed.join("\n") + "\n");
  // One run, not a best of several: a second open would find it already read.
  const { ms } = await timed(async () => {
    await app.press("id:change:src/big.rs");
    await app.waitUntil(() => app.texts().includes("+260 −260"));
  });
  // The old DiffView's 10,000-line case kept a 5 s budget; this is the
  // larger file the perf note asks for, still off the UI thread for its diff
  // and its colors.
  expectWithinBudget("a 26,000-line diff opened", ms, 5_000);
  await app.press("id:diff-layout");
  await app.waitUntil(() => app.accessibility("id:diff-layout")?.label === "Show unified");
  await removeCopy(dir);
});
