// A path asked for becomes the folder a window shows: the file's git
// repository root, or its parent folder when it is outside a repository. The
// path is read only: the file on disk stays the source of truth and is not
// touched here.

import fs from "fs/promises";
import process from "process";
import path from "path";
import { gitCwd } from "../diff/git";

/** A file or folder to show, and the window folder it belongs to. */
export interface OpenTarget {
  /** The folder a window shows: a repository root, or the path's parent. */
  folder: string;
  /** The file to open, its absolute path; none for a folder. */
  file: string | null;
  /** Its line and column, from 0. */
  line: number;
  column: number;
}

/** The file's repository root; `null` when it is not in a repository the program can see. */
export type GitRoot = (folder: string) => Promise<string | null>;

/**
 * The git repository root `folder` is in, by `git rev-parse --show-toplevel`
 * run there; `null` outside a repository, when git is not there, or when the
 * answer is not a folder. Only the path that was asked for is inspected, so
 * opening a file costs one git run at most.
 */
export async function gitRootOf(
  folder: string,
  run: (args: readonly string[]) => Promise<{ code: number | null; stdout: string; stderr: string }>,
): Promise<string | null> {
  try {
    const answer = await run(["-C", folder, "rev-parse", "--show-toplevel"]);
    const top = answer.stdout.trim();
    if ((answer.code ?? 0) !== 0 || top === "") return null;
    return (await fs.stat(top)).isDirectory() ? path.resolve(top) : null;
  } catch {
    return null;
  }
}

/** What `stat` says the opened path is. */
export interface PathInfo {
  isDirectory: boolean;
  isFile: boolean;
  /** Its permission bits, when known: a file with none read is unreadable. */
  mode?: number;
}

/** How a target's path is checked and its folder found, for tests to stand in for. */
export interface TargetOptions {
  stat?(path: string): Promise<PathInfo>;
  gitRoot?(folder: string): Promise<string | null>;
}

/**
 * The window folder for `file`: its repository root when it is in one,
 * otherwise its parent. A file at a repository root (a `README.md` beside
 * `.git`) still gets the repository root, which is its parent.
 */
export function folderForFile(file: string, root: string | null): string {
  const parent = path.dirname(file);
  return root ?? parent;
}

/**
 * Resolves `target`: a folder shows itself, and a file shows in its
 * repository root (or its parent folder). `null` when the path does not
 * exist or cannot be read.
 */
export async function resolveTarget(
  target: { path: string; line: number; column: number },
  options: TargetOptions = {},
): Promise<OpenTarget | null> {
  const stat = options.stat ?? (async (p: string) => {
    const stats = await fs.stat(p);
    return { isDirectory: stats.isDirectory(), isFile: stats.isFile(), mode: stats.mode };
  });
  let info: PathInfo;
  try {
    info = await stat(target.path);
  } catch {
    return null;
  }
  const absolute = path.resolve(target.path);
  if (info.isDirectory) return { folder: absolute, file: null, line: 0, column: 0 };
  if (!info.isFile) return null;
  // No read permission bits: the file cannot be read (an ACL could still
  // allow it, but that is not visible here; the view says so if it opens).
  if (info.mode !== undefined && (info.mode & 0o444) === 0) return null;
  const gitRoot = options.gitRoot ?? ((folder: string) => gitRootOf(folder, gitInFolder));
  const root = await gitRoot(path.dirname(absolute)).catch(() => null);
  return {
    folder: folderForFile(absolute, root),
    file: absolute,
    line: target.line,
    column: target.column,
  };
}

/**
 * The default way to ask git, for the app: `git -C folder rev-parse
 * --show-toplevel`, with git's working directory in the app's data directory
 * (which nsh requires for a child) and no index writes.
 */
async function gitInFolder(args: readonly string[]): Promise<{ code: number | null; stdout: string; stderr: string }> {
  const out = await process.run("git", ["--no-optional-locks", ...args], {
    cwd: gitCwd(),
    timeoutMs: 10_000,
  });
  return { code: out.code ?? null, stdout: out.stdout, stderr: out.stderr };
}
