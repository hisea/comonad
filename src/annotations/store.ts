// The annotation store: one JSON file per scope, in the app's data directory,
// never inside the folder itself. A scope is a repository and a branch (or a
// commit, on a detached HEAD); a folder outside a git repository is a scope of
// its own. Worktrees of a branch share its set, and branches never mix.
//
// Writes go to a temporary file that is then renamed over the store file, so a
// crash leaves the old file or the new one, never half of one. A store file
// that cannot be read as annotations is moved aside, under another name, and
// reported; it is never overwritten.
//
// The app is not the only writer: the MCP server (`comonad-mcp`, in
// `ext/comonad-native`) changes the same files. A change takes the store's
// lock, the directory `<store file>.lock`, which both take; it reads the file
// again under the lock and writes what it read with the change made.

import fs from "fs/promises";
import path from "path";
import process from "process";
import { type Annotation, type Position, type Range, STATUSES } from "./model";
import { type Scope, scopeKey, scopeLabel } from "./scope";

/** The file operations the store needs: `fs/promises` has them. */
export interface StoreFs {
  readFile(path: string, encoding: "utf8"): Promise<string>;
  writeFile(path: string, data: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  /** Without `recursive`, fails with `EEXIST` when the directory is there. */
  mkdir(path: string, options?: { recursive: true }): Promise<unknown>;
  rmdir(path: string): Promise<void>;
  /** The names in `dir`, without `.` and `..`. */
  readdir(dir: string): Promise<string[]>;
  unlink(path: string): Promise<void>;
  stat(path: string): Promise<{ mtimeMs: number; size: number }>;
}

/** Where the store files are: `annotations` in the data directory (the app's by default), or null when there is none. */
export function defaultStoreDir(dataDir: string | null | undefined = process.dataDir): string | null {
  return dataDir ? path.join(dataDir, "annotations") : null;
}

/**
 * The store file's name for `key`: the end of the key made readable as a name,
 * then the SHA-256 of the exact key, so that two keys do not share a file (as
 * "/a/b-c" and "/a-b/c", or two long keys with the same end, would without
 * it). A folder scope's key is its path, so its file keeps the name folder
 * stores always had.
 */
export function storeFileName(key: string): string {
  const readable = key
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(-80);
  const hash = crypto.createHash("sha256").update(key).digest("hex");
  return `${readable || "root"}-${hash}.json`;
}

/** The store file's name for `scope`. */
export function scopeFileName(scope: Scope): string {
  return storeFileName(scopeKey(scope));
}

const VERSION = 2;
const LEGACY_VERSION = 1;

export interface StoreFile {
  version: number;
  kind: "repo" | "folder";
  /** The repository's common git directory; empty for a folder. */
  repo: string;
  /** The folder the annotations were seen in. */
  folder: string;
  /** The worktree root they belong to. */
  root: string;
  branch: string | null;
  commit: string;
  short: string;
  /** The worktrees this set was seen in, so a renamed branch can be offered them. */
  worktrees: string[];
  annotations: Annotation[];
}

export interface Loaded {
  annotations: Annotation[];
  /** Set when the store file could not be read as annotations: where it was moved and why. */
  corrupt?: { keptAs: string; reason: string };
}

/** What the panel's scope menu lists: a stored set and how far it got. */
export interface ScopeSummary {
  scope: Scope;
  pending: number;
  handled: number;
  /** The worktrees this set was seen in. */
  worktrees: string[];
}

/** Whether `file` is the set `scope` names. A branch's set is taken over as its commit moves. */
export function sameScope(file: StoreFile, scope: Scope): boolean {
  if (file.kind !== scope.kind) return false;
  if (scope.kind !== "repo") return file.folder === scope.folder;
  if (file.repo !== scope.repo) return false;
  return scope.branch !== null ? file.branch === scope.branch : file.branch === null && file.commit === scope.commit;
}

/** The store file of `scope`. */
function fileOf(dir: string, scope: Scope): string {
  return path.join(dir, scopeFileName(scope));
}

/**
 * Reads the annotations of `scope`: none when it has no store file yet, and
 * none, with `corrupt` set, when its store file could not be read as
 * annotations and was moved aside. An old per-folder store file is moved to
 * the scope on first load, with the old file kept as a backup.
 */
export async function loadAnnotations(dir: string, scope: Scope, files: StoreFs = fs): Promise<Loaded> {
  const { file, corrupt } = await readStore(dir, scope, files);
  return corrupt ? { annotations: file?.annotations ?? [], corrupt } : { annotations: file?.annotations ?? [] };
}

async function readStore(
  dir: string,
  scope: Scope,
  files: StoreFs,
): Promise<{ file: StoreFile | null; corrupt?: Loaded["corrupt"] }> {
  const file = fileOf(dir, scope);
  const legacy = path.join(dir, storeFileName(scope.folder));
  // A staging file whose target is there belongs to a finished migration:
  // finish it, so a removed set can never come back from it.
  await finishStaging(dir, file, files);
  await settleStaging(dir, legacy, file, files);
  let raw: string;
  try {
    raw = await files.readFile(file, "utf8");
  } catch (e) {
    if ((e as { code?: string }).code === "ENOENT") return { file: await migrateLegacy(dir, scope, files) };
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
    if (!sameScope(stored, scope)) {
      throw new Error(
        `the store file ${file} belongs to ${storeLabel(stored)}, not ${scopeLabel(scope)}`,
      );
    }
    return { file: stored };
  }
  const keptAs = `${file}.corrupt-${timestamp()}-${crypto.randomUUID().slice(0, 8)}`;
  await files.rename(file, keptAs);
  return { file: null, corrupt: { keptAs, reason } };
}

/** The branch or folder a store file belongs to, for an error. */
function storeLabel(file: StoreFile): string {
  return scopeLabel({
    state: "ok",
    message: "",
    kind: file.kind,
    repo: file.repo,
    folder: file.folder,
    root: file.root,
    branch: file.branch,
    detached: file.branch === null,
    commit: file.commit,
    short: file.short,
  });
}

/**
 * Moves the old one-per-folder store file of `scope`'s folder to `scope`'s
 * set, on the first load of a folder inside a repository. The old file is
 * renamed out of the way first, so only one branch can claim it; it is kept
 * as `<file>.migrated-<stamp>` once the new file is written. An annotation is
 * never lost: a file that cannot be read is left where it is.
 */
async function migrateLegacy(dir: string, scope: Scope, files: StoreFs): Promise<StoreFile | null> {
  const legacy = path.join(dir, storeFileName(scope.folder));
  const target = fileOf(dir, scope);
  if (legacy === target) {
    // A folder's set is its old file under its own name: a staging file left
    // by a crash was put back by `readStore`.
    try {
      return parseStoreFile(await files.readFile(legacy, "utf8"));
    } catch (e) {
      if ((e as { code?: string }).code === "ENOENT") return null;
      return null; // Kept for the user to look at; never moved aside here.
    }
  }
  if (scope.kind !== "repo") return null;
  let raw: string;
  try {
    raw = await files.readFile(legacy, "utf8");
  } catch (e) {
    if ((e as { code?: string }).code === "ENOENT") return null;
    throw e;
  }
  let old: StoreFile;
  try {
    old = parseStoreFile(raw);
  } catch {
    return null; // Left for the user to look at; never moved aside here.
  }
  if (old.version !== LEGACY_VERSION || old.folder !== scope.folder) return null;
  const staging = stagingFileName(legacy, target);
  try {
    await files.rename(legacy, staging);
  } catch (e) {
    if ((e as { code?: string }).code === "ENOENT") return null;
    throw e;
  }
  const migrated: StoreFile = {
    version: VERSION,
    kind: scope.kind,
    repo: scope.repo,
    folder: scope.folder,
    root: scope.root,
    branch: scope.branch,
    commit: scope.commit,
    short: scope.short,
    worktrees: [scope.root],
    annotations: old.annotations,
  };
  try {
    // A writer may have made the set meanwhile: keep its annotations too.
    try {
      const existing = parseStoreFile(await files.readFile(target, "utf8"));
      if (sameScope(existing, scope)) {
        const ids = new Set(existing.annotations.map((a) => a.id));
        migrated.annotations = [...existing.annotations, ...migrated.annotations.filter((a) => !ids.has(a.id))];
        migrated.worktrees = [...new Set([...existing.worktrees, ...migrated.worktrees])];
      }
    } catch {
      // No file there yet, or not one to merge with.
    }
    await files.mkdir(dir, { recursive: true });
    const temporary = `${target}.${crypto.randomUUID()}.tmp`;
    await files.writeFile(temporary, JSON.stringify(migrated, null, 2) + "\n");
    await files.rename(temporary, target);
  } catch (e) {
    await files.rename(staging, legacy).catch(() => {});
    throw e;
  }
  await files.rename(staging, migratedFileName(legacy)).catch(() => {});
  return migrated;
}

/** The SHA-256 of a store file's name, which a staging file names its target by. */
function targetHash(target: string): string {
  return crypto.createHash("sha256").update(path.basename(target)).digest("hex");
}

/** A staging file's name: the old file, the target it is being moved to, and a unique part. */
function stagingFileName(legacy: string, target: string): string {
  return `${legacy}.migrating-${targetHash(target)}-${crypto.randomUUID()}`;
}

/** A backup's name, for an old file whose migration finished. */
function migratedFileName(legacy: string): string {
  return `${legacy}.migrated-${timestamp()}-${crypto.randomUUID().slice(0, 8)}`;
}

/** Whether `path` is there. */
async function exists(files: StoreFs, path: string): Promise<boolean> {
  try {
    await files.stat(path);
    return true;
  } catch (e) {
    if ((e as { code?: string }).code === "ENOENT") return false;
    throw e;
  }
}

/**
 * Settles the staging files of `legacy` for `target`. One whose target is
 * there is from a migration that finished writing it: it becomes a `.migrated`
 * backup and is never put back. One whose target is missing is from a crash
 * before the write: it is put back at `legacy`, to be migrated once. Old
 * staging names, with no target, are put back as they were.
 */
async function settleStaging(dir: string, legacy: string, target: string, files: StoreFs): Promise<void> {
  let names: string[];
  try {
    names = await files.readdir(dir);
  } catch {
    return;
  }
  const prefix = `${path.basename(legacy)}.migrating-`;
  const hash = targetHash(target);
  const targetThere = await exists(files, target);
  let legacyThere = await exists(files, legacy);
  for (const name of names.filter((n) => n.startsWith(prefix)).sort()) {
    const rest = name.slice(prefix.length);
    const embedded = rest.length >= 65 && rest[64] === "-" && /^[0-9a-f]{64}$/.test(rest.slice(0, 64))
      ? rest.slice(0, 64)
      : null;
    if (embedded === null) {
      // From a build that named staging files without their target.
      if (!legacyThere) {
        await files.rename(path.join(dir, name), legacy).catch(() => {});
        legacyThere = true;
      }
      continue;
    }
    if (embedded !== hash) continue;
    if (targetThere) {
      await files.rename(path.join(dir, name), migratedFileName(legacy)).catch(() => {});
    } else if (!legacyThere) {
      await files.rename(path.join(dir, name), legacy).catch(() => {});
      legacyThere = true;
    }
  }
}

/**
 * Finishes every staging file of `target`, whichever worktree's legacy file
 * it came from, once `target` is there: it becomes a `.migrated` backup.
 */
async function finishStaging(dir: string, target: string, files: StoreFs): Promise<void> {
  if (!(await exists(files, target))) return;
  let names: string[];
  try {
    names = await files.readdir(dir);
  } catch {
    return;
  }
  const hash = targetHash(target);
  const marker = ".migrating-";
  for (const name of names) {
    const at = name.lastIndexOf(marker);
    if (at < 0) continue;
    const rest = name.slice(at + marker.length);
    const embedded = rest.length >= 65 && rest[64] === "-" && /^[0-9a-f]{64}$/.test(rest.slice(0, 64))
      ? rest.slice(0, 64)
      : null;
    if (embedded !== hash) continue;
    const legacy = path.join(dir, name.slice(0, at));
    await files.rename(path.join(dir, name), migratedFileName(legacy)).catch(() => {});
  }
}

/**
 * Replaces the stored annotations of `scope` with `annotations`. A store file
 * there that cannot be read as annotations is first moved aside, as
 * `loadAnnotations` does, and reported.
 */
export async function saveAnnotations(
  dir: string,
  scope: Scope,
  annotations: readonly Annotation[],
  files: StoreFs = fs,
): Promise<{ corrupt?: Loaded["corrupt"] }> {
  const { corrupt } = await updateAnnotations(dir, scope, () => annotations, files);
  return corrupt ? { corrupt } : {};
}

/**
 * Changes the stored annotations of `scope` under the store's lock: `update`
 * gets them as they are on disk now and gives the ones to store. Resolves with
 * what was stored. A store file that cannot be read as annotations is first
 * moved aside, as `loadAnnotations` does.
 */
export async function updateAnnotations(
  dir: string,
  scope: Scope,
  update: (stored: readonly Annotation[]) => readonly Annotation[],
  files: StoreFs = fs,
): Promise<{ annotations: readonly Annotation[]; version: StoreVersion | null; corrupt?: Loaded["corrupt"] }> {
  await files.mkdir(dir, { recursive: true });
  const release = await lockStore(dir, scope, files);
  try {
    const { file: stored, corrupt } = await readStore(dir, scope, files);
    const annotations = update(stored?.annotations ?? []);
    const file = fileOf(dir, scope);
    const temporary = `${file}.${crypto.randomUUID()}.tmp`;
    const content: StoreFile = {
      version: VERSION,
      kind: scope.kind,
      repo: scope.repo,
      folder: scope.folder,
      root: scope.root,
      branch: scope.branch,
      commit: scope.commit,
      short: scope.short,
      worktrees: [...new Set([...(stored?.worktrees ?? []), scope.root, scope.folder])],
      annotations: [...annotations],
    };
    await files.writeFile(temporary, JSON.stringify(content, null, 2) + "\n");
    await files.rename(temporary, file);
    // Taken under the lock: a later change by anyone else gives another one.
    const version = await storeVersion(dir, scope, files);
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

/** The version of the store file of `scope`; null when there is none. */
export async function storeVersion(dir: string, scope: Scope, files: StoreFs = fs): Promise<StoreVersion | null> {
  try {
    const { mtimeMs, size } = await files.stat(fileOf(dir, scope));
    return { mtimeMs, size };
  } catch (e) {
    if ((e as { code?: string }).code === "ENOENT") return null;
    throw e;
  }
}

/**
 * The stored sets that belong with `scope`: the other branches of its
 * repository, or the sets of its folder. A branch deleted outside Comonad
 * stays here, readable, until the user removes it.
 */
export async function listScopes(dir: string, scope: Scope, files: StoreFs = fs): Promise<ScopeSummary[]> {
  let names: string[];
  try {
    names = await files.readdir(dir);
  } catch (e) {
    if ((e as { code?: string }).code === "ENOENT") return [];
    throw e;
  }
  const found: ScopeSummary[] = [];
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    let stored: StoreFile;
    try {
      stored = parseStoreFile(await files.readFile(path.join(dir, name), "utf8"));
    } catch {
      continue;
    }
    if (stored.version === LEGACY_VERSION) {
      if (scope.kind !== "folder" || stored.folder !== scope.folder) continue;
    }
    const matches =
      scope.kind === "repo"
        ? stored.kind === "repo" && stored.repo === scope.repo
        : stored.kind === "folder" && stored.folder === scope.folder;
    if (!matches) continue;
    const handled = stored.annotations.filter((a) => a.status === "resolved").length;
    found.push({
      scope: {
        state: "ok",
        message: "",
        kind: stored.kind,
        repo: stored.repo,
        folder: stored.folder,
        root: stored.root,
        branch: stored.branch,
        detached: stored.branch === null,
        commit: stored.commit,
        short: stored.short,
      },
      pending: stored.annotations.length - handled,
      handled,
      worktrees: stored.worktrees,
    });
  }
  found.sort((a, b) => scopeLabel(a.scope).localeCompare(scopeLabel(b.scope)));
  return found;
}

/** Removes `scope`'s stored set, as the panel's scope menu's Remove does. */
export async function removeScope(dir: string, scope: Scope, files: StoreFs = fs): Promise<void> {
  const target = fileOf(dir, scope);
  const legacy = path.join(dir, storeFileName(scope.folder));
  // Finish a migration whose target is there before removing it, so its
  // staging file cannot bring the set back on the next read. A staging file
  // may come from another worktree's legacy file, so match it by target.
  await finishStaging(dir, target, files);
  await settleStaging(dir, legacy, target, files);
  try {
    await files.unlink(target);
  } catch (e) {
    if ((e as { code?: string }).code !== "ENOENT") throw e;
  }
}

/** A lock older than this was left by a process that ended while holding it. */
const STALE_LOCK_MS = 10_000;
/** How long a change waits for the lock. */
const LOCK_WAIT_MS = 5_000;

/**
 * Takes the lock of the store of `scope`, the directory `<store file>.lock`
 * (`comonad-mcp` takes the same), and resolves with the function that gives it
 * back. Making a directory either succeeds or finds one there, on every system.
 */
async function lockStore(dir: string, scope: Scope, files: StoreFs): Promise<() => Promise<void>> {
  const lock = fileOf(dir, scope) + ".lock";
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

/**
 * The content of a store file's text; throws, saying what is wrong, when it is
 * not one. A version 1 file (one per folder, from before scopes) is read as
 * the folder's set.
 */
export function parseStoreFile(raw: string): StoreFile {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (e) {
    throw new Error(`not JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!isObject(data)) throw new Error("not a JSON object");
  if (data.version === LEGACY_VERSION) {
    if (typeof data.folder !== "string") throw new Error("no folder");
    if (!Array.isArray(data.annotations)) throw new Error("no list of annotations");
    return {
      version: LEGACY_VERSION,
      kind: "folder",
      repo: "",
      folder: data.folder,
      root: data.folder,
      branch: null,
      commit: "",
      short: "",
      worktrees: [data.folder],
      annotations: parseAnnotations(data.annotations),
    };
  }
  if (data.version !== VERSION) throw new Error(`unknown version ${JSON.stringify(data.version)}`);
  if (data.kind !== "repo" && data.kind !== "folder") throw new Error("no kind");
  for (const key of ["repo", "folder", "root", "commit", "short"]) {
    if (typeof data[key] !== "string") throw new Error(`no ${key}`);
  }
  if (data.branch !== null && typeof data.branch !== "string") throw new Error("a branch that is not text");
  if (!Array.isArray(data.worktrees) || data.worktrees.some((w) => typeof w !== "string")) {
    throw new Error("no list of worktrees");
  }
  if (!Array.isArray(data.annotations)) throw new Error("no list of annotations");
  return {
    version: VERSION,
    kind: data.kind,
    repo: data.repo,
    folder: data.folder,
    root: data.root,
    branch: data.branch ?? null,
    commit: data.commit,
    short: data.short,
    worktrees: data.worktrees as string[],
    annotations: parseAnnotations(data.annotations),
  };
}

function parseAnnotations(list: unknown[]): Annotation[] {
  return list.map((a, i) => {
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
  if (a.reply !== undefined && typeof a.reply !== "string") return "a reply that is not text";
  if (a.base !== undefined && typeof a.base !== "string") return "a base that is not text";
  const optionalNote = a.note === undefined || typeof a.note === "string";
  switch (a.kind) {
    case "comment":
      if (a.removed !== undefined && a.removed !== true) return "a removed mark that is not true";
      if (a.intent !== undefined && a.intent !== "question" && a.intent !== "change") return "an unknown intent";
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

function isObject(v: unknown): v is Record<string, any> {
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
