// The changes in the open folder, as git sees them against a base: the
// working tree against HEAD by default, or against a branch's merge base or
// a commit. Parsing works on git's NUL-separated (`-z`) output, so paths with
// spaces, quotes or non-ASCII characters come through as they are.

import path from "path";
import { GitParse, type Change as NativeChange } from "comonad-native";
import type { Git } from "./git";
import { NUL } from "../app/nulChar";

export type ChangeKind = "added" | "untracked" | "modified" | "deleted" | "renamed";

/** A changed file. */
export interface Change {
  /** Its path in the open folder, "/" separated. */
  path: string;
  kind: ChangeKind;
  /** A renamed file's old path in the open folder ("../" when it came from outside). */
  from?: string;
}

/** What the changes are measured against. */
export type Base =
  | { kind: "head" }
  /** A branch: the changes since the branch and HEAD parted (their merge base). */
  | { kind: "branch"; name: string }
  /** A commit, as the user named it. */
  | { kind: "commit"; rev: string };

export const HEAD_BASE: Base = { kind: "head" };

export function sameBase(a: Base, b: Base): boolean {
  if (a.kind === "head" || b.kind === "head") return a.kind === b.kind;
  if (a.kind === "branch") return b.kind === "branch" && a.name === b.name;
  return b.kind === "commit" && a.rev === b.rev;
}

/** How a base is shown. */
export function baseLabel(base: Base): string {
  if (base.kind === "head") return "HEAD (uncommitted)";
  if (base.kind === "branch") return `Branch ${base.name}`;
  return `Commit ${base.rev}`;
}

/** A base as git names it, for an annotation made on its diff: "HEAD", the branch, or the commit as given. */
export function baseName(base: Base): string {
  if (base.kind === "head") return "HEAD";
  return base.kind === "branch" ? base.name : base.rev;
}

/** What reading the changes gave. */
export type ChangesResult =
  | { state: "ok"; changes: Change[] }
  | { state: "not-repo" }
  | { state: "error"; message: string };

/** The changes a native parse returns, with the app's optional `from`. */
function toChanges(changes: readonly NativeChange[]): Change[] {
  return changes.map((c) => (c.from === "" ? { path: c.path, kind: c.kind as ChangeKind } : { path: c.path, kind: c.kind as ChangeKind, from: c.from }));
}

/**
 * Parses `git status --porcelain=v2 -z` into changes against HEAD: staged,
 * unstaged and untracked together. `prefix` is the open folder's path in the
 * repository (`git rev-parse --show-prefix`). A file added to the index and
 * deleted from the working tree is in neither HEAD nor the folder, so it is
 * left out; an unmerged file counts as modified, and so does a file whose
 * deletion is staged while it is back in the working tree. An untracked file
 * is its own kind.
 */
export async function parseStatus(out: string, prefix = ""): Promise<Change[]> {
  return toChanges(await GitParse.status(out, prefix));
}

/**
 * Parses `git diff --name-status -z` (with `-M`): `X NUL path` records, or
 * `Rnn NUL old NUL new` and `Cnn NUL old NUL new`.
 */
export async function parseNameStatus(out: string, prefix = ""): Promise<Change[]> {
  return toChanges(await GitParse.nameStatus(out, prefix));
}

/** Parses `git ls-files -z` (untracked files) as untracked files. */
export async function parseUntracked(out: string, prefix = ""): Promise<Change[]> {
  return toChanges(await GitParse.untracked(out, prefix));
}

/**
 * A staged deletion of a file that is back in the working tree shows twice in
 * `git status`: deleted (`1 D.`) and untracked (`? path`). It was in HEAD and
 * is there now: one modified file.
 */
function recreated(changes: Change[]): Change[] {
  const deleted = new Set(changes.filter((c) => c.kind === "deleted").map((c) => c.path));
  const back = new Set(
    changes.filter((c) => (c.kind === "added" || c.kind === "untracked") && deleted.has(c.path)).map((c) => c.path),
  );
  if (back.size === 0) return changes;
  return changes
    .filter((c) => !(back.has(c.path) && (c.kind === "added" || c.kind === "untracked")))
    .map((c) => (back.has(c.path) && c.kind === "deleted" ? { path: c.path, kind: "modified" as const } : c));
}

function sortChanges(changes: Change[]): Change[] {
  return changes.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

const NOT_REPO = /not a git repository/i;

/** The first line git wrote to stderr, for a message. */
function firstError(stderr: string, fallback: string): string {
  const line = stderr.split("\n").find((l) => l.trim() !== "");
  return (line ?? fallback).replace(/^(fatal|error): /, "");
}

function failure(e: unknown): ChangesResult {
  const err = e as { code?: string; message?: string };
  if (err.code === "ENOENT") return { state: "error", message: "git is not installed or not on the PATH" };
  return { state: "error", message: `Cannot run git: ${err.code ?? err.message ?? String(e)}` };
}

/** The commit a base resolves to now, or a message saying why it does not. */
export async function baseCommit(git: Git, base: Exclude<Base, { kind: "head" }>): Promise<{ hash: string } | { message: string }> {
  if (base.kind === "branch") {
    const out = await git(["merge-base", "HEAD", base.name]);
    if (out.code === 0) return { hash: out.stdout.trim() };
    return { message: out.stderr.trim() ? firstError(out.stderr, "") : `No common history with ${base.name}` };
  }
  if (base.rev.startsWith("-")) return { message: `Not a commit: ${base.rev}` };
  const out = await git(["rev-parse", "--verify", "--quiet", `${base.rev}^{commit}`]);
  if (out.code === 0) return { hash: out.stdout.trim() };
  return { message: `Not a commit: ${base.rev}` };
}

/** The last read of a folder's changes, so an unchanged poll needs no parse. */
export interface ChangesCache {
  base: Base | null;
  signature: string;
  result: ChangesResult | null;
}

/**
 * Reads the folder's changes against `base`. The folder may be a repository's
 * subfolder: only its own changes are listed (`-- .`), paths relative to it.
 * With `cache`, the same git output as last time gives the last result without
 * parsing thousands of paths again on an idle poll.
 */
export async function readChanges(git: Git, base: Base, cache?: ChangesCache): Promise<ChangesResult> {
  try {
    const top = await git(["rev-parse", "--show-prefix"]);
    if (top.code !== 0) {
      if (NOT_REPO.test(top.stderr)) return { state: "not-repo" };
      return { state: "error", message: firstError(top.stderr, "git failed") };
    }
    const prefix = top.stdout.replace(/\n$/, "");
    const unchanged = (signature: string): ChangesResult | null =>
      cache && cache.result !== null && cache.base !== null && sameBase(cache.base, base) && cache.signature === signature
        ? cache.result
        : null;
    const remember = (signature: string, result: ChangesResult): ChangesResult => {
      if (cache) {
        cache.base = base;
        cache.signature = signature;
        cache.result = result;
      }
      return result;
    };

    if (base.kind === "head") {
      const out = await git(["status", "--porcelain=v2", "-z", "--untracked-files=all", "--", "."]);
      if (out.code !== 0) return { state: "error", message: firstError(out.stderr, "git status failed") };
      const signature = `head${NUL}${prefix}${NUL}${out.stdout}`;
      const known = unchanged(signature);
      if (known) return known;
      return remember(signature, { state: "ok", changes: await parseStatus(out.stdout, prefix) });
    }

    const commit = await baseCommit(git, base);
    if ("message" in commit) return { state: "error", message: commit.message };
    const [diff, untracked] = await Promise.all([
      git(["diff", "--name-status", "-z", "-M", commit.hash, "--", "."]),
      git(["ls-files", "--others", "--exclude-standard", "--full-name", "-z", "--", "."]),
    ]);
    if (diff.code !== 0) return { state: "error", message: firstError(diff.stderr, "git diff failed") };
    const signature = `${baseName(base)}${NUL}${prefix}${NUL}${commit.hash}${NUL}${diff.stdout}${NUL}${untracked.stdout}`;
    const known = unchanged(signature);
    if (known) return known;
    const tracked = await parseNameStatus(diff.stdout, prefix);
    const added = untracked.code === 0 ? await parseUntracked(untracked.stdout, prefix) : [];
    return remember(signature, { state: "ok", changes: sortChanges(recreated([...tracked, ...added])) });
  } catch (e) {
    return failure(e);
  }
}

/** A branch to choose as the base. */
export interface Branch {
  name: string;
  /** HEAD is on it. */
  current: boolean;
}

/** Parses `git for-each-ref --format=%(HEAD)%(refname) refs/heads refs/remotes`. */
export function parseBranches(out: string): Branch[] {
  const branches: Branch[] = [];
  for (const line of out.split("\n")) {
    if (line.length < 2) continue;
    const current = line[0] === "*";
    const ref = line.slice(1);
    if (ref.endsWith("/HEAD")) continue;
    const name = ref.startsWith("refs/heads/")
      ? ref.slice("refs/heads/".length)
      : ref.startsWith("refs/remotes/")
        ? ref.slice("refs/remotes/".length)
        : ref;
    branches.push({ name, current });
  }
  return branches;
}

/** A commit to choose as the base. */
export interface Commit {
  hash: string;
  short: string;
  subject: string;
}

/** Parses `git log --format=%H%x1f%h%x1f%s`. */
export function parseLog(out: string): Commit[] {
  return out
    .split("\n")
    .map((l) => l.split("\x1f"))
    .filter((f) => f.length >= 3)
    .map(([hash, short, ...rest]) => ({ hash, short, subject: rest.join("\x1f") }));
}

/** The bases to offer: local and remote branches, and recent commits. Empty when git fails. */
export async function readBaseChoices(git: Git): Promise<{ branches: Branch[]; commits: Commit[] }> {
  try {
    const [refs, log] = await Promise.all([
      git(["for-each-ref", "--format=%(HEAD)%(refname)", "refs/heads", "refs/remotes"]),
      git(["log", "-n", "20", "--format=%H%x1f%h%x1f%s"]),
    ]);
    return {
      branches: refs.code === 0 ? parseBranches(refs.stdout) : [],
      commits: log.code === 0 ? parseLog(log.stdout) : [],
    };
  } catch {
    return { branches: [], commits: [] };
  }
}

/**
 * The changes by absolute path, for marking the tree. Keys are in Unicode NFC:
 * git on macOS gives names composed, while a name on disk may not be, so look
 * paths up with `.normalize("NFC")`.
 */
export function changesByPath(folder: string, changes: readonly Change[]): Map<string, ChangeKind> {
  const map = new Map<string, ChangeKind>();
  for (const c of changes) map.set(path.join(folder, ...c.path.split("/")).normalize("NFC"), c.kind);
  return map;
}

/**
 * The folders under `root` that hold a changed file below them, for coloring
 * them in the tree while they are open or closed.
 */
export function changedFolders(changed: ReadonlyMap<string, ChangeKind>, root: string): Set<string> {
  const prefix = root.endsWith(path.sep) ? root : root + path.sep;
  const folders = new Set<string>();
  for (const file of changed.keys()) {
    let dir = path.dirname(file);
    while (dir === root || dir.startsWith(prefix)) {
      folders.add(dir);
      if (dir === root) break;
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  return folders;
}
