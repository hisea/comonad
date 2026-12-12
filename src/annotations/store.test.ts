import { expect } from "nsh/test";
import { type Annotation, createAnnotation } from "./model";
import { folderScope, type Scope, scopeKey } from "./scope";
import {
  type StoreFs,
  loadAnnotations,
  parseStoreFile,
  removeScope,
  saveAnnotations,
  scopeFileName,
  storeFileName,
  storeVersion,
  updateAnnotations,
} from "./store";
import { test } from "../testing/testing";

// Headless tests may not write to disk, so the store runs on files in memory.
class MemoryFs implements StoreFs {
  files = new Map<string, string>();
  dirs = new Set<string>();
  writes: string[] = [];
  renames: [string, string][] = [];
  mtimes = new Map<string, number>();
  clock = 1;

  async readFile(path: string): Promise<string> {
    const content = this.files.get(path);
    if (content === undefined) throw Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" });
    return content;
  }
  async writeFile(path: string, data: string): Promise<void> {
    this.writes.push(path);
    this.files.set(path, data);
    this.mtimes.set(path, this.clock++);
  }
  async rename(from: string, to: string): Promise<void> {
    const content = this.files.get(from);
    if (content === undefined) throw Object.assign(new Error(`ENOENT: ${from}`), { code: "ENOENT" });
    this.renames.push([from, to]);
    this.files.delete(from);
    this.files.set(to, content);
    this.mtimes.set(to, this.mtimes.get(from) ?? this.clock++);
  }
  async mkdir(path: string, options?: { recursive: true }): Promise<void> {
    if (!options?.recursive && this.dirs.has(path)) throw Object.assign(new Error(`EEXIST: ${path}`), { code: "EEXIST" });
    this.dirs.add(path);
    this.mtimes.set(path, Date.now());
  }
  async rmdir(path: string): Promise<void> {
    if (!this.dirs.delete(path)) throw Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" });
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
const FOLDER = "/Users/me/Code/project";
const REPO = "/Users/me/Code/project/.git";
const TEXT = "fn main() {\n    println!(\"hi\");\n}\n";

/** A repository scope: `branch` on a commit, or a detached HEAD at it. */
function repoScope(
  branch: string | null,
  options: { commit?: string; short?: string; root?: string; folder?: string; repo?: string } = {},
): Scope {
  const commit = options.commit ?? "0123456789abcdef0123456789abcdef01234567";
  return {
    state: "ok",
    message: "",
    kind: "repo",
    repo: options.repo ?? REPO,
    folder: options.folder ?? FOLDER,
    root: options.root ?? FOLDER,
    branch,
    detached: branch === null,
    commit,
    short: options.short ?? commit.slice(0, 8),
  };
}

const FOLDER_SCOPE = folderScope(FOLDER);
const STORE = `${DIR}/${scopeFileName(FOLDER_SCOPE)}`;

function sample(): Annotation[] {
  const range = (l1: number, c1: number, l2: number, c2: number) => ({
    start: { line: l1, column: c1 },
    end: { line: l2, column: c2 },
  });
  const make = (id: string, r: ReturnType<typeof range>, content: Parameters<typeof createAnnotation>[0]["content"]) =>
    createAnnotation({ path: "src/main.rs", text: TEXT, range: r, content, id, now: new Date(Date.UTC(2026, 11, 10)) });
  return [
    make("c", range(1, 4, 1, 21), { kind: "comment", text: "Use the logger." }),
    { ...make("d", range(1, 0, 2, 0), { kind: "deletion" }), status: "sent" },
    { ...make("i", range(2, 1, 2, 1), { kind: "insertion", text: "\n// end", note: "mark the end" }), status: "resolved" },
  ];
}

test("storeFileName is readable and tells scopes apart", () => {
  expect(storeFileName(FOLDER)).toMatch(/^Users-me-Code-project-[0-9a-f]{64}\.json$/);
  // comonad-mcp names it the same (ext/comonad-native/src/mcp/store.rs checks this name too).
  expect(storeFileName("/Users/me/project")).toBe(
    "Users-me-project-8779b387e6b0f90a33ebde9693f1e59fd750ec3c2df5d78aed6505e3971f119e.json",
  );
  expect(storeFileName("/a/b-c")).not.toBe(storeFileName("/a-b/c"));
  expect(storeFileName("/")).toMatch(/^root-[0-9a-f]{64}\.json$/);
  // Long paths with the same end, whose 32-bit FNV-1a hashes are equal.
  const end = "x".repeat(80);
  expect(storeFileName(`/tmp/ay7lflvxgcs7/${end}`)).not.toBe(storeFileName(`/tmp/ybg19s663o2b/${end}`));
  // A repository's set is named by its branch (or commit), apart from the folder's.
  expect(scopeFileName(repoScope("main"))).not.toBe(scopeFileName(FOLDER_SCOPE));
  expect(scopeFileName(repoScope("main"))).not.toBe(scopeFileName(repoScope("other")));
  expect(scopeFileName(repoScope(null))).not.toBe(scopeFileName(repoScope(null, { commit: "f".repeat(40) })));
  // The folder's key is its path, as store files always were.
  expect(scopeFileName(FOLDER_SCOPE)).toBe(storeFileName(FOLDER));
});

test("a store file that names another scope is neither loaded nor replaced", async () => {
  const files = new MemoryFs();
  const scope = repoScope("main");
  const file = `${DIR}/${scopeFileName(scope)}`;
  const other = JSON.stringify({
    version: 2,
    kind: "repo",
    repo: REPO,
    folder: FOLDER,
    root: FOLDER,
    branch: "other",
    commit: "abc",
    short: "abc",
    worktrees: [FOLDER],
    annotations: sample(),
  });
  files.files.set(file, other);
  await expect(loadAnnotations(DIR, scope, files)).rejects.toThrow("belongs to other, not main");
  await expect(saveAnnotations(DIR, scope, [], files)).rejects.toThrow("belongs to other, not main");
  expect(files.files.get(file)).toBe(other);
  // Only the failed read of the set itself: nothing was renamed or written.
  expect(files.writes).toEqual([]);
});

test("a scope without a store file has no annotations", async () => {
  const files = new MemoryFs();
  expect(await loadAnnotations(DIR, repoScope("main"), files)).toEqual({ annotations: [] });
});

test("annotations saved are loaded back as they were, with the scope recorded", async () => {
  const files = new MemoryFs();
  const annotations = sample();
  const scope = repoScope("main", { root: "/Users/me/Code/project" });
  expect(await saveAnnotations(DIR, scope, annotations, files)).toEqual({});
  expect(files.dirs.has(DIR)).toBe(true);
  expect(await loadAnnotations(DIR, scope, files)).toEqual({ annotations });
  const stored = JSON.parse(files.files.get(`${DIR}/${scopeFileName(scope)}`)!);
  expect(stored.version).toBe(2);
  expect(stored).toMatchObject({
    kind: "repo",
    repo: REPO,
    folder: FOLDER,
    root: FOLDER,
    branch: "main",
    commit: scope.commit,
    short: scope.short,
    worktrees: [FOLDER],
  });
  // Another branch's annotations are elsewhere.
  expect(await loadAnnotations(DIR, repoScope("other"), files)).toEqual({ annotations: [] });
});

test("two branches of one folder keep separate sets, and a checkout switches between them", async () => {
  const files = new MemoryFs();
  const main = repoScope("main");
  const feature = repoScope("feature", { commit: "f".repeat(40) });
  await saveAnnotations(DIR, main, [sample()[0]], files);
  await saveAnnotations(DIR, feature, [sample()[2]], files);
  expect(await loadAnnotations(DIR, main, files)).toEqual({ annotations: [sample()[0]] });
  expect(await loadAnnotations(DIR, feature, files)).toEqual({ annotations: [sample()[2]] });
  // The same branch in another worktree is the same set.
  const otherWorktree = repoScope("main", { root: "/Users/me/wt", folder: "/Users/me/wt" });
  expect((await loadAnnotations(DIR, otherWorktree, files)).annotations.map((a) => a.id)).toEqual(["c"]);
  // Detached: the commit names the set.
  const detached = repoScope(null, { commit: "e".repeat(40) });
  expect(await loadAnnotations(DIR, detached, files)).toEqual({ annotations: [] });
  await saveAnnotations(DIR, detached, [sample()[1]], files);
  expect((await loadAnnotations(DIR, detached, files)).annotations.map((a) => a.id)).toEqual(["d"]);
  // Its commit is part of the key: another commit is another set.
  expect((await loadAnnotations(DIR, repoScope(null, { commit: "a".repeat(40) }), files)).annotations).toEqual([]);
});

test("a save writes a temporary file and renames it over the store file", async () => {
  const files = new MemoryFs();
  const scope = repoScope("main");
  const file = `${DIR}/${scopeFileName(scope)}`;
  await saveAnnotations(DIR, scope, sample(), files);
  await saveAnnotations(DIR, scope, sample().slice(0, 1), files);
  expect(files.writes.length).toBe(2);
  for (const written of files.writes) expect(written).not.toBe(file);
  expect(files.renames.map(([, to]) => to)).toEqual([file, file]);
  expect([...files.files.keys()]).toEqual([file]);
  expect((await loadAnnotations(DIR, scope, files)).annotations.map((a) => a.id)).toEqual(["c"]);
});

test("a folder's store file keeps its name and moves to the new shape on save", async () => {
  const files = new MemoryFs();
  const old = { version: 1, folder: FOLDER, annotations: sample() };
  files.files.set(STORE, JSON.stringify(old));
  // A folder outside a repository reads its old file as it is.
  expect((await loadAnnotations(DIR, FOLDER_SCOPE, files)).annotations.map((a) => a.id)).toEqual(["c", "d", "i"]);
  await saveAnnotations(DIR, FOLDER_SCOPE, sample(), files);
  const stored = JSON.parse(files.files.get(STORE)!);
  expect(stored.version).toBe(2);
  expect(stored.kind).toBe("folder");
  expect(stored.folder).toBe(FOLDER);
  expect(stored.branch).toBe(null);
});

test("an old per-folder store is moved to the branch checked out, kept as a backup", async () => {
  const files = new MemoryFs();
  const legacy = JSON.stringify({ version: 1, folder: FOLDER, annotations: sample() });
  files.files.set(STORE, legacy);
  const scope = repoScope("main");
  const loaded = await loadAnnotations(DIR, scope, files);
  expect(loaded.annotations.map((a) => a.id)).toEqual(["c", "d", "i"]);
  const target = `${DIR}/${scopeFileName(scope)}`;
  const stored = JSON.parse(files.files.get(target)!);
  expect(stored).toMatchObject({ version: 2, kind: "repo", repo: REPO, branch: "main", worktrees: [FOLDER] });
  // The old file is out of the way, under a backup name, whole.
  expect(files.files.has(STORE)).toBe(false);
  const backup = [...files.files.keys()].find((p) => p.startsWith(`${STORE}.migrated-`))!;
  expect(backup).toBeDefined();
  expect(files.files.get(backup)).toBe(legacy);
  // No annotation is lost, and later saves keep them.
  expect(await loadAnnotations(DIR, scope, files)).toEqual({ annotations: sample() });
});

test("an old store left under its staging name by a crash is recovered", async () => {
  const files = new MemoryFs();
  const legacy = JSON.stringify({ version: 1, folder: FOLDER, annotations: sample() });
  const staging = `${STORE}.migrating-crash`;
  files.files.set(staging, legacy);
  const scope = repoScope("main");
  const loaded = await loadAnnotations(DIR, scope, files);
  expect(loaded.annotations.map((a) => a.id)).toEqual(["c", "d", "i"]);
  expect(files.files.has(staging)).toBe(false);
  expect(files.files.has(STORE)).toBe(false);
  const target = `${DIR}/${scopeFileName(scope)}`;
  expect(JSON.parse(files.files.get(target)!).branch).toBe("main");
  // The old file is kept as a backup once the scoped file is written.
  expect([...files.files.keys()].some((p) => p.startsWith(`${STORE}.migrated-`))).toBe(true);
});

test("a folder's old store left under its staging name by a crash is recovered", async () => {
  const files = new MemoryFs();
  const legacy = JSON.stringify({ version: 1, folder: FOLDER, annotations: sample() });
  files.files.set(`${STORE}.migrating-crash`, legacy);
  const loaded = await loadAnnotations(DIR, FOLDER_SCOPE, files);
  expect(loaded.annotations.map((a) => a.id)).toEqual(["c", "d", "i"]);
  expect(files.files.has(`${STORE}.migrating-crash`)).toBe(false);
  expect(files.files.get(STORE)).toBe(legacy);
});

test("a staging file whose target was written becomes a backup, never revived", async () => {
  const files = new MemoryFs();
  const scope = repoScope("main");
  await saveAnnotations(DIR, scope, sample(), files);
  const target = `${DIR}/${scopeFileName(scope)}`;
  const before = files.files.get(target)!;
  const hash = crypto.createHash("sha256").update(scopeFileName(scope)).digest("hex");
  const staging = `${STORE}.migrating-${hash}-crash`;
  files.files.set(staging, JSON.stringify({ version: 1, folder: FOLDER, annotations: [sample()[0]] }));

  const loaded = await loadAnnotations(DIR, scope, files);
  expect(loaded.annotations.map((a) => a.id)).toEqual(["c", "d", "i"]);
  // The migration had finished: the staging file becomes a backup.
  expect(files.files.get(target)).toBe(before);
  expect(files.files.has(staging)).toBe(false);
  expect([...files.files.keys()].some((p) => p.startsWith(`${STORE}.migrated-`))).toBe(true);
});

test("a removed set does not come back from a staging file whose target was removed", async () => {
  const files = new MemoryFs();
  const scope = repoScope("main");
  await saveAnnotations(DIR, scope, sample(), files);
  const target = `${DIR}/${scopeFileName(scope)}`;
  const hash = crypto.createHash("sha256").update(scopeFileName(scope)).digest("hex");
  const staging = `${STORE}.migrating-${hash}-crash`;
  files.files.set(staging, JSON.stringify({ version: 1, folder: FOLDER, annotations: sample() }));

  await removeScope(DIR, scope, files);
  expect(files.files.has(target)).toBe(false);
  expect(files.files.has(staging)).toBe(false);
  const again = await loadAnnotations(DIR, scope, files);
  expect(again.annotations).toEqual([]);
  expect(files.files.has(target)).toBe(false);
  expect(files.files.has(STORE)).toBe(false);
});

test("a staging file whose target was not written is migrated once", async () => {
  const files = new MemoryFs();
  const scope = repoScope("main");
  const target = `${DIR}/${scopeFileName(scope)}`;
  const hash = crypto.createHash("sha256").update(scopeFileName(scope)).digest("hex");
  const staging = `${STORE}.migrating-${hash}-crash`;
  files.files.set(staging, JSON.stringify({ version: 1, folder: FOLDER, annotations: sample() }));

  const loaded = await loadAnnotations(DIR, scope, files);
  expect(loaded.annotations.map((a) => a.id)).toEqual(["c", "d", "i"]);
  expect(files.files.has(staging)).toBe(false);
  expect(JSON.parse(files.files.get(target)!).branch).toBe("main");
  expect([...files.files.keys()].some((p) => p.startsWith(`${STORE}.migrated-`))).toBe(true);
  // Once is enough: a second read does not migrate anything again.
  expect((await loadAnnotations(DIR, scope, files)).annotations.map((a) => a.id)).toEqual(["c", "d", "i"]);
});

test("a staging file from another worktree's legacy store is finished with this target", async () => {
  const files = new MemoryFs();
  const scope = repoScope("main");
  await saveAnnotations(DIR, scope, sample(), files);
  const target = `${DIR}/${scopeFileName(scope)}`;
  const before = files.files.get(target)!;
  const otherLegacy = `${DIR}/${storeFileName("/Users/me/other-worktree")}`;
  const hash = crypto.createHash("sha256").update(scopeFileName(scope)).digest("hex");
  const staging = `${otherLegacy}.migrating-${hash}-crash`;
  files.files.set(staging, JSON.stringify({ version: 1, folder: "/Users/me/other-worktree", annotations: sample() }));

  expect((await loadAnnotations(DIR, scope, files)).annotations.map((a) => a.id)).toEqual(["c", "d", "i"]);
  expect(files.files.get(target)).toBe(before);
  expect(files.files.has(staging)).toBe(false);
  expect([...files.files.keys()].some((p) => p.startsWith(`${otherLegacy}.migrated-`))).toBe(true);

  // Removing the shared set finishes it too, so another worktree cannot revive it.
  const scopeA = repoScope("main", { folder: "/Users/me/other-worktree", root: "/Users/me/other-worktree" });
  const stagingAgain = `${otherLegacy}.migrating-${hash}-crash2`;
  files.files.set(stagingAgain, JSON.stringify({ version: 1, folder: "/Users/me/other-worktree", annotations: sample() }));
  await removeScope(DIR, scope, files);
  expect(files.files.has(target)).toBe(false);
  expect(files.files.has(stagingAgain)).toBe(false);
  expect((await loadAnnotations(DIR, scopeA, files)).annotations).toEqual([]);
  expect(files.files.has(target)).toBe(false);
  expect(files.files.has(otherLegacy)).toBe(false);
});

test("only one branch claims an old per-folder store", async () => {
  const files = new MemoryFs();
  const legacy = JSON.stringify({ version: 1, folder: FOLDER, annotations: sample() });
  files.files.set(STORE, legacy);
  const [a, b] = await Promise.all([
    loadAnnotations(DIR, repoScope("main"), files),
    loadAnnotations(DIR, repoScope("other", { commit: "b".repeat(40) }), files),
  ]);
  // One got the annotations, the other started empty; they never share a set.
  const counts = [a.annotations.length, b.annotations.length].sort();
  expect(counts).toEqual([0, 3]);
});

test("a store file that cannot be parsed is kept aside and reported", async () => {
  const files = new MemoryFs();
  const scope = repoScope("main");
  const file = `${DIR}/${scopeFileName(scope)}`;
  files.files.set(file, "{ not json");
  const loaded = await loadAnnotations(DIR, scope, files);
  expect(loaded.annotations).toEqual([]);
  expect(loaded.corrupt?.reason).toMatch(/^not JSON/);
  const keptAs = loaded.corrupt!.keptAs;
  expect(keptAs.startsWith(`${file}.corrupt-`)).toBe(true);
  expect(files.files.get(keptAs)).toBe("{ not json");
  expect(files.files.has(file)).toBe(false);

  // Saving afterwards leaves the kept file alone.
  await saveAnnotations(DIR, scope, sample(), files);
  expect(files.files.get(keptAs)).toBe("{ not json");
});

test("a save over a store file that cannot be parsed keeps it aside first", async () => {
  const files = new MemoryFs();
  const scope = repoScope("main");
  const file = `${DIR}/${scopeFileName(scope)}`;
  files.files.set(file, "garbage");
  const saved = await saveAnnotations(DIR, scope, sample(), files);
  expect(saved.corrupt).toBeDefined();
  expect(files.files.get(saved.corrupt!.keptAs)).toBe("garbage");
  expect((await loadAnnotations(DIR, scope, files)).annotations.length).toBe(3);
});

test("a store file with an invalid annotation is kept aside whole", async () => {
  const files = new MemoryFs();
  const scope = repoScope("main");
  const file = `${DIR}/${scopeFileName(scope)}`;
  const bad = {
    version: 2,
    kind: "repo",
    repo: REPO,
    folder: FOLDER,
    root: FOLDER,
    branch: "main",
    commit: "abc",
    short: "abc",
    worktrees: [FOLDER],
    annotations: [sample()[0], { ...sample()[1], status: "done" }],
  };
  files.files.set(file, JSON.stringify(bad));
  const loaded = await loadAnnotations(DIR, scope, files);
  expect(loaded.annotations).toEqual([]);
  expect(loaded.corrupt?.reason).toBe('annotation 1: unknown status "done"');
  expect(files.files.get(loaded.corrupt!.keptAs)).toBe(JSON.stringify(bad));
});

test("parseStoreFile says what is wrong", () => {
  expect(() => parseStoreFile("[]")).toThrow("not a JSON object");
  expect(() => parseStoreFile('{"version":3,"annotations":[]}')).toThrow("unknown version 3");
  expect(() => parseStoreFile('{"version":2}')).toThrow("no kind");
  expect(() => parseStoreFile('{"version":1}')).toThrow("no folder");
  expect(() => parseStoreFile('{"version":1,"folder":"/f"}')).toThrow("no list of annotations");
  const noText = { ...sample()[0], text: undefined };
  expect(() => parseStoreFile(JSON.stringify({ version: 1, folder: "/f", annotations: [noText] }))).toThrow(
    "annotation 0: a comment without text",
  );
  const v2 = (a: object) =>
    JSON.stringify({
      version: 2,
      kind: "folder",
      repo: "",
      folder: "/f",
      root: "/f",
      branch: null,
      commit: "",
      short: "",
      worktrees: ["/f"],
      annotations: [a],
    });
  expect(() => parseStoreFile(v2(noText))).toThrow("annotation 0: a comment without text");
});

test("a reply is text when there is one", () => {
  const file = (a: object) => JSON.stringify({ version: 1, folder: "/f", annotations: [a] });
  expect(parseStoreFile(file({ ...sample()[2], reply: "Added it." })).annotations[0].reply).toBe("Added it.");
  expect(() => parseStoreFile(file({ ...sample()[2], reply: 3 }))).toThrow("annotation 0: a reply that is not text");
});

test("a comment on removed code, and the base of the diff it was made on, are kept", () => {
  const file = (a: object) => JSON.stringify({ version: 1, folder: "/f", annotations: [a] });
  const removed = { ...sample()[0], removed: true, base: "main" };
  expect(parseStoreFile(file(removed)).annotations[0]).toEqual(removed);
  expect(() => parseStoreFile(file({ ...removed, removed: false }))).toThrow("annotation 0: a removed mark that is not true");
  expect(() => parseStoreFile(file({ ...removed, base: 1 }))).toThrow("annotation 0: a base that is not text");
});

test("updateAnnotations changes what the store has under its lock, one change after the other", async () => {
  const files = new MemoryFs();
  const scope = repoScope("main");
  await saveAnnotations(DIR, scope, [], files);
  const [c, d, i] = sample();
  // Started together, each sees what the one before it stored.
  await Promise.all([c, d, i].map((a) => updateAnnotations(DIR, scope, (stored) => [...stored, a], files)));
  expect((await loadAnnotations(DIR, scope, files)).annotations.map((a) => a.id).sort()).toEqual(["c", "d", "i"]);
  // The lock is given back, also when the change throws.
  await expect(
    updateAnnotations(DIR, scope, () => {
      throw new Error("no");
    }, files),
  ).rejects.toThrow("no");
  expect(files.dirs.has(`${DIR}/${scopeFileName(scope)}.lock`)).toBe(false);
});

test("the version changes when the store changes, and not before anything is written", async () => {
  const files = new MemoryFs();
  const scope = repoScope("main");
  expect(await storeVersion(DIR, scope, files)).toBe(null);
  const update = updateAnnotations(DIR, scope, () => sample(), files).then((r) => {
    expect(r.annotations.length).toBe(3);
    return r.version;
  });
  expect(await storeVersion(DIR, scope, files)).toBe(null);
  const version = await update;
  expect(version).toEqual(await storeVersion(DIR, scope, files));
  // Another save gives another version.
  await updateAnnotations(DIR, scope, () => [], files);
  expect(await storeVersion(DIR, scope, files)).not.toEqual(version);
});

test("the store of the app's data directory is where both the app and comonad-mcp look", async () => {
  const dir = `/tmp/comonad-tests/store-test-${crypto.randomUUID()}`;
  const scope = repoScope("main");
  await saveAnnotations(dir, scope, sample());
  expect((await loadAnnotations(dir, scope)).annotations.length).toBe(3);
  expect(await storeVersion(dir, repoScope("other"))).toBe(null);
});
