import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { markHunks, markLabel } from "../diff/gutterMarks";
import { copyFixture, expectStays, open, removeCopy, test } from "../testing/testing";

// git's answers are stood in for (the headless engine cannot start processes):
// the base's blobs are served from a table a test can change.

const PREFIX = "rev-parse --show-prefix";
const STATUS = "status --porcelain=v2 -z --untracked-files=all -- .";

const line = (n: number) => `line ${n}`;
const BASE = Array.from({ length: 300 }, (_, i) => line(i + 1));
/** Line 5 modified, two lines added after line 10, lines 250 and 251 deleted. */
const NEXT = [...BASE];
NEXT.splice(249, 2);
NEXT.splice(10, 0, "added one", "added two");
NEXT[4] = "line five, changed";

const text = (lines: readonly string[]) => lines.join("\n") + "\n";

type Answer = { code?: number; stdout?: string; stderr?: string };

/** git in a repository whose revisions (`HEAD`, a commit) hold `blobs`, by revision and file name. */
function fakeGit(blobs: Record<string, Record<string, string>>, tracked: string[] = []) {
  const answers: Record<string, Answer> = {
    [PREFIX]: { stdout: "\n" },
    [STATUS]: { stdout: "" },
    "merge-base HEAD main": { stdout: "c0ffee\n" },
    "diff --name-status -z -M c0ffee -- .": { stdout: "" },
    "ls-files --others --exclude-standard --full-name -z -- .": { stdout: "" },
    "for-each-ref --format=%(HEAD)%(refname) refs/heads refs/remotes": { stdout: " refs/heads/main\n" },
    "log -n 20 --format=%H%x1f%h%x1f%s": { stdout: "" },
  };
  const contents = new Map<string, string>();
  const id = (content: string) => {
    for (const [known, c] of contents) if (c === content) return known;
    const next = String(contents.size + 1).padStart(40, "a");
    contents.set(next, content);
    return next;
  };
  const answer = (key: string): Answer => {
    let m = /^rev-parse --verify --quiet ([^:]+):\.\/(.*)$/.exec(key);
    if (m) {
      const content = blobs[m[1]]?.[m[2]];
      return content === undefined ? { code: 1 } : { stdout: `${id(content)}\n` };
    }
    m = /^cat-file (-s|blob) (\w+)$/.exec(key);
    if (m) {
      const content = contents.get(m[2])!;
      return { stdout: m[1] === "-s" ? `${content.length}\n` : content };
    }
    m = /^ls-files --error-unmatch -- (.*)$/.exec(key);
    if (m) return { code: tracked.includes(m[1]) ? 0 : 1 };
    return answers[key] ?? { code: 1, stderr: `fatal: no answer for ${key}` };
  };
  const run = (_command: string, args: string[]) => {
    const a = answer(args.slice(3).join(" "));
    return { code: a.code ?? 0, stdout: a.stdout ?? "", stderr: a.stderr ?? "" };
  };
  return { answers, blobs, run };
}

type Git = ReturnType<typeof fakeGit>;

async function openFile(git: Git, content: string, name = "notes.txt") {
  const dir = await copyFixture("gutter");
  await fs.writeFile(path.join(dir, name), content);
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1200,
    height: 700,
    modules: {
      "comonad-native": {
        "Folders.pick": () => null,
        "Launch.args": () => [dir],
        "Launch.cwd": () => "/",
      },
      process: { run: git.run },
    },
  });
  await app.press(`text:${name}`);
  await app.waitFor("id:code-editor");
  return { app, dir };
}

type App = Awaited<ReturnType<typeof open>>;

const label = (app: App, from: number) => app.accessibility(`id:change-mark:${from}`)?.label;
const marked = (app: App, from: number, is: string) => app.waitUntil(() => label(app, from) === is);

test("a mark's kind and words follow the hunk", () => {
  const marks = markHunks([
    { oldStart: 1, oldLines: 0, newStart: 1, newLines: 3 },
    { oldStart: 5, oldLines: 1, newStart: 8, newLines: 1 },
    { oldStart: 9, oldLines: 2, newStart: 12, newLines: 0 },
  ]);
  expect(marks.map((m) => [m.kind, m.from, m.to, m.count])).toEqual([
    ["added", 1, 4, 3],
    ["modified", 8, 9, 1],
    ["deleted", 12, 12, 2],
  ]);
  expect(markLabel(marks[0], "HEAD")).toBe("3 lines added · against HEAD");
  expect(markLabel(marks[1], "main")).toBe("1 line modified · against main");
});

test("added, modified and deleted lines are marked beside their rows", async () => {
  const git = fakeGit({ HEAD: { "notes.txt": text(BASE) } });
  const { app, dir } = await openFile(git, text(NEXT));
  await marked(app, 4, "1 line modified · against HEAD");
  await marked(app, 10, "2 lines added · against HEAD");
  const modified = app.layout("id:change-mark:4")!;
  const added = app.layout("id:change-mark:10")!;
  // At the editor's start, a row high and two rows high, six rows apart.
  expect(modified.x).toBe(app.layout("id:code-editor")!.x);
  expect(added.height).toBe(modified.height * 2);
  expect(added.y - modified.y).toBe(modified.height * 6);
  // A deletion far below is marked as it comes into view.
  expect(app.count("id:change-mark:251")).toBe(0);
  await app.keyboard.press("ctrl+g");
  await app.type("id:quick-input", "252");
  await app.keyboard.press("enter");
  await marked(app, 251, "2 lines deleted · against HEAD");
  await app.hover("id:change-mark:251");
  await app.waitFor("text:2 lines deleted · against HEAD");
  await removeCopy(dir);
});

test("the marks follow unsaved edits, a change on disk and a new commit", async () => {
  const git = fakeGit({ HEAD: { "notes.txt": "one\ntwo\n" } });
  const { app, dir } = await openFile(git, "one\ntwo\n");
  await expectStays(() => app.count("id:change-mark:0") + app.count("id:change-mark:2") === 0, { app });
  await app.press("id:toggle-edit");
  // Typed at the caret, on the first line.
  await app.type("id:code-editor", "zero\n");
  await marked(app, 0, "1 line added · against HEAD");
  await app.press("id:save");
  await app.waitFor("id:save", { state: "gone" });
  await fs.writeFile(path.join(dir, "notes.txt"), "ONE\ntwo\n");
  await marked(app, 0, "1 line modified · against HEAD");
  await app.waitFor("id:change-mark:2", { state: "gone" });
  // Committed: the base is the file as it is now.
  git.blobs.HEAD["notes.txt"] = "ONE\ntwo\n";
  await app.waitFor("id:change-mark:0", { state: "gone" });
  await removeCopy(dir);
});

test("another base in the Changes panel moves the marks", async () => {
  const git = fakeGit({ HEAD: { "notes.txt": "one\ntwo\n" }, c0ffee: { "notes.txt": "one\n" } });
  const { app, dir } = await openFile(git, "ONE\ntwo\n");
  await marked(app, 0, "1 line modified · against HEAD");
  await app.press("id:toggle-changes");
  await app.press("id:base-toggle");
  await app.press("id:base:main");
  await marked(app, 0, "2 lines modified · against main");
  await removeCopy(dir);
});

test("an untracked file has no marks, a file new since the base is all added", async () => {
  const git = fakeGit({ HEAD: {} }, ["added.txt"]);
  const { app, dir } = await openFile(git, "one\ntwo\n", "added.txt");
  await marked(app, 0, "2 lines added · against HEAD");
  await fs.writeFile(path.join(dir, "new.txt"), "one\n");
  await app.press("text:new.txt");
  await app.waitUntil(() => app.value("id:code-editor") === "one\n");
  await expectStays(() => app.count("id:change-mark:0") === 0, { app, ms: 1500 });
  await removeCopy(dir);
});

test("a press opens the diff at that change, and back returns to the line", async () => {
  const git = fakeGit({ HEAD: { "notes.txt": text(BASE) } });
  git.answers[STATUS] = { stdout: "1 .M N... 100644 100644 100644 a a notes.txt\x00" };
  const { app, dir } = await openFile(git, text(NEXT));
  await app.keyboard.press("ctrl+g");
  await app.type("id:quick-input", "252");
  await app.keyboard.press("enter");
  await app.waitFor("id:change-mark:251");
  const at = app.layout("id:change-mark:251")!.y;
  await app.press("id:change-mark:251");
  await app.waitFor("id:diff-view");
  await app.waitUntil(() => app.texts().includes("Change 3 of 3"));
  await app.keyboard.press("mod+[");
  await app.waitFor("id:code-editor");
  await app.waitUntil(() => app.layout("id:change-mark:251")?.y === at);
  await removeCopy(dir);
});

test("a mark of unsaved lines opens a diff that has them", async () => {
  const git = fakeGit({ HEAD: { "notes.txt": "one\ntwo\n" } });
  const { app, dir } = await openFile(git, "one\ntwo\n");
  await app.press("id:toggle-edit");
  await app.type("id:code-editor", "unsaved\n");
  await app.press("id:change-mark:0");
  await app.waitFor("id:diff-view");
  await app.waitUntil(() => app.texts().includes("Change 1 of 1"));
  await app.keyboard.press("mod+[");
  await app.waitUntil(() => app.value("id:code-editor") === "unsaved\none\ntwo\n");
  await removeCopy(dir);
});

test("a file over the diff's limit in bytes, though not in characters, has no marks", async () => {
  // 1.8 million UTF-16 units: under 5 MiB as ASCII, over it as CJK text (3 bytes each).
  const large = (char: string) => `${char.repeat(59)}\n`.repeat(30_000);
  const git = fakeGit({ HEAD: { "notes.txt": "one\n" } });
  const { app, dir } = await openFile(git, large("x"));
  await app.waitFor("id:change-mark:0");
  await fs.writeFile(path.join(dir, "notes.txt"), large("漢"));
  await app.waitUntil(() => app.value("id:code-editor")?.startsWith("漢") === true);
  await app.waitFor("id:change-mark:0", { state: "gone" });
  await expectStays(() => app.count("id:change-mark:0") === 0, { app, ms: 1500 });
  await removeCopy(dir);
});
