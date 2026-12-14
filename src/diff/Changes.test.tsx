import { expect } from "nsh/test";
import { keymap } from "nsh";
import { themeById } from "../app/theme";
import { open, test } from "../testing/testing";

// The headless engine cannot start processes (nsh 0.9.0), so git's answers
// are stood in for: `process.run` answers from a table of recorded output,
// which a test can change to play the disk changing.

const FIXTURE = decodeURIComponent(new URL("../../fixtures/sample", import.meta.url).pathname);

const PAPER_LIGHT = themeById("paper").light;

type Answer = { code?: number; stdout?: string; stderr?: string };

const NOT_REPO: Answer = { code: 128, stderr: "fatal: not a git repository (or any of the parent directories): .git\n" };
const STATUS = "status --porcelain=v2 -z --untracked-files=all -- .";
const ZERO = "0000000000000000000000000000000000000000";
const H = "78981922613b2afb6025042ff6bd878ac1994e85";

/** The changes the fixture folder is said to have against HEAD, as `git status --porcelain=v2 -z` gives them. */
const FIXTURE_STATUS =
  `1 .M N... 100644 100644 100644 ${H} ${H} README.md\x00` +
  `2 R. N... 100644 100644 100644 ${H} ${H} R100 Zeta.toml\x00Old name.toml\x00` +
  `1 D. N... 100644 000000 000000 ${H} ${ZERO} src/removed.rs\x00` +
  `? src/main.rs\x00`;

/** Stands in for git in `folder`: answers by the arguments after `git --no-optional-locks -C <folder>`. */
function fakeGit(folder: string, answers: Record<string, Answer>) {
  const calls: { args: string; at: number }[] = [];
  const run = (command: string, args: string[], options?: { cwd?: string }) => {
    // git starts in a directory the sandbox allows (headless runs have no data directory); -C points it at the folder.
    if (options?.cwd !== "/tmp/comonad-tests") {
      throw Object.assign(new Error(`git started in ${options?.cwd}`), { code: "ERR_ACCESS_DENIED" });
    }
    if (command !== "git" || args[0] !== "--no-optional-locks" || args[1] !== "-C" || args[2] !== folder) {
      throw Object.assign(new Error(`unexpected ${command} ${args.join(" ")}`), { code: "ERR_ACCESS_DENIED" });
    }
    const key = args.slice(3).join(" ");
    calls.push({ args: key, at: Date.now() });
    const a = answers[key] ?? { code: 1, stderr: `fatal: no answer for ${key}` };
    return { code: a.code ?? 0, stdout: a.stdout ?? "", stderr: a.stderr ?? "" };
  };
  return { answers, calls, run };
}

async function openWith(git: ReturnType<typeof fakeGit>) {
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1200,
    height: 700,
    modules: {
      "comonad-native": {
        "Folders.pick": () => null,
        "Launch.args": () => [FIXTURE],
        "Launch.cwd": () => "/",
      },
      process: { run: git.run },
    },
  });
  await app.waitFor("id:file-tree");
  await app.waitFor("text:README.md");
  return app;
}

const statusCalls = (git: ReturnType<typeof fakeGit>) => git.calls.filter((c) => c.args === STATUS);

test("outside a git repository the panel says so, and the rest works as before", async () => {
  const git = fakeGit(FIXTURE, { "rev-parse --show-prefix": NOT_REPO });
  const app = await openWith(git);
  await app.press("id:toggle-changes");
  await app.waitFor("text:This folder is not in a git repository.");
  expect(app.shows("id:base-toggle")).toBe(false);
  expect(app.count("id:changed:README.md")).toBe(0);
  await app.press("text:Zeta.toml");
  await app.waitUntil(() => app.value("id:code-editor") === 'name = "zeta"\n');
});

test("lists the changes against HEAD, marks them in the tree, and opens a file", async () => {
  const git = fakeGit(FIXTURE, { "rev-parse --show-prefix": { stdout: "\n" }, [STATUS]: { stdout: FIXTURE_STATUS } });
  const app = await openWith(git);
  // The tree is marked with the panel closed.
  await app.waitFor("id:changed:README.md");
  expect(app.shows("id:toggle-changes-badge >> text:4")).toBe(true);
  expect(app.accessibility("id:changed:README.md")?.label).toBe("Modified");
  expect(app.accessibility("id:changed:Zeta.toml")?.label).toBe("Renamed");
  expect(app.count("id:changed:image.png")).toBe(0);

  await app.press("id:toggle-changes");
  await app.waitFor("id:changes-panel");
  expect(app.texts()).toContain("4 files");
  expect(app.texts()).toContain("· uncommitted");
  // Grouped under their folder; a rename says where it came from in its tooltip.
  expect(app.accessibility("id:change:README.md")?.label).toBe("Modified: README.md");
  expect(app.accessibility("id:change:Zeta.toml")?.label).toBe("Renamed: Zeta.toml");
  expect(app.shows("id:change-group:src")).toBe(true);
  expect(app.shows("id:change-group:")).toBe(true);
  expect(app.accessibility("id:change:src/main.rs")?.label).toBe("Untracked: src/main.rs");
  expect(app.accessibility("id:change:src/removed.rs")?.label).toBe("Deleted: src/removed.rs");
  // A file pressed shows its diff in place of the code view, a deleted one too; the row is marked as the one shown.
  await app.press("id:change:src/main.rs");
  await app.waitFor("id:diff-view");
  expect(app.texts()).toContain("fn main() {");
  expect(app.texts()).toContain("src / main.rs");
  expect(app.accessibility("id:change:src/main.rs")?.selected).toBe(true);
  await app.press("id:change:src/removed.rs");
  await app.waitUntil(() => app.texts().includes("src / removed.rs"));
  expect(app.accessibility("id:change:src/main.rs")?.selected).toBe(false);
  // The tree goes back to the code view.
  await app.press("id:file-tree >> text:README.md");
  // Markdown shows rendered.
  await app.waitFor("text:A fixture folder for the tests.");
  expect(app.shows("id:diff-pane")).toBe(false);
});

test("a changed file and its collapsed folder take their kind's colors; the selection wins", async () => {
  const git = fakeGit(FIXTURE, { "rev-parse --show-prefix": { stdout: "\n" }, [STATUS]: { stdout: FIXTURE_STATUS } });
  const app = await openWith(git);
  await app.waitFor("id:changed:README.md");
  expect(app.shows("id:icon:README.md")).toBe(true);
  expect(app.shows("id:icon:src")).toBe(true);
  // Names keep the ink; the letter at the right and a closed folder's dot say what changed.
  expect(app.spanStyle("id:file-tree >> text:README.md")?.color).toBe(PAPER_LIGHT.foreground + "ff");
  expect(app.shows("id:changed:Zeta.toml")).toBe(true);
  expect(app.shows("id:folder-changed:src")).toBe(true);
  expect(app.shows("text:main.rs")).toBe(false);

  await app.press("id:file-tree >> text:src");
  await app.waitFor("id:changed:main.rs");
  expect(app.accessibility("id:changed:main.rs")?.label).toBe("Untracked");
  expect(app.spanStyle("id:file-tree >> text:main.rs")?.color).toBe(PAPER_LIGHT.foreground + "ff");

  await app.press("id:file-tree >> text:README.md");
  // The selected name keeps the ink too, in medium weight.
  await app.waitUntil(() => app.spanStyle("id:file-tree >> text:README.md")?.fontWeight === 500);
});

test("the toolbar's Changes button counts the changed files, on one line and capped at 99+", async () => {
  const stdout = Array.from({ length: 500 }, (_, i) => `? new-${i}.txt\x00`).join("");
  const git = fakeGit(FIXTURE, { "rev-parse --show-prefix": { stdout: "\n" }, [STATUS]: { stdout } });
  const app = await openWith(git);
  await app.waitFor("id:toggle-changes-badge");
  expect(app.shows("id:toggle-changes-badge >> text:99+")).toBe(true);
  expect(app.layout("id:toggle-changes-badge")!.height).toBe(10);
  expect(app.layout("id:toggle-changes-badge-text")!.height).toBe(10);
  expect(app.accessibility("id:toggle-changes")?.label).toBe("Changes (500)");
  await app.hover("id:toggle-changes");
  await app.waitFor(`text:Changes ${keymap.label("mod+shift+g")} (500)`);
});

test("follows the disk: the list changes within a second or two, and git runs at most about once a second", async () => {
  const git = fakeGit(FIXTURE, { "rev-parse --show-prefix": { stdout: "\n" }, [STATUS]: { stdout: FIXTURE_STATUS } });
  const app = await openWith(git);
  await app.press("id:toggle-changes");
  await app.waitFor("id:change:README.md");

  git.answers[STATUS] = { stdout: `1 .M N... 100644 100644 100644 ${H} ${H} docs/notes.txt\x00` };
  await app.waitFor("id:change:docs/notes.txt");
  await app.waitFor("id:change:README.md", { state: "gone" });
  expect(app.texts()).toContain("1 file");
  expect(app.shows("id:toggle-changes-badge >> text:1")).toBe(true);

  git.answers[STATUS] = { stdout: "" };
  await app.waitFor("id:no-changes");
  expect(app.texts()).toContain("Changes");
  expect(app.shows("id:toggle-changes-badge")).toBe(false);

  const before = statusCalls(git).length;
  await app.wait(3000);
  const runs = statusCalls(git);
  expect(runs.length - before).toBeLessThan(5);
  for (let i = 1; i < runs.length; i++) expect(runs[i].at - runs[i - 1].at).toBeGreaterThanOrEqual(950);
});

test("the base switches to a branch's merge base and to a commit", async () => {
  const git = fakeGit(FIXTURE, {
    "rev-parse --show-prefix": { stdout: "\n" },
    [STATUS]: { stdout: FIXTURE_STATUS },
    "for-each-ref --format=%(HEAD)%(refname) refs/heads refs/remotes": {
      stdout: "*refs/heads/agent\n refs/heads/main\n refs/remotes/origin/HEAD\n",
    },
    "log -n 20 --format=%H%x1f%h%x1f%s": { stdout: `${H}\x1f7898192\x1fFirst commit\n` },
    "merge-base HEAD main": { stdout: "c0ffee\n" },
    "diff --name-status -z -M c0ffee -- .": { stdout: "A\0docs/notes.txt\0" },
    "ls-files --others --exclude-standard --full-name -z -- .": { stdout: "src/main.rs\0" },
    "rev-parse --verify --quiet 7898192^{commit}": { stdout: `${H}\n` },
    [`diff --name-status -z -M ${H} -- .`]: { stdout: "M\x00Zeta.toml\x00" },
    "rev-parse --verify --quiet v0.1^{commit}": { stdout: "beef\n" },
    "diff --name-status -z -M beef -- .": { stdout: "D\0gone.rs\0" },
  });
  const app = await openWith(git);
  await app.press("id:toggle-changes");
  await app.waitFor("id:change:README.md");

  await app.press("id:base-toggle");
  await app.press("id:base:more");
  await app.waitFor("id:base:branch:main");
  expect(app.shows("id:base:branch:origin")).toBe(false);
  expect(app.texts()).toContain("First commit");
  await app.press("id:base:branch:main");
  await app.waitFor("id:change:docs/notes.txt");
  expect(app.texts()).toContain("main");
  expect(app.texts()).toContain("· merge base c0ffee");
  expect(app.shows("id:change:README.md")).toBe(false);
  expect(app.accessibility("id:change:src/main.rs")?.label).toBe("Untracked: src/main.rs");
  expect(app.shows("id:base-chooser")).toBe(false);

  await app.press("id:base-toggle");
  await app.press("id:base:more");
  await app.press("id:base:commit:7898192");
  await app.waitFor("id:change:Zeta.toml");
  await app.waitFor("text:7898192");

  await app.press("id:base-toggle");
  await app.press("id:base:more");
  await app.type("id:base-rev", "v0.1");
  await app.press("id:base-rev-use");
  await app.waitFor("id:change:gone.rs");
  await app.waitFor("text:v0.1");

  await app.press("id:base-toggle");
  await app.press("id:base:head");
  await app.waitFor("id:change:README.md");
});

test("a commit that is not one is reported in the panel", async () => {
  const git = fakeGit(FIXTURE, { "rev-parse --show-prefix": { stdout: "\n" }, [STATUS]: { stdout: "" } });
  const app = await openWith(git);
  await app.press("id:toggle-changes");
  await app.waitFor("id:no-changes");
  await app.press("id:base-toggle");
  await app.press("id:base:more");
  await app.type("id:base-rev", "nope");
  await app.keyboard.press("enter");
  await app.waitFor("text:Not a commit: nope");
});

test("a long list of changes mounts only the rows in view", async () => {
  // 2,000 changes, as a large agent run leaves; all rows at once would be 2,000 icons and texts to move.
  const status = Array.from({ length: 2000 }, (_, i) => `? src/file-${String(i).padStart(4, "0")}.ts\x00`).join("");
  const git = fakeGit(FIXTURE, { "rev-parse --show-prefix": { stdout: "\n" }, [STATUS]: { stdout: status } });
  const app = await openWith(git);
  await app.press("id:toggle-changes");
  await app.waitFor("id:change:src/file-0000.ts");
  expect(app.texts()).toContain("2000 files");
  expect(app.shows("id:change:src/file-1999.ts")).toBe(false);
  expect(app.count("id:change:src/file-0500.ts")).toBe(0);
});
