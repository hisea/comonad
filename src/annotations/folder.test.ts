import { expect } from "nsh/test";
import { folderAnnotations, type FolderAnnotations } from "./folder";
import { type Annotation, type Comment, createAnnotation } from "./model";
import { folderScope, type Scope, scopeKey } from "./scope";
import { type StoreFs, loadAnnotations, saveAnnotations, scopeFileName, updateAnnotations } from "./store";
import { test } from "../testing/testing";

// The store runs on files in memory.
class MemoryFs implements StoreFs {
  files = new Map<string, string>();
  dirs = new Set<string>();
  mtimes = new Map<string, number>();
  clock = 1;
  async readFile(path: string): Promise<string> {
    const content = this.files.get(path);
    if (content === undefined) throw Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" });
    return content;
  }
  async writeFile(path: string, data: string): Promise<void> {
    this.files.set(path, data);
    this.mtimes.set(path, this.clock++);
  }
  async rename(from: string, to: string): Promise<void> {
    const content = this.files.get(from);
    if (content === undefined) throw Object.assign(new Error(`ENOENT: ${from}`), { code: "ENOENT" });
    this.files.set(to, content);
    this.mtimes.set(to, this.mtimes.get(from)!);
    this.files.delete(from);
  }
  async mkdir(path: string, options?: { recursive: true }): Promise<void> {
    if (!options?.recursive && this.dirs.has(path)) throw Object.assign(new Error(`EEXIST: ${path}`), { code: "EEXIST" });
    this.dirs.add(path);
    this.mtimes.set(path, Date.now());
  }
  async rmdir(path: string): Promise<void> {
    this.dirs.delete(path);
  }
  async readdir(dir: string): Promise<string[]> {
    const prefix = dir.endsWith("/") ? dir : `${dir}/`;
    const names = new Set<string>();
    for (const path of [...this.files.keys(), ...this.dirs]) {
      if (path === dir || !path.startsWith(prefix)) continue;
      const rest = path.slice(prefix.length);
      if (rest !== "" && !rest.includes("/")) names.add(rest);
    }
    return [...names];
  }
  async unlink(path: string): Promise<void> {
    if (!this.files.delete(path)) throw Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" });
  }
  async stat(path: string): Promise<{ mtimeMs: number; size: number }> {
    const content = this.files.get(path);
    if (content === undefined && !this.dirs.has(path)) {
      throw Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" });
    }
    return { mtimeMs: this.mtimes.get(path) ?? 0, size: content?.length ?? 0 };
  }
}

const DIR = "/data/annotations";
const FOLDER = "/Users/me/project";
const REPO = "/Users/me/project/.git";
const TEXT = "a\nb\nc\n";

function repoScope(
  branch: string | null,
  options: { commit?: string; short?: string; root?: string; folder?: string } = {},
): Scope {
  const commit = options.commit ?? "0123456789abcdef0123456789abcdef01234567";
  return {
    state: "ok",
    message: "",
    kind: "repo",
    repo: REPO,
    folder: options.folder ?? FOLDER,
    root: options.root ?? FOLDER,
    branch,
    detached: branch === null,
    commit,
    short: options.short ?? commit.slice(0, 8),
  };
}

const MAIN = repoScope("main");
const FEATURE = repoScope("feature", { commit: "f".repeat(40), short: "ffffffff" });

const comment = (id: string, line: number, text = "note"): Comment =>
  createAnnotation({
    path: "x.txt",
    text: TEXT,
    range: { start: { line, column: 0 }, end: { line, column: 1 } },
    content: { kind: "comment", text },
    id,
  }) as Comment;

async function until(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !condition(); i++) await new Promise((r) => setTimeout(r, 5));
  expect(condition()).toBe(true);
}

/** Notes reading `dir`, whose HEAD `at` says and whose repository has `branches`. */
function notesFor(
  files: MemoryFs,
  at: () => Scope,
  branches: () => string[] = () => ["main", "feature"],
  folder = FOLDER,
): FolderAnnotations {
  return folderAnnotations(folder, {
    dir: DIR,
    files,
    pollMs: 0,
    resolve: async () => at(),
    branches: async () => branches(),
  });
}

test("reads the current branch's store, and saves every change to it", async () => {
  const files = new MemoryFs();
  await saveAnnotations(DIR, MAIN, [comment("one", 0)], files);
  const notes = notesFor(files, () => MAIN);
  await until(() => notes.loaded() && notes.all().length === 1);
  expect(notes.all().map((a) => a.id)).toEqual(["one"]);
  expect(notes.scope() && scopeKey(notes.scope()!)).toBe(scopeKey(MAIN));

  notes.add(comment("two", 1));
  notes.replace({ ...comment("one", 0), text: "changed" });
  notes.remove("two");
  await notes.saved();
  const stored = JSON.parse(files.files.get(`${DIR}/${scopeFileName(MAIN)}`)!);
  expect(stored.branch).toBe("main");
  expect(stored.repo).toBe(REPO);
  expect(stored.annotations.map((a: { id: string; text: string }) => [a.id, a.text])).toEqual([["one", "changed"]]);
  notes.dispose();
});

test("an annotation made before the store is read is kept with the stored ones", async () => {
  const files = new MemoryFs();
  await saveAnnotations(DIR, MAIN, [comment("old", 0)], files);
  const notes = notesFor(files, () => MAIN);
  notes.add(comment("new", 1));
  await until(() => notes.loaded() && notes.all().length === 2);
  await notes.saved();
  expect(notes.all().map((a) => a.id)).toEqual(["old", "new"]);
  expect(JSON.parse(files.files.get(`${DIR}/${scopeFileName(MAIN)}`)!).annotations).toHaveLength(2);
  notes.dispose();
});

test("a store of another branch is reported and never written", async () => {
  const files = new MemoryFs();
  files.files.set(
    `${DIR}/${scopeFileName(MAIN)}`,
    JSON.stringify({
      version: 2,
      kind: "repo",
      repo: REPO,
      folder: FOLDER,
      root: FOLDER,
      branch: "other",
      commit: "abc",
      short: "abc",
      worktrees: [FOLDER],
      annotations: [],
    }),
  );
  const notes = notesFor(files, () => MAIN);
  await until(() => notes.loaded());
  expect(notes.error()).toContain("other");
  notes.add(comment("x", 0));
  await notes.saved();
  expect(JSON.parse(files.files.get(`${DIR}/${scopeFileName(MAIN)}`)!).branch).toBe("other");
  notes.dispose();
});

test("anchorFile moves annotations with their text, and marks the ones gone as stale", async () => {
  const notes = folderAnnotations(FOLDER, { dir: null });
  expect(notes.loaded()).toBe(true);
  notes.add(comment("b", 1));
  notes.add(comment("c", 2));
  notes.add({ ...comment("other", 0), path: "y.txt" });

  await notes.anchorFile("x.txt", "new\na\nb\n");
  const b = notes.all().find((a) => a.id === "b")!;
  expect(b.range.start.line).toBe(2);
  expect([...notes.stale()]).toEqual(["c"]);

  // Back again: no longer stale.
  await notes.anchorFile("x.txt", TEXT);
  expect([...notes.stale()]).toEqual([]);

  await notes.anchorFile("x.txt", "z\n");
  notes.remove("b");
  expect([...notes.stale()]).toEqual(["c"]);
  notes.dispose();
});

test("setStatus changes the status of the given annotations and saves it", async () => {
  const files = new MemoryFs();
  const notes = notesFor(files, () => MAIN);
  await until(() => notes.loaded());
  notes.add(comment("a", 0));
  notes.add(comment("b", 1));
  notes.add(comment("c", 2));
  const status = () => notes.all().map((a) => [a.id, a.status]);

  notes.setStatus(["a", "b"], "sent");
  expect(status()).toEqual([["a", "sent"], ["b", "sent"], ["c", "pending"]]);
  notes.setStatus(["a"], "pending");
  notes.setStatus(["b"], "resolved");
  expect(status()).toEqual([["a", "pending"], ["b", "resolved"], ["c", "pending"]]);
  // Nothing changes: the list stays the same list.
  const before = notes.all();
  notes.setStatus(["b"], "resolved");
  notes.setStatus(["missing"], "sent");
  expect(notes.all()).toBe(before);

  await notes.saved();
  const stored = JSON.parse(files.files.get(`${DIR}/${scopeFileName(MAIN)}`)!);
  expect(stored.annotations.map((a: { id: string; status: string }) => [a.id, a.status])).toEqual(status());
  notes.dispose();
});

// What comonad-mcp does when an agent marks an annotation handled.
const markHandled = (files: MemoryFs, scope: Scope, id: string, reply: string) =>
  updateAnnotations(DIR, scope, (stored) => stored.map((a) => (a.id === id ? { ...a, status: "resolved", reply } : a)), files);

test("what another process changes in the store comes into the list", async () => {
  const files = new MemoryFs();
  await saveAnnotations(DIR, MAIN, [comment("a", 0), comment("b", 1)], files);
  const notes = notesFor(files, () => MAIN);
  await until(() => notes.loaded() && notes.all().length === 2);
  const before = notes.all();
  await notes.refresh();
  expect(notes.all()).toBe(before);

  await markHandled(files, MAIN, "a", "Fixed it.");
  await notes.refresh();
  expect(notes.all().map((a) => [a.id, a.status, a.reply])).toEqual([
    ["a", "resolved", "Fixed it."],
    ["b", "pending", undefined],
  ]);
  expect(notes.all()[1]).toBe(before[1]);
  notes.dispose();
});

test("a checkout switches to the new branch's set, and nothing is moved", async () => {
  const files = new MemoryFs();
  await saveAnnotations(DIR, MAIN, [comment("on-main", 0)], files);
  await saveAnnotations(DIR, FEATURE, [comment("on-feature", 1)], files);
  let at = MAIN;
  const notes = notesFor(files, () => at);
  await until(() => notes.loaded() && notes.all().length === 1);
  expect(notes.all().map((a) => a.id)).toEqual(["on-main"]);

  at = FEATURE;
  await notes.refreshScope();
  await until(() => notes.loaded() && notes.all().map((a) => a.id).join() === "on-feature");
  expect(notes.scope()?.branch).toBe("feature");

  // Back: the main set is as it was.
  at = MAIN;
  await notes.refreshScope();
  await until(() => notes.loaded() && notes.all().map((a) => a.id).join() === "on-main");
  // Both sets are still on disk.
  expect(files.files.has(`${DIR}/${scopeFileName(MAIN)}`)).toBe(true);
  expect(files.files.has(`${DIR}/${scopeFileName(FEATURE)}`)).toBe(true);
  notes.dispose();
});

test("the same branch in two worktrees is one set; a detached HEAD is one per commit", async () => {
  const files = new MemoryFs();
  const a = repoScope("main", { root: "/wt/a", folder: "/wt/a" });
  const b = repoScope("main", { root: "/wt/b", folder: "/wt/b" });
  await saveAnnotations(DIR, a, [comment("shared", 0)], files);
  const notes = notesFor(files, () => b, () => ["main"], "/wt/b");
  await until(() => notes.loaded() && notes.all().length === 1);
  expect(notes.all().map((x) => x.id)).toEqual(["shared"]);

  const commitA = repoScope(null, { commit: "a".repeat(40), short: "aaaaaaaa" });
  const commitB = repoScope(null, { commit: "b".repeat(40), short: "bbbbbbbb" });
  await saveAnnotations(DIR, commitA, [comment("at-a", 0)], files);
  await saveAnnotations(DIR, commitB, [comment("at-b", 0)], files);
  let at = commitA;
  const detached = notesFor(files, () => at);
  await until(() => detached.loaded() && detached.all().length === 1);
  expect(detached.all().map((x) => x.id)).toEqual(["at-a"]);
  at = commitB;
  await detached.refreshScope();
  await until(() => detached.loaded() && detached.all().map((x) => x.id).join() === "at-b");
  notes.dispose();
  detached.dispose();
});

test("the scope menu shows the repository's other branches, and can remove one", async () => {
  const files = new MemoryFs();
  await saveAnnotations(DIR, MAIN, [comment("a", 0), comment("b", 1)], files);
  const gone = repoScope("gone", { commit: "9".repeat(40), short: "99999999" });
  await saveAnnotations(DIR, gone, [{ ...comment("c", 0), status: "resolved" }], files);
  const notes = notesFor(files, () => MAIN);
  await until(() => notes.loaded());
  await notes.loadScopes();
  const listed = notes.scopes().map((s) => [s.scope.branch, s.pending, s.handled]);
  expect(listed).toEqual([["gone", 0, 1], ["main", 2, 0]]);

  // A deleted branch's set stays readable from the menu.
  await notes.viewScope(gone);
  await until(() => notes.loaded() && notes.all().map((a) => a.id).join() === "c");
  expect(notes.viewingCurrent()).toBe(false);
  // Back to the branch HEAD is on.
  await notes.showCurrent();
  await until(() => notes.loaded() && notes.all().length === 2);
  expect(notes.viewingCurrent()).toBe(true);

  // The user removes the deleted branch's set.
  await notes.removeStoredScope(gone);
  await notes.loadScopes();
  expect(notes.scopes().map((s) => s.scope.branch)).toEqual(["main"]);
  expect(files.files.has(`${DIR}/${scopeFileName(gone)}`)).toBe(false);
  notes.dispose();
});

test("a branch renamed outside Comonad offers the old set once", async () => {
  const files = new MemoryFs();
  const old = repoScope("old-name");
  await saveAnnotations(DIR, old, [comment("kept", 0)], files);
  const renamed = repoScope("new-name", { commit: "7".repeat(40), short: "77777777" });
  let at = renamed;
  const notes = notesFor(files, () => at, () => ["new-name"]);
  await until(() => notes.loaded());
  // The repository has no branch `old-name` any more, and this worktree had its set.
  await until(() => notes.renameOffer() !== null);
  expect(notes.renameOffer()?.scope.branch).toBe("old-name");

  await notes.acceptRename();
  await until(() => notes.loaded() && notes.all().map((a) => a.id).join() === "kept");
  expect(files.files.has(`${DIR}/${scopeFileName(renamed)}`)).toBe(true);
  expect(files.files.has(`${DIR}/${scopeFileName(old)}`)).toBe(false);
  expect(notes.viewingCurrent()).toBe(true);
  notes.dispose();
});

test("a dismissed rename offer is not offered again", async () => {
  const files = new MemoryFs();
  const old = repoScope("old-name");
  await saveAnnotations(DIR, old, [comment("kept", 0)], files);
  const renamed = repoScope("new-name", { commit: "6".repeat(40), short: "66666666" });
  const notes = notesFor(files, () => renamed, () => ["new-name"]);
  await until(() => notes.renameOffer() !== null);
  notes.dismissRename();
  expect(notes.renameOffer()).toBe(null);
  await notes.refreshScope();
  expect(notes.renameOffer()).toBe(null);
  // The old set stays where it is.
  expect(files.files.has(`${DIR}/${scopeFileName(old)}`)).toBe(true);
  notes.dispose();
});

test("a folder outside a repository keeps one set per folder", async () => {
  const files = new MemoryFs();
  const scope = folderScope(FOLDER);
  await saveAnnotations(DIR, scope, [comment("a", 0)], files);
  const notes = notesFor(files, () => scope, () => []);
  await until(() => notes.loaded() && notes.all().length === 1);
  expect(notes.scope()?.kind).toBe("folder");
  expect(JSON.parse(files.files.get(`${DIR}/${scopeFileName(scope)}`)!).kind).toBe("folder");
  notes.dispose();
});

test("reopen makes a handled annotation pending again, without the agent's reply, in the store too", async () => {
  const files = new MemoryFs();
  await saveAnnotations(DIR, MAIN, [comment("a", 0), comment("b", 1)], files);
  const notes = notesFor(files, () => MAIN);
  await until(() => notes.loaded() && notes.all().length === 2);
  await markHandled(files, MAIN, "a", "Fixed it.");
  await notes.refresh();
  expect(notes.all()[0].reply).toBe("Fixed it.");

  notes.reopen("a");
  expect(notes.all().map((a) => [a.id, a.status, "reply" in a])).toEqual([
    ["a", "pending", false],
    ["b", "pending", false],
  ]);
  // Nothing to reopen: the list stays the same list.
  const before = notes.all();
  notes.reopen("b");
  notes.reopen("missing");
  expect(notes.all()).toBe(before);

  await notes.saved();
  const stored = JSON.parse(files.files.get(`${DIR}/${scopeFileName(MAIN)}`)!).annotations;
  expect(stored[0].status).toBe("pending");
  expect("reply" in stored[0]).toBe(false);
  notes.dispose();
});

test("a save keeps what another process changed in the store meanwhile", async () => {
  const files = new MemoryFs();
  await saveAnnotations(DIR, MAIN, [comment("a", 0), comment("b", 1)], files);
  const notes = notesFor(files, () => MAIN);
  await until(() => notes.loaded() && notes.all().length === 2);

  // The agent marks "a" handled; before the app has seen it, the user marks "b" sent and the app moves "a".
  await markHandled(files, MAIN, "a", "Done.");
  notes.setStatus(["b"], "sent");
  notes.replace({ ...comment("a", 0), range: { start: { line: 2, column: 0 }, end: { line: 2, column: 1 } } });
  await notes.saved();
  const stored = JSON.parse(files.files.get(`${DIR}/${scopeFileName(MAIN)}`)!).annotations;
  const byId = new Map<string, Annotation>(stored.map((a: Annotation) => [a.id, a] as [string, Annotation]));
  expect(byId.get("a")).toMatchObject({ status: "resolved", reply: "Done." });
  expect(byId.get("a")!.range.start.line).toBe(2);
  expect(byId.get("b")!.status).toBe("sent");
  notes.dispose();
});

test("dispose stops the polling, and saved waits for queued saves", async () => {
  const files = new MemoryFs();
  const notes = notesFor(files, () => MAIN);
  await until(() => notes.loaded());
  notes.add(comment("a", 0));
  await notes.saved();
  expect((await loadAnnotations(DIR, MAIN, files)).annotations.map((a) => a.id)).toEqual(["a"]);
  notes.dispose();
});

test("movePath follows a file or a folder rename, keeping every other annotation", () => {
  const notes = folderAnnotations(FOLDER, { dir: null });
  notes.add(comment("file", 0));
  notes.add({ ...comment("inside", 0), path: "docs/guide.md" });
  notes.add({ ...comment("nested", 0), path: "docs/deep/plan.md" });
  notes.add({ ...comment("other", 0), path: "notes.md" });

  notes.movePath("docs", "reference");
  expect(notes.all().map((a) => [a.id, a.path])).toEqual([
    ["file", "x.txt"],
    ["inside", "reference/guide.md"],
    ["nested", "reference/deep/plan.md"],
    ["other", "notes.md"],
  ]);

  notes.movePath("x.txt", "renamed.txt");
  expect(notes.all().map((a) => [a.id, a.path])).toEqual([
    ["file", "renamed.txt"],
    ["inside", "reference/guide.md"],
    ["nested", "reference/deep/plan.md"],
    ["other", "notes.md"],
  ]);
  notes.dispose();
});
