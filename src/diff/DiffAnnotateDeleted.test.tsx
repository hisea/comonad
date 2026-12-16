import { Anchors } from "comonad-native";
import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { anchor } from "../annotations/anchor";
import { createRemovedComment } from "../annotations/model";
import { copyFixture, removeCopy, open, test, expectStays, expectWithinBudget, median, stopwatch, waitFor } from "../testing/testing";
import { ZOOM_LEVELS } from "../app/zoom";

// Comments on the removed lines of a file deleted since a commit: the new side
// of the diff is empty. Saving one once hung the window and filled the memory.
// The lines are the long rows of a Markdown table. Git's answers are stood in
// for, as in Diff.test.tsx.

type Answer = { code?: number; stdout?: string; stderr?: string };

const STATUS = "status --porcelain=v2 -z --untracked-files=all -- .";
const HEAD = "1111111111111111111111111111111111111111";
const PREVIOUS = "2222222222222222222222222222222222222222";
const BLOB = "3333333333333333333333333333333333333333";
const H = "78981922613b2afb6025042ff6bd878ac1994e85";
const ZERO = "0000000000000000000000000000000000000000";
const FILE = "docs/milestones.md";

/** How often the app may look for the annotations again around one save: a loop would pass it at once. */
const ANCHORINGS_BOUND = 8;

/** A milestones table of `rows` rows, each about 500 characters. */
function table(rows: number): string {
  return [
    "# Milestones",
    "",
    "| Milestone | Status | Notes |",
    "| --- | --- | --- |",
    ...Array.from({ length: rows }, (_, i) => `| M${i} | done | ${"the notes of this milestone go on and on; ".repeat(12)}(${i}) |`),
    "",
  ].join("\n");
}

/** git's answers for the table's blob at `rev`. */
function blob(rev: string, text: string): Record<string, Answer> {
  return {
    [`rev-parse --verify --quiet ${rev}:./${FILE}`]: { stdout: `${BLOB}\n` },
    [`cat-file -s ${BLOB}`]: { stdout: `${new TextEncoder().encode(text).length}\n` },
    [`cat-file blob ${BLOB}`]: { stdout: text },
  };
}

/** The table deleted: by the last commit, or in the working tree alone. */
function answers(where: "commit" | "worktree", text: string): Record<string, Answer> {
  const common = { "rev-parse --show-prefix": { stdout: "\n" } };
  if (where === "worktree") {
    return { ...common, [STATUS]: { stdout: `1 D. N... 100644 000000 000000 ${H} ${ZERO} ${FILE}\x00` }, ...blob("HEAD", text) };
  }
  return {
    ...common,
    [STATUS]: { stdout: "" },
    "for-each-ref --format=%(HEAD)%(refname) refs/heads refs/remotes": { stdout: "*refs/heads/main\n" },
    "log -n 20 --format=%H%x1f%h%x1f%s": {
      stdout: `${HEAD}\x1f1111111\x1fDrop the milestones\n${PREVIOUS}\x1f2222222\x1fAdd the milestones\n`,
    },
    "rev-parse --verify --quiet HEAD~1^{commit}": { stdout: `${PREVIOUS}\n` },
    [`diff --name-status -z -M ${PREVIOUS} -- .`]: { stdout: `D\x00${FILE}\x00` },
    "ls-files --others --exclude-standard --full-name -z -- .": { stdout: "" },
    ...blob(PREVIOUS, text),
  };
}

type App = Awaited<ReturnType<typeof open>>;

/** How many searches of a text one anchoring may make here: its context is 64 characters at most. */
const SEARCHES_BOUND = 1000;

/**
 * The hang was a loop in `anchor`, which Save calls on the UI thread: a test
 * that only presses Save would hang with it and grow until the machine ran out
 * of memory, its time budget never reached. So the same anchoring runs here
 * first, with `indexOf` throwing past `SEARCHES_BOUND`, which ends such a loop
 * and what it collects, and the app is not opened.
 */
function expectAnchoringEnds(): void {
  const made = createRemovedComment({
    path: FILE,
    text: "",
    at: { line: 0, column: 0 },
    removed: "| M0 |\n",
    comment: "why?",
    id: "bound",
    now: new Date(0),
  });
  for (const text of ["", table(1)]) anchor(made, counted(text));
}

/** `text`, its `indexOf` throwing once called more than `SEARCHES_BOUND` times. */
function counted(text: string): string {
  let searches = 0;
  const indexOf = (needle: string, from?: number) => {
    if (++searches > SEARCHES_BOUND) throw new Error(`anchoring searched more than ${SEARCHES_BOUND} times: it loops`);
    return text.indexOf(needle, from);
  };
  // A String object: the built-in prototype's own `indexOf` is read-only here.
  return Object.defineProperty(new String(text), "indexOf", { value: indexOf }) as unknown as string;
}

/** How often the app anchored annotations: what an effect that fed itself would keep doing. */
let anchorings = 0;

/** The fixture without the table, opened on the table's diff. */
async function openDeleted(name: string, where: "commit" | "worktree", zoom: number, rows = 40): Promise<{ app: App; dir: string }> {
  expectAnchoringEnds();
  const dir = await copyFixture(name);
  const all = answers(where, table(rows));
  const run = (command: string, args: string[]) => {
    if (command !== "git" || args[0] !== "--no-optional-locks" || args[1] !== "-C" || args[2] !== dir) {
      throw Object.assign(new Error(`unexpected ${command} ${args.join(" ")}`), { code: "ERR_ACCESS_DENIED" });
    }
    const a = all[args.slice(3).join(" ")] ?? { code: 1, stderr: "fatal: no answer" };
    return { code: a.code ?? 0, stdout: a.stdout ?? "", stderr: a.stderr ?? "" };
  };
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1400,
    height: 900,
    storage: { zoom: String(zoom) },
    modules: {
      "comonad-native": {
        "Folders.pick": () => null,
        "Launch.args": () => [dir],
        "Launch.cwd": () => "/",
        "Anchors.anchorAll": (...args: Parameters<typeof Anchors.anchorAll>) => {
          anchorings++;
          return Anchors.anchorAll(...args);
        },
      },
      process: { run },
    },
  });
  await app.waitFor("id:file-tree");
  await app.press("id:toggle-changes");
  if (where === "commit") {
    await app.press("id:base-toggle");
    await app.press("id:base:last");
  }
  await app.press(`id:change:${FILE}`);
  await app.waitFor("id:diff-removed-code:4");
  return { app, dir };
}

function box(app: App, selector: string) {
  const layout = app.layout(selector);
  if (!layout) throw new Error(`not laid out: ${selector}`);
  return layout;
}

/** The whole form shows, its Save row inside its border, and `next` starts under it. */
function expectWholeForm(app: App, next?: string): void {
  const form = box(app, "id:annotation-form");
  for (const id of ["id:annotation-save", "id:annotation-cancel"]) {
    const button = box(app, id);
    expect(button.clipped).toBe(false);
    // The border and the padding are under the Save row, and no more.
    const under = form.y + form.height - (button.y + button.height);
    expect(under).toBeGreaterThanOrEqual(8.5);
    expect(under).toBeLessThan(14);
  }
  if (next) expect(box(app, next).y).toBeGreaterThanOrEqual(form.y + form.height);
}

/** A comment on removed line 4, its intent chosen and its text typed. */
async function writeComment(app: App, text: string): Promise<void> {
  await app.press("id:diff-removed-code:4");
  await app.press("id:annotate-comment");
  await app.waitFor("id:annotation-form");
  await app.press("id:annotation-intent:question");
  await app.type("id:annotation-input", text);
}

/** The comment is saved: the form closed, the card there, under line 4. */
async function expectSaved(app: App, text: string): Promise<void> {
  await app.waitFor("id:annotation-form", { state: "gone" });
  await app.waitFor(`text:${text}`);
  expect(box(app, `text:${text}`).y).toBeGreaterThan(box(app, "id:diff-removed-code:4").y);
  expect(app.texts()).toContain("Question on removed code");
}

/** Another file opens by Quick Open, then another from the tree: the window takes navigation. */
async function expectNavigates(app: App): Promise<void> {
  await app.keyboard.press("mod+p");
  await app.waitFor("id:quick-input");
  await app.type("id:quick-input", "main.rs");
  await app.waitFor("id:quick:src/main.rs");
  await app.keyboard.press("enter");
  await app.waitUntil(() => app.value("id:code-editor")?.includes("fn main()") ?? false);
  await app.press("text:README.md");
  await app.waitUntil(() => app.value("id:code-editor")?.includes("fn main()") !== true);
}

for (const where of ["commit", "worktree"] as const) {
  for (const zoom of [1, 1.5]) {
    for (const how of ["click", "key"] as const) {
      const name = `a comment on the removed lines of a file deleted in the ${where}, saved by ${how} at zoom ${zoom}`;
      test(name, async () => {
        const { app, dir } = await openDeleted(`deleted-${where}-${how}`, where, zoom);
        const text = "why is this?";
        await writeComment(app, text);
        expectWholeForm(app, "id:diff-removed-code:5");
        anchorings = 0;

        const elapsed = stopwatch();
        if (how === "click") await app.press("id:annotation-save");
        else await app.keyboard.press("mod+enter");
        await expectSaved(app, text);
        expectWithinBudget(name, elapsed(), 1000);

        // Nothing goes on after the save: the form stays closed, and the annotations
        // are not looked for again and again.
        await expectStays(() => !app.shows("id:annotation-form") && anchorings <= ANCHORINGS_BOUND, { app, ms: 1500 });
        expect(anchorings).toBeGreaterThan(0);

        await expectNavigates(app);
        await removeCopy(dir);
      });
    }
  }
}

// Reported: after commenting on a deleted file's removed lines, the window went
// away, the app stayed running, and Quit did nothing. The first of these states
// is reproduced by closing the window: the app stayed, with no window, until it
// was made to quit with its last one. A Quit that does nothing did not
// reproduce, headless or on macOS, so the Quit tests are not regression tests:
// they passed before too, and keep the report's steps covered.
for (const how of ["saved", "left open"] as const) {
  const commented = async (name: string) => {
    const opened = await openDeleted(name, "commit", 1);
    await writeComment(opened.app, "why is this?");
    if (how === "saved") {
      await opened.app.press("id:annotation-save");
      await expectSaved(opened.app, "why is this?");
    }
    return opened;
  };

  test(`no app is left without a window after a comment on a deleted file's removed lines is ${how}`, async () => {
    const { app, dir } = await commented(`deleted-close-${how.replace(" ", "-")}`);
    await app.window("main").pressClose();
    await app.waitUntil(() => app.windowIds().length === 0);
    await app.waitUntil(() => app.quit());
    await removeCopy(dir);
  });

  test(`Quit ends the app with a comment on a deleted file's removed lines ${how}`, async () => {
    const { app, dir } = await commented(`deleted-quit-${how.replace(" ", "-")}`);
    await app.quitRequest();
    await app.waitUntil(() => app.quit());
    expect(app.dialogs()).toEqual([]);
    await removeCopy(dir);
  });
}

test("with the form open on a deleted file's diff, Quick Open and the file tree still switch files", async () => {
  const { app, dir } = await openDeleted("deleted-open-form", "commit", 1);
  await writeComment(app, "why is this?");
  await expectNavigates(app);
  await removeCopy(dir);
});

test("the whole form of a comment on removed code shows at every zoom step", async () => {
  const { app, dir } = await openDeleted("deleted-zoom", "commit", ZOOM_LEVELS[0]);
  await writeComment(app, "why is this?");
  for (const level of ZOOM_LEVELS) {
    if (level !== ZOOM_LEVELS[0]) await app.keyboard.press("mod+=");
    await app.waitUntil(() => box(app, "id:annotation-form").height > 0);
    expectWholeForm(app, "id:diff-removed-code:5");
    expect(app.value("id:annotation-input")).toBe("why is this?");
  }
  await app.press("id:annotation-save");
  await app.waitFor("id:annotation-form", { state: "gone" });

  // The form that edits it too.
  await app.press("id:edit:1");
  await app.waitFor("id:annotation-form");
  expectWholeForm(app, "id:diff-removed-code:5");
  await removeCopy(dir);
});

test("in the code view the whole form shows: a comment, an edit and an insertion, zoomed in", async () => {
  const dir = await copyFixture("form-code");
  const lines = Array.from({ length: 30 }, (_, i) => `line ${i}`);
  await fs.writeFile(path.join(dir, "long.txt"), lines.join("\n") + "\n");
  for (const zoom of [1, 2]) {
    const app = await open("../App.tsx", {
      platform: "macos",
      width: 1400,
      height: 900,
      storage: { zoom: String(zoom) },
      modules: {
        "comonad-native": { "Folders.pick": () => null, "Launch.args": () => [dir], "Launch.cwd": () => "/" },
      },
    });
    await app.press("text:long.txt");
    await app.waitFor("text:line 0");
    await app.press("text:line 0");
    await app.keyboard.press("mod+up");
    await app.keyboard.press("home");
    await app.keyboard.press("shift+end");
    for (const action of ["comment", "insertion"]) {
      await app.press(`id:annotate-${action}`);
      await app.waitFor("id:annotation-form");
      expectWholeForm(app, "text:line 1");
      await app.type("id:annotation-input", `a ${action}`);
      await app.press("id:annotation-save");
      await app.waitFor("id:annotation-form", { state: "gone" });
      if (action === "comment") {
        await app.press("id:edit:1");
        await app.waitFor("id:annotation-form");
        expectWholeForm(app, "text:line 1");
        await app.press("id:annotation-cancel");
        await app.press("text:line 0");
        await app.keyboard.press("mod+up");
        await app.keyboard.press("home");
        await app.keyboard.press("shift+end");
      }
    }
    app.dispose();
  }
  await removeCopy(dir);
});

test("an insertion into an empty file is saved, and the window goes on", async () => {
  const dir = await copyFixture("form-empty");
  await fs.writeFile(path.join(dir, "empty.txt"), "");
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1400,
    height: 900,
    modules: {
      "comonad-native": { "Folders.pick": () => null, "Launch.args": () => [dir], "Launch.cwd": () => "/" },
    },
  });
  await app.press("text:empty.txt");
  await app.waitFor("id:code-editor");
  await app.keyboard.press("mod+alt+i");
  await app.waitFor("id:annotation-form");
  await app.type("id:annotation-input", "a first line");
  await app.press("id:annotation-save");
  await app.waitFor("id:annotation-form", { state: "gone" });
  await app.press("text:README.md");
  await app.waitUntil(() => app.value("id:code-editor")?.length !== 0);
  await removeCopy(dir);
});

test("typing and saving a comment stay quick in a deleted table of 1,000 long rows", async () => {
  const { app, dir } = await openDeleted("deleted-long", "commit", 1, 1000);
  // Until the colors have arrived the rows are drawn again, and a press on one can be lost.
  await waitFor(
    async () => {
      await app.press("id:diff-removed-code:4");
      return app.shows("id:annotate-comment");
    },
    { app, every: 200, what: "the Comment action on a removed line" },
  );
  await app.press("id:annotate-comment");
  await app.waitFor("id:annotation-form");

  const keys: number[] = [];
  for (let i = 0; i < 12; i++) {
    const elapsed = stopwatch();
    await app.type("id:annotation-input", `why is this? ${i}`);
    if (i >= 3) keys.push(elapsed());
  }
  expectWithinBudget("a keystroke in the form over 1,000 long removed rows", median(keys), 16);

  const elapsed = stopwatch();
  await app.press("id:annotation-save");
  await app.waitFor("id:annotation-form", { state: "gone" });
  await app.waitFor("id:edit:1");
  expectWithinBudget("saving a comment over 1,000 long removed rows", elapsed(), 500);
  await removeCopy(dir);
});
