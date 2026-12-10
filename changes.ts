// The changes in the open folder, as git sees them against a base: the
// working tree against HEAD by default, or against a branch's merge base or
// a commit. Parsing works on git's NUL-separated (`-z`) output, so paths with
// spaces, quotes or non-ASCII characters come through as they are.

import path from "path";
import type { Git } from "./git";

export type ChangeKind = "added" | "modified" | "deleted" | "renamed";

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

/** Paths from git are relative to the repository root; this makes them relative to the open folder. */
function inFolder(prefix: string, repoPath: string): string {
  if (repoPath.startsWith(prefix)) return repoPath.slice(prefix.length);
  // Outside the folder (a rename's origin): up to the common part, then down.
  const from = prefix.split("/").filter((s) => s !== "");
  const to = repoPath.split("/");
  let common = 0;
  while (common < from.length && common < to.length - 1 && from[common] === to[common]) common++;
  return [...from.slice(common).map(() => ".."), ...to.slice(common)].join("/");
}

/** The fields of a status record: the first `n` space-separated, then the rest (the path, which may hold spaces). */
function fields(record: string, n: number): string[] | null {
  const out: string[] = [];
  let at = 0;
  for (let i = 0; i < n; i++) {
    const space = record.indexOf(" ", at);
    if (space < 0) return null;
    out.push(record.slice(at, space));
    at = space + 1;
  }
  out.push(record.slice(at));
  return out;
}

/**
 * Parses `git status --porcelain=v2 -z` into changes against HEAD: staged,
 * unstaged and untracked together. `prefix` is the open folder's path in the
 * repository (`git rev-parse --show-prefix`). A file added to the index and
 * deleted from the working tree is in neither HEAD nor the folder, so it is
 * left out; an unmerged file counts as modified, and so does a file whose
 * deletion is staged while it is back in the working tree.
 */
export function parseStatus(out: string, prefix = ""): Change[] {
  const records = out.split("\0");
  const changes: Change[] = [];
  for (let i = 0; i < records.length; i++) {
    const r = records[i];
    if (r === "") continue;
    const type = r[0];
    if (type === "?") {
      changes.push({ path: inFolder(prefix, r.slice(2)), kind: "added" });
    } else if (type === "1") {
      // 1 XY sub mH mI mW hH hI path
      const f = fields(r, 8);
      if (!f) continue;
      const [x, y] = f[1];
      const p = inFolder(prefix, f[8]);
      if (x === "A") {
        if (y !== "D") changes.push({ path: p, kind: "added" });
      } else if (y === "D" || (x === "D" && y === ".")) changes.push({ path: p, kind: "deleted" });
      // Includes a staged deletion with the file back in the working tree (`DA`, `DM`): it was in HEAD and is there now.
      else changes.push({ path: p, kind: "modified" });
    } else if (type === "2") {
      // 2 XY sub mH mI mW hH hI Xscore path NUL origPath
      const f = fields(r, 9);
      const orig = records[++i];
      if (!f || orig === undefined) continue;
      const [x, y] = f[1];
      const p = inFolder(prefix, f[9]);
      const from = inFolder(prefix, orig);
      if (y === "D") {
        // Renamed in the index, then deleted: only the old file's loss shows.
        if (x === "R") changes.push({ path: from, kind: "deleted" });
      } else if (x === "C") changes.push({ path: p, kind: "added" });
      else changes.push({ path: p, kind: "renamed", from });
    } else if (type === "u") {
      // u XY sub m1 m2 m3 mW h1 h2 h3 path
      const f = fields(r, 10);
      if (f) changes.push({ path: inFolder(prefix, f[10]), kind: "modified" });
    }
    // "#" headers and "!" ignored files are not changes.
  }
  return sortChanges(recreated(changes));
}

/**
 * Parses `git diff --name-status -z` (with `-M`): `X NUL path` records, or
 * `Rnn NUL old NUL new` and `Cnn NUL old NUL new`.
 */
export function parseNameStatus(out: string, prefix = ""): Change[] {
  const parts = out.split("\0");
  const changes: Change[] = [];
  let i = 0;
  while (i < parts.length) {
    const status = parts[i++];
    if (status === "") continue;
    const letter = status[0];
    if (letter === "R" || letter === "C") {
      const from = parts[i++];
      const to = parts[i++];
      if (from === undefined || to === undefined) break;
      if (letter === "R") changes.push({ path: inFolder(prefix, to), kind: "renamed", from: inFolder(prefix, from) });
      else changes.push({ path: inFolder(prefix, to), kind: "added" });
      continue;
    }
    const p = parts[i++];
    if (p === undefined) break;
    const kind: ChangeKind = letter === "A" ? "added" : letter === "D" ? "deleted" : "modified";
    changes.push({ path: inFolder(prefix, p), kind });
  }
  return sortChanges(changes);
}

/** Parses `git ls-files -z` (untracked files) as added files. */
export function parseUntracked(out: string, prefix = ""): Change[] {
  return out
    .split("\0")
    .filter((p) => p !== "")
    .map((p) => ({ path: inFolder(prefix, p), kind: "added" as const }));
}

/**
 * A staged deletion of a file that is back in the working tree shows twice in
 * `git status`: deleted (`1 D.`) and untracked (`? path`). It was in HEAD and
 * is there now: one modified file.
 */
function recreated(changes: Change[]): Change[] {
  const deleted = new Set(changes.filter((c) => c.kind === "deleted").map((c) => c.path));
  const back = new Set(changes.filter((c) => c.kind === "added" && deleted.has(c.path)).map((c) => c.path));
  if (back.size === 0) return changes;
  return changes
    .filter((c) => !(back.has(c.path) && c.kind === "added"))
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

/**
 * Reads the folder's changes against `base`. The folder may be a repository's
 * subfolder: only its own changes are listed (`-- .`), paths relative to it.
 */
export async function readChanges(git: Git, base: Base): Promise<ChangesResult> {
  try {
    const top = await git(["rev-parse", "--show-prefix"]);
    if (top.code !== 0) {
      if (NOT_REPO.test(top.stderr)) return { state: "not-repo" };
      return { state: "error", message: firstError(top.stderr, "git failed") };
    }
    const prefix = top.stdout.replace(/\n$/, "");

    if (base.kind === "head") {
      const out = await git(["status", "--porcelain=v2", "-z", "--untracked-files=all", "--", "."]);
      if (out.code !== 0) return { state: "error", message: firstError(out.stderr, "git status failed") };
      return { state: "ok", changes: parseStatus(out.stdout, prefix) };
    }

    const commit = await baseCommit(git, base);
    if ("message" in commit) return { state: "error", message: commit.message };
    const [diff, untracked] = await Promise.all([
      git(["diff", "--name-status", "-z", "-M", commit.hash, "--", "."]),
      git(["ls-files", "--others", "--exclude-standard", "--full-name", "-z", "--", "."]),
    ]);
    if (diff.code !== 0) return { state: "error", message: firstError(diff.stderr, "git diff failed") };
    const tracked = parseNameStatus(diff.stdout, prefix);
    const added = untracked.code === 0 ? parseUntracked(untracked.stdout, prefix) : [];
    return { state: "ok", changes: sortChanges(recreated([...tracked, ...added])) };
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
