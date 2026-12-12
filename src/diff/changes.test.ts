import { expect } from "nsh/test";
import {
  changedFolders,
  changesByPath,
  parseBranches,
  parseLog,
  parseNameStatus,
  parseStatus,
  parseUntracked,
  readBaseChoices,
  readChanges,
} from "./changes";
import { GitParse } from "comonad-native";
import { type Git, type GitOutput, gitCwd } from "./git";
import { test } from "../testing/testing";

// Output recorded from git 2.53 on a repository whose `app` folder has every
// kind of change: a staged rename to a non-ASCII name with a space, a staged
// deletion, an unstaged edit, a staged new file, a file staged then deleted
// (AD), untracked files with a space and with non-ASCII in the name, and a file
// moved into `app` from the root. `app` is the open folder (prefix `app/`).
// `git -C app status --porcelain=v2 -z --untracked-files=all -- .`
const STATUS_APP =
  "1 D. N... 100644 000000 000000 b68025345d5301abad4d9ec9166f455243a0d746 0000000000000000000000000000000000000000 app/gone.rs\0" +
  "1 A. N... 000000 100644 100644 0000000000000000000000000000000000000000 4286f428e3b19fe84de503916ce0e7dc8deefea1 app/moved-in.txt\0" +
  "1 .M N... 100644 100644 100644 78981922613b2afb6025042ff6bd878ac1994e85 78981922613b2afb6025042ff6bd878ac1994e85 app/src/main.rs\0" +
  "1 A. N... 000000 100644 100644 0000000000000000000000000000000000000000 718f4d2ff533cf8ead8d3556cf43912bd245fbc4 app/staged.rs\0" +
  "1 AD N... 000000 100644 000000 0000000000000000000000000000000000000000 bca70f35318f31dd1d1d1d2d2e64c19b880899ff app/tmp.rs\0" +
  "2 R. N... 100644 100644 100644 587be6b4c3f93f93c489c0111bba5596147a26cb 587be6b4c3f93f93c489c0111bba5596147a26cb R100 app/日本 ü.txt\0app/old.txt\0" +
  "? app/new file.rs\0" +
  "? app/src/ünï.rs\0";

// The same repository from its root (`git status …` without a pathspec): the
// move into `app` is a rename there.
const STATUS_ROOT =
  "1 D. N... 100644 000000 000000 b68025345d5301abad4d9ec9166f455243a0d746 0000000000000000000000000000000000000000 app/gone.rs\0" +
  "2 R. N... 100644 100644 100644 4286f428e3b19fe84de503916ce0e7dc8deefea1 4286f428e3b19fe84de503916ce0e7dc8deefea1 R100 app/moved-in.txt\0top.txt\0" +
  "1 .M N... 100644 100644 100644 78981922613b2afb6025042ff6bd878ac1994e85 78981922613b2afb6025042ff6bd878ac1994e85 app/src/main.rs\0" +
  "? app/new file.rs\0";

// `git -C app diff --name-status -z -M main -- .` and
// `git -C app ls-files --others --exclude-standard --full-name -z -- .`
const DIFF_APP = "D\0app/gone.rs\0A\0app/moved-in.txt\0M\0app/src/main.rs\0A\0app/staged.rs\0R100\0app/old.txt\0app/日本 ü.txt\0";
const UNTRACKED_APP = "app/new file.rs\0app/src/ünï.rs\0";

test("parseStatus: every kind, against HEAD, relative to the folder", async () => {
  expect(await parseStatus(STATUS_APP, "app/")).toEqual([
    { path: "gone.rs", kind: "deleted" },
    { path: "moved-in.txt", kind: "added" },
    { path: "new file.rs", kind: "untracked" },
    { path: "src/main.rs", kind: "modified" },
    { path: "src/ünï.rs", kind: "untracked" },
    { path: "staged.rs", kind: "added" },
    // tmp.rs (added, then deleted from the working tree) is in neither HEAD nor the folder.
    { path: "日本 ü.txt", kind: "renamed", from: "old.txt" },
  ]);
});

test("parseStatus: a rename from outside the folder names its origin with ../", async () => {
  expect(await parseStatus(STATUS_ROOT, "")).toContainEqual({ path: "app/moved-in.txt", kind: "renamed", from: "top.txt" });
  const inApp = await parseStatus(STATUS_ROOT, "app/");
  expect(inApp).toContainEqual({ path: "moved-in.txt", kind: "renamed", from: "../top.txt" });
  expect(await parseStatus("2 R. N... 100644 100644 100644 a a R90 a/b/x.rs\0a/c/y.rs\0", "a/b/")).toEqual([
    { path: "x.rs", kind: "renamed", from: "../c/y.rs" },
  ]);
});

test("parseStatus: unstaged deletion, both-modified, unmerged, rename then deleted, headers", async () => {
  const out =
    "# branch.oid abc\0" +
    "1 .D N... 100644 100644 000000 a a gone too.rs\0" +
    "1 MM N... 100644 100644 100644 a b both.rs\0" +
    "1 .T N... 100644 100644 120000 a a link\0" +
    "u UU N... 100644 100644 100644 100644 a b c conflict.rs\0" +
    "2 RD N... 100644 100644 000000 a a R100 renamed then gone.rs\0was here.rs\0" +
    "2 RM N... 100644 100644 100644 a a R80 new name.rs\0old name.rs\0" +
    "2 C. N... 100644 100644 100644 a a C100 copy.rs\0orig.rs\0" +
    "! ignored.log\0";
  expect(await parseStatus(out)).toEqual([
    { path: "both.rs", kind: "modified" },
    { path: "conflict.rs", kind: "modified" },
    { path: "copy.rs", kind: "added" },
    { path: "gone too.rs", kind: "deleted" },
    { path: "link", kind: "modified" },
    { path: "new name.rs", kind: "renamed", from: "old name.rs" },
    { path: "was here.rs", kind: "deleted" },
  ]);
});

// Recorded from git 2.53: `git rm f.txt`, then f.txt written again; and the
// same after `git add -N f.txt`, which gives `DA`.
const STATUS_RECREATED =
  "1 D. N... 100644 000000 000000 78981922613b2afb6025042ff6bd878ac1994e85 0000000000000000000000000000000000000000 f.txt\0" +
  "1 D. N... 100644 000000 000000 61780798228d17af2d34fce4cfbdf35556832472 0000000000000000000000000000000000000000 g.txt\0" +
  "? f.txt\0";
const STATUS_RECREATED_DA =
  "1 DA N... 100644 000000 100644 78981922613b2afb6025042ff6bd878ac1994e85 0000000000000000000000000000000000000000 f.txt\0";

test("parseStatus: a staged deletion with the file back on disk is modified, not deleted", async () => {
  expect(await parseStatus(STATUS_RECREATED)).toEqual([
    { path: "f.txt", kind: "modified" },
    { path: "g.txt", kind: "deleted" },
  ]);
  expect(await parseStatus(STATUS_RECREATED_DA)).toEqual([{ path: "f.txt", kind: "modified" }]);
  expect(await parseStatus("1 DM N... 100644 000000 100644 a b f.txt\0")).toEqual([{ path: "f.txt", kind: "modified" }]);
});

test("parseStatus: nothing changed", async () => {
  expect(await parseStatus("")).toEqual([]);
});

test("parseNameStatus and parseUntracked: against a branch's merge base", async () => {
  expect(await parseNameStatus(DIFF_APP, "app/")).toEqual([
    { path: "gone.rs", kind: "deleted" },
    { path: "moved-in.txt", kind: "added" },
    { path: "src/main.rs", kind: "modified" },
    { path: "staged.rs", kind: "added" },
    { path: "日本 ü.txt", kind: "renamed", from: "old.txt" },
  ]);
  expect(await parseUntracked(UNTRACKED_APP, "app/")).toEqual([
    { path: "new file.rs", kind: "untracked" },
    { path: "src/ünï.rs", kind: "untracked" },
  ]);
  expect(await parseNameStatus("C75\0a.rs\0b.rs\0T\0link\0U\0c.rs\0")).toEqual([
    { path: "b.rs", kind: "added" },
    { path: "c.rs", kind: "modified" },
    { path: "link", kind: "modified" },
  ]);
});

test("parseBranches leaves out remote HEADs and marks the current branch", async () => {
  const out = "*refs/heads/agent\n refs/heads/main\n refs/remotes/origin/HEAD\n refs/remotes/origin/main\n";
  expect(parseBranches(out)).toEqual([
    { name: "agent", current: true },
    { name: "main", current: false },
    { name: "origin/main", current: false },
  ]);
});

test("parseLog splits hash, short hash and subject", async () => {
  const out = "b9680b4bcbd8bb1f1f1dc3d0ae098eb74f195e81\x1fb9680b4\x1fbase\nc0ffee00\x1fc0ffee0\x1fFix: a, b and c\n";
  expect(parseLog(out)).toEqual([
    { hash: "b9680b4bcbd8bb1f1f1dc3d0ae098eb74f195e81", short: "b9680b4", subject: "base" },
    { hash: "c0ffee00", short: "c0ffee0", subject: "Fix: a, b and c" },
  ]);
});

test("changesByPath keys absolute paths in NFC", async () => {
  const decomposed = "ü.rs"; // "ü" as u + combining diaeresis
  const map = changesByPath("/r", [{ path: `src/${decomposed}`, kind: "added" }]);
  expect(map.get("/r/src/ü.rs".normalize("NFC"))).toBe("added");
});

test("changedFolders names every folder above a changed file, under the root", () => {
  const map = changesByPath("/r", [
    { path: "src/a/b.rs", kind: "modified" },
    { path: "docs/readme.md", kind: "deleted" },
  ]);
  expect([...changedFolders(map, "/r")].sort()).toEqual([
    "/r",
    "/r/docs",
    "/r/src",
    "/r/src/a",
  ]);
});

/** A `Git` answering from a table of recorded outputs, by the arguments joined with spaces; it records the calls. */
function fakeGit(answers: Record<string, Partial<GitOutput>>): Git & { calls: string[] } {
  const calls: string[] = [];
  const git = (async (args: readonly string[]) => {
    const key = args.join(" ");
    calls.push(key);
    const a = answers[key];
    if (!a) return { code: 1, stdout: "", stderr: `fatal: no answer for ${key}` };
    return { code: 0, stdout: "", stderr: "", ...a };
  }) as Git & { calls: string[] };
  git.calls = calls;
  return git;
}

const STATUS_ARGS = "status --porcelain=v2 -z --untracked-files=all -- .";

test("readChanges against HEAD runs git status in the folder", async () => {
  const git = fakeGit({ "rev-parse --show-prefix": { stdout: "app/\n" }, [STATUS_ARGS]: { stdout: STATUS_APP } });
  const r = await readChanges(git, { kind: "head" });
  expect(r.state).toBe("ok");
  if (r.state === "ok") expect(r.changes.length).toBe(7);
  expect(git.calls).toEqual(["rev-parse --show-prefix", STATUS_ARGS]);
});

test("readChanges against a branch diffs from the merge base and adds untracked files", async () => {
  const git = fakeGit({
    "rev-parse --show-prefix": { stdout: "app/\n" },
    "merge-base HEAD main": { stdout: "b9680b4bcbd8bb1f1f1dc3d0ae098eb74f195e81\n" },
    "diff --name-status -z -M b9680b4bcbd8bb1f1f1dc3d0ae098eb74f195e81 -- .": { stdout: DIFF_APP },
    "ls-files --others --exclude-standard --full-name -z -- .": { stdout: UNTRACKED_APP },
  });
  const r = await readChanges(git, { kind: "branch", name: "main" });
  expect(r).toEqual({
    state: "ok",
    changes: [
      { path: "gone.rs", kind: "deleted" },
      { path: "moved-in.txt", kind: "added" },
      { path: "new file.rs", kind: "untracked" },
      { path: "src/main.rs", kind: "modified" },
      { path: "src/ünï.rs", kind: "untracked" },
      { path: "staged.rs", kind: "added" },
      { path: "日本 ü.txt", kind: "renamed", from: "old.txt" },
    ],
  });
});

test("readChanges against a commit resolves it first, and refuses what is not one", async () => {
  const git = fakeGit({
    "rev-parse --show-prefix": { stdout: "\n" },
    "rev-parse --verify --quiet HEAD~2^{commit}": { stdout: "c0ffee\n" },
    "diff --name-status -z -M c0ffee -- .": { stdout: "M\0a b.rs\0" },
    "ls-files --others --exclude-standard --full-name -z -- .": { stdout: "" },
  });
  expect(await readChanges(git, { kind: "commit", rev: "HEAD~2" })).toEqual({
    state: "ok",
    changes: [{ path: "a b.rs", kind: "modified" }],
  });
  expect(await readChanges(git, { kind: "commit", rev: "nope" })).toEqual({ state: "error", message: "Not a commit: nope" });
  // An option is never passed on as a revision.
  expect(await readChanges(git, { kind: "commit", rev: "--output=x" })).toEqual({
    state: "error",
    message: "Not a commit: --output=x",
  });
  expect(git.calls.some((c) => c.includes("--output"))).toBe(false);
});

test("readChanges outside a repository says so", async () => {
  const git = fakeGit({
    "rev-parse --show-prefix": {
      code: 128,
      stderr: "fatal: not a git repository (or any of the parent directories): .git\n",
    },
  });
  expect(await readChanges(git, { kind: "head" })).toEqual({ state: "not-repo" });
});

test("readChanges reports git failing or missing", async () => {
  const dubious = fakeGit({
    "rev-parse --show-prefix": { code: 128, stderr: "fatal: detected dubious ownership in repository at '/r'\n" },
  });
  expect(await readChanges(dubious, { kind: "head" })).toEqual({
    state: "error",
    message: "detected dubious ownership in repository at '/r'",
  });
  const missing: Git = async () => {
    throw Object.assign(new Error("spawn git"), { code: "ENOENT" });
  };
  expect(await readChanges(missing, { kind: "head" })).toEqual({
    state: "error",
    message: "git is not installed or not on the PATH",
  });
  const unavailable: Git = async () => {
    throw Object.assign(new Error("no processes"), { code: "ERR_FEATURE_UNAVAILABLE_ON_PLATFORM" });
  };
  expect(await readChanges(unavailable, { kind: "head" })).toEqual({
    state: "error",
    message: "Cannot run git: ERR_FEATURE_UNAVAILABLE_ON_PLATFORM",
  });
});

test("readChanges against a branch with no common history says so", async () => {
  const git = fakeGit({ "rev-parse --show-prefix": { stdout: "\n" }, "merge-base HEAD orphan": { code: 1 } });
  expect(await readChanges(git, { kind: "branch", name: "orphan" })).toEqual({
    state: "error",
    message: "No common history with orphan",
  });
});

test("readBaseChoices lists branches and commits, and nothing when git fails", async () => {
  const git = fakeGit({
    "for-each-ref --format=%(HEAD)%(refname) refs/heads refs/remotes": { stdout: "*refs/heads/agent\n refs/heads/main\n" },
    "log -n 20 --format=%H%x1f%h%x1f%s": { stdout: "abc\x1fab\x1fbase\n" },
  });
  expect(await readBaseChoices(git)).toEqual({
    branches: [
      { name: "agent", current: true },
      { name: "main", current: false },
    ],
    commits: [{ hash: "abc", short: "ab", subject: "base" }],
  });
  expect(await readBaseChoices(fakeGit({}))).toEqual({ branches: [], commits: [] });
});

test("readChanges against a commit: a file deleted from the index and written again is modified", async () => {
  const git = fakeGit({
    "rev-parse --show-prefix": { stdout: "\n" },
    "rev-parse --verify --quiet HEAD^{commit}": { stdout: "c0ffee\n" },
    "diff --name-status -z -M c0ffee -- .": { stdout: "D\0f.txt\0D\0g.txt\0" },
    "ls-files --others --exclude-standard --full-name -z -- .": { stdout: "f.txt\0" },
  });
  expect(await readChanges(git, { kind: "commit", rev: "HEAD" })).toEqual({
    state: "ok",
    changes: [
      { path: "f.txt", kind: "modified" },
      { path: "g.txt", kind: "deleted" },
    ],
  });
});

test("gitCwd is the data directory, else the tests' write root", async () => {
  expect(gitCwd("/data/app.comonad")).toBe("/data/app.comonad");
  expect(gitCwd(null)).toBe("/tmp/comonad-tests");
});

test("2,000 changed files and 100,000 ls-files paths are parsed in under 100 ms", async () => {
  let status = "";
  for (let i = 0; i < 2_000; i++) status += `1 .M N... 100644 100644 100644 a b src/file-${i}.ts\0`;
  let files = "";
  for (let i = 0; i < 100_000; i++) files += `src/feature-${i % 97}/File${i}.ts\0`;
  const started = performance.now();
  const changes = await parseStatus(status);
  const listed = await GitParse.lsFiles(files);
  const elapsed = performance.now() - started;
  console.log(`git parse: 2,000 changes + 100,000 paths in ${elapsed.toFixed(1)} ms`);
  expect(changes.length).toBe(2_000);
  expect(listed.length).toBe(100_000);
  expect(elapsed).toBeLessThan(100);
});

test("an unchanged changes read reuses the last result without parsing again", async () => {
  const git = fakeGit({ "rev-parse --show-prefix": { stdout: "app/\n" }, [STATUS_ARGS]: { stdout: STATUS_APP } });
  const cache = { base: null, signature: "", result: null } as import("./changes").ChangesCache;
  const first = await readChanges(git, { kind: "head" }, cache);
  const second = await readChanges(git, { kind: "head" }, cache);
  expect(second).toBe(first);
  expect(git.calls.length).toBe(4);
});
