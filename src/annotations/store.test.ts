import { expect, test } from "nsh/test";
import { type Annotation, createAnnotation } from "./model";
import fs from "fs/promises";
import {
  type StoreFs,
  loadAnnotations,
  parseStoreFile,
  saveAnnotations,
  storeFileName,
  storeVersion,
  updateAnnotations,
} from "./store";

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
    const content = await this.readFile(from);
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
const STORE = `${DIR}/${storeFileName(FOLDER)}`;
const TEXT = "fn main() {\n    println!(\"hi\");\n}\n";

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

test("storeFileName is readable and tells folders apart", () => {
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
});

test("a store file that names another folder is neither loaded nor replaced", async () => {
  const files = new MemoryFs();
  const other = JSON.stringify({ version: 1, folder: "/somewhere/else", annotations: sample() });
  files.files.set(STORE, other);
  await expect(loadAnnotations(DIR, FOLDER, files)).rejects.toThrow("belongs to /somewhere/else");
  await expect(saveAnnotations(DIR, FOLDER, [], files)).rejects.toThrow("belongs to /somewhere/else");
  expect(files.files.get(STORE)).toBe(other);
  expect(files.writes).toEqual([]);
});

test("a folder without a store file has no annotations", async () => {
  const files = new MemoryFs();
  expect(await loadAnnotations(DIR, FOLDER, files)).toEqual({ annotations: [] });
});

test("annotations saved are loaded back as they were", async () => {
  const files = new MemoryFs();
  const annotations = sample();
  expect(await saveAnnotations(DIR, FOLDER, annotations, files)).toEqual({});
  expect(files.dirs.has(DIR)).toBe(true);
  expect(await loadAnnotations(DIR, FOLDER, files)).toEqual({ annotations });
  // Another folder's annotations are elsewhere.
  expect(await loadAnnotations(DIR, "/Users/me/Code/other", files)).toEqual({ annotations: [] });
});

test("a save writes a temporary file and renames it over the store file", async () => {
  const files = new MemoryFs();
  await saveAnnotations(DIR, FOLDER, sample(), files);
  await saveAnnotations(DIR, FOLDER, sample().slice(0, 1), files);
  expect(files.writes.length).toBe(2);
  for (const written of files.writes) expect(written).not.toBe(STORE);
  expect(files.renames.map(([, to]) => to)).toEqual([STORE, STORE]);
  expect([...files.files.keys()]).toEqual([STORE]);
  expect((await loadAnnotations(DIR, FOLDER, files)).annotations.map((a) => a.id)).toEqual(["c"]);
});

test("the store file names its folder", async () => {
  const files = new MemoryFs();
  await saveAnnotations(DIR, FOLDER, sample(), files);
  const data = JSON.parse(files.files.get(STORE)!);
  expect(data.version).toBe(1);
  expect(data.folder).toBe(FOLDER);
});

test("a store file that cannot be parsed is kept aside and reported", async () => {
  const files = new MemoryFs();
  files.files.set(STORE, "{ not json");
  const loaded = await loadAnnotations(DIR, FOLDER, files);
  expect(loaded.annotations).toEqual([]);
  expect(loaded.corrupt?.reason).toMatch(/^not JSON/);
  const keptAs = loaded.corrupt!.keptAs;
  expect(keptAs.startsWith(`${STORE}.corrupt-`)).toBe(true);
  expect(files.files.get(keptAs)).toBe("{ not json");
  expect(files.files.has(STORE)).toBe(false);

  // Saving afterwards leaves the kept file alone.
  await saveAnnotations(DIR, FOLDER, sample(), files);
  expect(files.files.get(keptAs)).toBe("{ not json");
});

test("a save over a store file that cannot be parsed keeps it aside first", async () => {
  const files = new MemoryFs();
  files.files.set(STORE, "garbage");
  const saved = await saveAnnotations(DIR, FOLDER, sample(), files);
  expect(saved.corrupt).toBeDefined();
  expect(files.files.get(saved.corrupt!.keptAs)).toBe("garbage");
  expect((await loadAnnotations(DIR, FOLDER, files)).annotations.length).toBe(3);
});

test("a store file with an invalid annotation is kept aside whole", async () => {
  const files = new MemoryFs();
  const bad = { version: 1, folder: FOLDER, annotations: [sample()[0], { ...sample()[1], status: "done" }] };
  files.files.set(STORE, JSON.stringify(bad));
  const loaded = await loadAnnotations(DIR, FOLDER, files);
  expect(loaded.annotations).toEqual([]);
  expect(loaded.corrupt?.reason).toBe('annotation 1: unknown status "done"');
  expect(files.files.get(loaded.corrupt!.keptAs)).toBe(JSON.stringify(bad));
});

test("parseStoreFile says what is wrong", () => {
  expect(() => parseStoreFile("[]")).toThrow("not a JSON object");
  expect(() => parseStoreFile('{"version":2,"annotations":[]}')).toThrow("unknown version 2");
  expect(() => parseStoreFile('{"version":1}')).toThrow("no folder");
  expect(() => parseStoreFile('{"version":1,"folder":"/f"}')).toThrow("no list of annotations");
  const noText = { ...sample()[0], text: undefined };
  expect(() => parseStoreFile(JSON.stringify({ version: 1, folder: "/f", annotations: [noText] }))).toThrow(
    "annotation 0: a comment without text",
  );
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
  await saveAnnotations(DIR, FOLDER, [], files);
  const [c, d, i] = sample();
  // Started together, each sees what the one before it stored.
  await Promise.all([c, d, i].map((a) => updateAnnotations(DIR, FOLDER, (stored) => [...stored, a], files)));
  expect((await loadAnnotations(DIR, FOLDER, files)).annotations.map((a) => a.id).sort()).toEqual(["c", "d", "i"]);
  // The lock is given back, also when the change throws.
  await expect(
    updateAnnotations(DIR, FOLDER, () => {
      throw new Error("no");
    }, files),
  ).rejects.toThrow("no");
  expect([...files.dirs]).toEqual([DIR]);
});

test("updateAnnotations waits for a lock someone else holds, and breaks one left behind", async () => {
  const files = new MemoryFs();
  const lock = `${STORE}.lock`;
  files.dirs.add(lock);
  files.mtimes.set(lock, Date.now());
  let done = false;
  const update = updateAnnotations(DIR, FOLDER, () => sample(), files).then((r) => {
    done = true;
    return r;
  });
  await new Promise((r) => setTimeout(r, 50));
  expect(done).toBe(false);
  await files.rmdir(lock);
  const { annotations, version } = await update;
  expect(annotations.length).toBe(3);
  expect(version).toEqual(await storeVersion(DIR, FOLDER, files));

  // A lock older than ten seconds was left by a process that ended holding it.
  files.dirs.add(lock);
  files.mtimes.set(lock, Date.now() - 60_000);
  await updateAnnotations(DIR, FOLDER, () => [], files);
  expect(files.dirs.has(lock)).toBe(false);
});

test("the store's lock works on disk", async () => {
  const dir = `/tmp/comonad-tests/store-lock-${crypto.randomUUID()}`;
  const [c, d, i] = sample();
  await Promise.all([c, d, i].map((a) => updateAnnotations(dir, FOLDER, (stored) => [...stored, a])));
  expect((await loadAnnotations(dir, FOLDER)).annotations.length).toBe(3);
  // Only the store file is left: no lock, no temporary file.
  expect(await fs.readdir(dir)).toEqual([storeFileName(FOLDER)]);
  expect(await storeVersion(dir, "/elsewhere")).toBe(null);
});
