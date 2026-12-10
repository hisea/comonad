// The annotation store: one JSON file per open folder, in the app's data
// directory, never inside the folder itself. Writes go to a temporary file that
// is then renamed over the store file, so a crash leaves the old file or the
// new one, never half of one. A store file that cannot be read as annotations
// is moved aside, under another name, and reported; it is never overwritten.

import fs from "fs/promises";
import path from "path";
import process from "process";
import { type Annotation, type Position, type Range, STATUSES } from "./model";

/** The file operations the store needs: `fs/promises` has them. */
export interface StoreFs {
  readFile(path: string, encoding: "utf8"): Promise<string>;
  writeFile(path: string, data: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  mkdir(path: string, options: { recursive: true }): Promise<void>;
}

/** Where the store files are: `annotations` in the app's data directory, or null when the host has none. */
export function defaultStoreDir(): string | null {
  return process.dataDir ? path.join(process.dataDir, "annotations") : null;
}

/**
 * The store file's name for the folder at absolute path `folder`: the path made
 * readable as a name, then a hash of the exact path, so that two folders never
 * share a file (as "/a/b-c" and "/a-b/c" would without it).
 */
export function storeFileName(folder: string): string {
  const readable = folder
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(-80);
  return `${readable || "root"}-${fnv1a(folder)}.json`;
}

const VERSION = 1;

interface StoreFile {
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
  let reason: string;
  try {
    return { annotations: parseStoreFile(raw) };
  } catch (e) {
    reason = e instanceof Error ? e.message : String(e);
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
  const { corrupt } = await loadAnnotations(dir, folder, files);
  await files.mkdir(dir, { recursive: true });
  const file = path.join(dir, storeFileName(folder));
  const temporary = `${file}.${crypto.randomUUID()}.tmp`;
  const content: StoreFile = { version: VERSION, folder, annotations: [...annotations] };
  await files.writeFile(temporary, JSON.stringify(content, null, 2) + "\n");
  await files.rename(temporary, file);
  return corrupt ? { corrupt } : {};
}

/** The annotations in a store file's text; throws, saying what is wrong, when it is not one. */
export function parseStoreFile(raw: string): Annotation[] {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (e) {
    throw new Error(`not JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!isObject(data)) throw new Error("not a JSON object");
  if (data.version !== VERSION) throw new Error(`unknown version ${JSON.stringify(data.version)}`);
  if (!Array.isArray(data.annotations)) throw new Error("no list of annotations");
  return data.annotations.map((a, i) => {
    const problem = annotationProblem(a);
    if (problem) throw new Error(`annotation ${i}: ${problem}`);
    return a as Annotation;
  });
}

/** What is wrong with `a` as an annotation, or null when nothing is. */
function annotationProblem(a: unknown): string | null {
  if (!isObject(a)) return "not an object";
  for (const key of ["id", "path", "quote", "before", "after", "createdAt"]) {
    if (typeof a[key] !== "string") return `no ${key}`;
  }
  if (!isRange(a.range)) return "no range";
  if (!STATUSES.includes(a.status as never)) return `unknown status ${JSON.stringify(a.status)}`;
  const optionalNote = a.note === undefined || typeof a.note === "string";
  switch (a.kind) {
    case "comment":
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

/** The 32-bit FNV-1a hash of `s`'s UTF-16 units, as 8 hex digits. */
function fnv1a(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}
