import { expect, test } from "nsh/test";
import { folderAnnotations } from "./folder";
import { type Annotation, type Comment, createAnnotation } from "./model";
import { type StoreFs, loadAnnotations, saveAnnotations, storeFileName, updateAnnotations } from "./store";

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
    this.files.set(to, await this.readFile(from));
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
const STORE = `${DIR}/${storeFileName(FOLDER)}`;
const TEXT = "a\nb\nc\n";

const comment = (id: string, line: number, text = "note"): Comment =>
  createAnnotation({
    path: "x.txt",
    text: TEXT,
    range: { start: { line, column: 0 }, end: { line, column: 1 } },
    content: { kind: "comment", text },
    id,
  }) as Comment;

async function until(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 100 && !condition(); i++) await new Promise((r) => setTimeout(r, 5));
  expect(condition()).toBe(true);
}

test("reads the folder's store, and saves every change to it", async () => {
  const files = new MemoryFs();
  await saveAnnotations(DIR, FOLDER, [comment("one", 0)], files);
  const notes = folderAnnotations(FOLDER, { dir: DIR, files });
  await until(() => notes.loaded());
  expect(notes.all().map((a) => a.id)).toEqual(["one"]);

  notes.add(comment("two", 1));
  notes.replace({ ...comment("one", 0), text: "changed" });
  notes.remove("two");
  await notes.saved();
  const stored = JSON.parse(files.files.get(STORE)!);
  expect(stored.folder).toBe(FOLDER);
  expect(stored.annotations.map((a: { id: string; text: string }) => [a.id, a.text])).toEqual([["one", "changed"]]);
});

test("an annotation made before the store is read is kept with the stored ones", async () => {
  const files = new MemoryFs();
  await saveAnnotations(DIR, FOLDER, [comment("old", 0)], files);
  const notes = folderAnnotations(FOLDER, { dir: DIR, files });
  notes.add(comment("new", 1));
  await until(() => notes.loaded());
  await notes.saved();
  expect(notes.all().map((a) => a.id)).toEqual(["old", "new"]);
  expect(JSON.parse(files.files.get(STORE)!).annotations).toHaveLength(2);
});

test("a store of another folder is reported and never written", async () => {
  const files = new MemoryFs();
  files.files.set(STORE, JSON.stringify({ version: 1, folder: "/elsewhere", annotations: [] }));
  const notes = folderAnnotations(FOLDER, { dir: DIR, files });
  await until(() => notes.loaded());
  expect(notes.error()).toContain("/elsewhere");
  notes.add(comment("x", 0));
  await notes.saved();
  expect(JSON.parse(files.files.get(STORE)!).folder).toBe("/elsewhere");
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
});

test("setStatus changes the status of the given annotations and saves it", async () => {
  const files = new MemoryFs();
  const notes = folderAnnotations(FOLDER, { dir: DIR, files });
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
  const stored = JSON.parse(files.files.get(STORE)!);
  expect(stored.annotations.map((a: { id: string; status: string }) => [a.id, a.status])).toEqual(status());
});

// What comonad-mcp does when an agent marks an annotation handled.
const markHandled = (files: MemoryFs, id: string, reply: string) =>
  updateAnnotations(DIR, FOLDER, (stored) => stored.map((a) => (a.id === id ? { ...a, status: "resolved", reply } : a)), files);

test("what another process changes in the store comes into the list", async () => {
  const files = new MemoryFs();
  await saveAnnotations(DIR, FOLDER, [comment("a", 0), comment("b", 1)], files);
  const notes = folderAnnotations(FOLDER, { dir: DIR, files, pollMs: 0 });
  await until(() => notes.loaded());
  const before = notes.all();
  await notes.refresh();
  expect(notes.all()).toBe(before);

  await markHandled(files, "a", "Fixed it.");
  await notes.refresh();
  expect(notes.all().map((a) => [a.id, a.status, a.reply])).toEqual([
    ["a", "resolved", "Fixed it."],
    ["b", "pending", undefined],
  ]);
  expect(notes.all()[1]).toBe(before[1]);
});

test("reopen makes a handled annotation pending again, without the agent's reply, in the store too", async () => {
  const files = new MemoryFs();
  await saveAnnotations(DIR, FOLDER, [comment("a", 0), comment("b", 1)], files);
  const notes = folderAnnotations(FOLDER, { dir: DIR, files, pollMs: 0 });
  await until(() => notes.loaded());
  await markHandled(files, "a", "Fixed it.");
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
  const stored = JSON.parse(files.files.get(STORE)!).annotations;
  expect(stored[0].status).toBe("pending");
  expect("reply" in stored[0]).toBe(false);
});

test("a save keeps what another process changed in the store meanwhile", async () => {
  const files = new MemoryFs();
  await saveAnnotations(DIR, FOLDER, [comment("a", 0), comment("b", 1)], files);
  const notes = folderAnnotations(FOLDER, { dir: DIR, files, pollMs: 0 });
  await until(() => notes.loaded());

  // The agent marks "a" handled; before the app has seen it, the user marks "b" sent and the app moves "a".
  await markHandled(files, "a", "Fixed it.");
  notes.setStatus(["b"], "sent");
  await notes.anchorFile("x.txt", "new\n" + TEXT);
  await notes.saved();

  const stored = (await loadAnnotations(DIR, FOLDER, files)).annotations;
  const view = (list: readonly Annotation[]) =>
    list.map((a) => [a.id, a.status, a.reply, a.range.start.line]);
  expect(view(stored)).toEqual([
    ["a", "resolved", "Fixed it.", 1],
    ["b", "sent", undefined, 2],
  ]);
  expect(view(notes.all())).toEqual(view(stored));
});

test("the store is polled until disposed", async () => {
  const files = new MemoryFs();
  await saveAnnotations(DIR, FOLDER, [comment("a", 0)], files);
  const notes = folderAnnotations(FOLDER, { dir: DIR, files, pollMs: 10 });
  await until(() => notes.loaded());
  await markHandled(files, "a", "Done.");
  await until(() => notes.all()[0].status === "resolved");

  notes.dispose();
  await updateAnnotations(DIR, FOLDER, (stored) => stored.map((a) => ({ ...a, status: "pending" as const })), files);
  await new Promise((r) => setTimeout(r, 50));
  expect(notes.all()[0].status).toBe("resolved");
});
