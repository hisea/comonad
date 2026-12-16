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


for (const how of ["saved", "draft"] as const) {
  for (const close of [false, true]) {
    test(`probe ${how} close=${close}`, async () => {
      const { app, dir } = await openDeleted(`probe-${how}-${close}`, "commit", 1);
      await writeComment(app, "why is this?");
      if (how === "saved") {
        await app.press("id:annotation-save");
        await expectSaved(app, "why is this?");
      }
      if (close) await app.window("main").pressClose();
      else await app.quitRequest();
      await app.wait(1500);
      console.log(how, close, "quit", app.quit(), JSON.stringify(app.dialogs()), JSON.stringify(app.window("main").state()));
      if (close) { await app.quitRequest(); await app.wait(500); console.log("after", app.quit()); }
      await removeCopy(dir);
    });
  }
}
