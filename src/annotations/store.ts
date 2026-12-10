// The annotation store: one JSON file per open folder, in the app's data
// directory, never inside the folder itself. Writes go to a temporary file that
// is then renamed over the store file, so a crash leaves the old file or the
// new one, never half of one. A store file that cannot be read as annotations
// is moved aside, under another name, and reported; it is never overwritten.
//
// The app is not the only writer: the MCP server (`comonad-mcp`, in
// `ext/comonad-native`) changes the same files. A change takes the store's
// lock, the directory `<store file>.lock`, which both take; it reads the file
// again under the lock and writes what it read with the change made.

import fs from "fs/promises";
import path from "path";
import process from "process";
import { type Annotation, type Position, type Range, STATUSES } from "./model";

/** The file operations the store needs: `fs/promises` has them. */
export interface StoreFs {
  readFile(path: string, encoding: "utf8"): Promise<string>;
  writeFile(path: string, data: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  /** Without `recursive`, fails with `EEXIST` when the directory is there. */
  mkdir(path: string, options?: { recursive: true }): Promise<unknown>;
  rmdir(path: string): Promise<void>;
  stat(path: string): Promise<{ mtimeMs: number; size: number }>;
}

/** Where the store files are: `annotations` in the data directory (the app's by default), or null when there is none. */
export function defaultStoreDir(dataDir: string | null | undefined = process.dataDir): string | null {
  return dataDir ? path.join(dataDir, "annotations") : null;
}

/**
 * The store file's name for the folder at absolute path `folder`: the end of
 * the path made readable as a name, then the SHA-256 of the exact path, so that
 * two folders do not share a file (as "/a/b-c" and "/a-b/c", or two long paths
 * with the same end, would without it). The file also records its folder, and
 * the store refuses a file that names another one.
 */
export function storeFileName(folder: string): string {
  const readable = folder
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(-80);
  const hash = crypto.createHash("sha256").update(folder).digest("hex");
  return `${readable || "root"}-${hash}.json`;
}

const VERSION = 1;

export interface StoreFile {
  version: number;
  /** The folder the annotations belong to, to tell which file is which by reading it. */
  folder: string;
  annotations: Annotation[];
}

export interface Loaded {
  annotations: Annotation[];
  /** Set when the store file could not be read as annotations: where it was moved and why. */
  corrupt?: { keptAs: string; reason: string };
}

/**
 * Reads the annotations of the folder at absolute path `folder`: none when it
 * has no store file yet, and none, with `corrupt` set, when its store file
 * could not be read as annotations and was moved aside.
 */
export async function loadAnnotations(dir: string, folder: string, files: StoreFs = fs): Promise<Loaded> {
  const file = path.join(dir, storeFileName(folder));
  let raw: string;
  try {
    raw = await files.readFile(file, "utf8");
  } catch (e) {
    if ((e as { code?: string }).code === "ENOENT") return { annotations: [] };
    throw e;
  }
  let stored: StoreFile | null = null;
  let reason = "";
  try {
    stored = parseStoreFile(raw);
  } catch (e) {
    reason = e instanceof Error ? e.message : String(e);
  }
  if (stored) {
    // Another folder's file under this name: neither read nor replace it.
    if (stored.folder !== folder) {
      throw new Error(`the store file ${file} belongs to ${stored.folder}, not ${folder}`);
    }
    return { annotations: stored.annotations };
  }
  const keptAs = `${file}.corrupt-${timestamp()}-${crypto.randomUUID().slice(0, 8)}`;
  await files.rename(file, keptAs);
  return { annotations: [], corrupt: { keptAs, reason } };
}

/**
 * Replaces the stored annotations of the folder at absolute path `folder` with
 * `annotations`. A store file there that cannot be read as annotations is
 * first moved aside, as `loadAnnotations` does, and reported.
 */
export async function saveAnnotations(
  dir: string,
  folder: string,
  annotations: readonly Annotation[],
  files: StoreFs = fs,
): Promise<{ corrupt?: Loaded["corrupt"] }> {
  const { corrupt } = await updateAnnotations(dir, folder, () => annotations, files);
  return corrupt ? { corrupt } : {};
}

/**
 * Changes the stored annotations of the folder at absolute path `folder`
 * under the store's lock: `update` gets them as they are on disk now and gives
 * the ones to store. Resolves with what was stored. A store file that cannot
 * be read as annotations is first moved aside, as `loadAnnotations` does.
 */
export async function updateAnnotations(
  dir: string,
  folder: string,
  update: (stored: readonly Annotation[]) => readonly Annotation[],
  files: StoreFs = fs,
): Promise<{ annotations: readonly Annotation[]; version: StoreVersion | null; corrupt?: Loaded["corrupt"] }> {
  await files.mkdir(dir, { recursive: true });
  const release = await lockStore(dir, folder, files);
  try {
    const { annotations: stored, corrupt } = await loadAnnotations(dir, folder, files);
    const annotations = update(stored);
    const file = path.join(dir, storeFileName(folder));
    const temporary = `${file}.${crypto.randomUUID()}.tmp`;
    const content: StoreFile = { version: VERSION, folder, annotations: [...annotations] };
    await files.writeFile(temporary, JSON.stringify(content, null, 2) + "\n");
    await files.rename(temporary, file);
    // Taken under the lock: a later change by anyone else gives another one.
    const version = await storeVersion(dir, folder, files);
    return corrupt ? { annotations, version, corrupt } : { annotations, version };
  } finally {
    await release();
  }
}

/** When a store file last changed, and its size: it changed when either differs. */
export interface StoreVersion {
  mtimeMs: number;
  size: number;
}

export function sameVersion(a: StoreVersion | null, b: StoreVersion | null): boolean {
  return a === b || (a !== null && b !== null && a.mtimeMs === b.mtimeMs && a.size === b.size);
}

/** The version of the store file of `folder`; null when there is none. */
export async function storeVersion(dir: string, folder: string, files: StoreFs = fs): Promise<StoreVersion | null> {
  try {
    const { mtimeMs, size } = await files.stat(path.join(dir, storeFileName(folder)));
    return { mtimeMs, size };
  } catch (e) {
    if ((e as { code?: string }).code === "ENOENT") return null;
    throw e;
  }
}

/** A lock older than this was left by a process that ended while holding it. */
const STALE_LOCK_MS = 10_000;
/** How long a change waits for the lock. */
const LOCK_WAIT_MS = 5_000;

/**
 * Takes the lock of the store of `folder`, the directory `<store file>.lock`
 * (`comonad-mcp` takes the same), and resolves with the function that gives it
 * back. Making a directory either succeeds or finds one there, on every system.
 */
async function lockStore(dir: string, folder: string, files: StoreFs): Promise<() => Promise<void>> {
  const lock = path.join(dir, storeFileName(folder)) + ".lock";
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try {
      await files.mkdir(lock);
      return async () => {
        await files.rmdir(lock).catch(() => {});
      };
    } catch (e) {
      if ((e as { code?: string }).code !== "EEXIST") throw e;
    }
    let age: number;
    try {
      age = Date.now() - (await files.stat(lock)).mtimeMs;
    } catch {
      continue; // Given back meanwhile.
    }
    if (age > STALE_LOCK_MS) {
      await files.rmdir(lock).catch(() => {});
      continue;
    }
    if (Date.now() > deadline) throw new Error(`the annotation store is busy (locked by ${lock})`);
    await new Promise((r) => setTimeout(r, 10));
  }
}

/** The content of a store file's text; throws, saying what is wrong, when it is not one. */
export function parseStoreFile(raw: string): StoreFile {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (e) {
    throw new Error(`not JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!isObject(data)) throw new Error("not a JSON object");
  if (data.version !== VERSION) throw new Error(`unknown version ${JSON.stringify(data.version)}`);
  if (typeof data.folder !== "string") throw new Error("no folder");
  if (!Array.isArray(data.annotations)) throw new Error("no list of annotations");
  const annotations = data.annotations.map((a, i) => {
    const problem = annotationProblem(a);
    if (problem) throw new Error(`annotation ${i}: ${problem}`);
    return a as Annotation;
  });
  return { version: VERSION, folder: data.folder, annotations };
}

/** What is wrong with `a` as an annotation, or null when nothing is. */
function annotationProblem(a: unknown): string | null {
  if (!isObject(a)) return "not an object";
  for (const key of ["id", "path", "quote", "before", "after", "createdAt"]) {
    if (typeof a[key] !== "string") return `no ${key}`;
  }
  if (!isRange(a.range)) return "no range";
  if (!STATUSES.includes(a.status as never)) return `unknown status ${JSON.stringify(a.status)}`;
  if (a.reply !== undefined && typeof a.reply !== "string") return "a reply that is not text";
  if (a.base !== undefined && typeof a.base !== "string") return "a base that is not text";
  const optionalNote = a.note === undefined || typeof a.note === "string";
  switch (a.kind) {
    case "comment":
      if (a.removed !== undefined && a.removed !== true) return "a removed mark that is not true";
      return typeof a.text === "string" ? null : "a comment without text";
    case "deletion":
      return optionalNote ? null : "a note that is not text";
    case "insertion":
      if (typeof a.text !== "string") return "an insertion without text";
      return optionalNote ? null : "a note that is not text";
    default:
      return `unknown kind ${JSON.stringify(a.kind)}`;
  }
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isPosition(v: unknown): v is Position {
  return isObject(v) && Number.isInteger(v.line) && Number.isInteger(v.column);
}

function isRange(v: unknown): v is Range {
  return isObject(v) && isPosition(v.start) && isPosition(v.end);
}

/** A timestamp that sorts and fits in a file name: 20261210T153000Z. */
function timestamp(): string {
  return new Date().toISOString().replace(/[-:]|\.\d+/g, "");
}
