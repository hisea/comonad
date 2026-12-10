// The files of the open folder for Quick Open (cmd+P), and the path:line
// query form. The list is built lazily, on the palette's first use: from
// `git ls-files` when the folder is in a repository, else by walking the
// folder. It stays in memory, and the tree's disk sync keeps it fresh.

import fs from "fs/promises";
import path from "path";
import { Dirs } from "comonad-native";
import { relativeTo } from "./annotations/paths";
import type { Git } from "./git";
import type { Entry, Listing } from "./tree";

/** The most files the folder walk lists. */
export const FILE_LIMIT = 200_000;

/** Directory names the walk never goes into. Dot-directories are skipped too. */
const SKIPPED = new Set([".git", "node_modules", "target", "dist", "build"]);

interface RawEntry {
  name: string;
  isDirectory: boolean;
}

/** Whether the walk includes `relative`: no part of its folder is skipped or hidden. */
function walked(relative: string): boolean {
  const parts = relative.split("/");
  for (let i = 0; i < parts.length - 1; i++) {
    if (parts[i].startsWith(".") || SKIPPED.has(parts[i])) return false;
  }
  return true;
}

/** Lists `dir`, using the native fallback for a directory nsh's readdir refuses as too large. */
async function readDirectory(dir: string, limit: number): Promise<RawEntry[]> {
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    return entries.map((e) => ({ name: e.name, isDirectory: e.isDirectory() }));
  } catch (e) {
    if ((e as { code?: string }).code !== "ERR_OUT_OF_RANGE") throw e;
  }
  const names = await Dirs.listFirst(dir, Math.max(1, limit));
  return names.map((name) => {
    const isDirectory = name.endsWith("/");
    return { name: isDirectory ? name.slice(0, -1) : name, isDirectory };
  });
}

/**
 * Walks `root` for its files, relative with "/" separators: `.git`,
 * `node_modules`, `target`, `dist`, `build` and dot-directories are left
 * out, and at most `limit` files are listed.
 */
export async function walkFiles(root: string, limit: number = FILE_LIMIT): Promise<string[]> {
  const files: string[] = [];
  const stack = [root];
  while (stack.length > 0 && files.length < limit) {
    const dir = stack.pop()!;
    let entries: RawEntry[];
    try {
      entries = await readDirectory(dir, limit - files.length);
    } catch {
      continue;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const children: string[] = [];
    for (const entry of entries) {
      if (entry.isDirectory) {
        if (entry.name.startsWith(".") || SKIPPED.has(entry.name)) continue;
        children.push(path.join(dir, entry.name));
        continue;
      }
      if (files.length >= limit) break;
      const relative = relativeTo(root, path.join(dir, entry.name));
      if (relative !== null) files.push(relative);
    }
    // The stack is last-in first-out: push in reverse to walk in name order.
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
  }
  return files;
}

/** The paths in `git ls-files -z` output, with "/" separators. */
export function parseGitFiles(stdout: string): string[] {
  const parts = stdout.includes("\0") ? stdout.split("\0") : stdout.split("\n");
  const files: string[] = [];
  for (let part of parts) {
    if (part.endsWith("\r")) part = part.slice(0, -1);
    if (part.length > 0) files.push(part.replace(/\\/g, "/"));
  }
  return files;
}

/** A Quick Open query and the line it names (from 0), if any. */
export interface QuickQuery {
  /** The path part, fuzzy matched. */
  text: string;
  /** The line to open at, from 0; `null` when the query names none. */
  line: number | null;
}

/**
 * `app.ts:42` opens `app.ts` at line 41 (from 0). A query without a number
 * after its last colon is a path like any other.
 */
export function parseQuickQuery(query: string): QuickQuery {
  const match = /^(.*):(\d+)$/.exec(query);
  if (!match || match[1].length === 0) return { text: query, line: null };
  const line = Number(match[2]);
  return Number.isSafeInteger(line) ? { text: match[1], line: Math.max(0, line - 1) } : { text: query, line: null };
}

/**
 * The open folder's files for Quick Open. The first `load()` reads them;
 * later tree listings keep it current without a rescan on every keystroke.
 */
export class FileIndex {
  readonly root: string;
  private readonly git: Git | null;
  private paths: string[] = [];
  private lower: string[] = [];
  private loaded = false;
  private loading: Promise<void> | null = null;
  private gitBacked = false;
  private gitRefresh: Promise<void> | null = null;
  private gitDirty = false;

  constructor(root: string, git: Git | null) {
    this.root = root;
    this.git = git;
  }

  /** The files, relative with "/" separators. */
  files(): readonly string[] {
    return this.paths;
  }

  /** The files lower-cased, in the same order. */
  lowerFiles(): readonly string[] {
    return this.lower;
  }

  /** Reads the file list once; later calls wait for the first or a pending git refresh. */
  ensureLoaded(): Promise<void> {
    if (this.loaded) return this.gitRefresh ?? Promise.resolve();
    this.loading ??= this.load().finally(() => (this.loading = null));
    return this.loading;
  }

  private async load(): Promise<void> {
    const fromGit = await this.readGit();
    if (fromGit !== null) {
      this.gitBacked = true;
      this.setPaths(fromGit);
    } else {
      this.gitBacked = false;
      this.setPaths(await walkFiles(this.root));
    }
    this.loaded = true;
  }

  private async readGit(): Promise<string[] | null> {
    if (!this.git) return null;
    try {
      const output = await this.git(["ls-files", "-co", "--exclude-standard", "-z"]);
      return output.code === 0 ? parseGitFiles(output.stdout) : null;
    } catch {
      return null;
    }
  }

  /**
   * The tree read `dir` again. In a git folder the list is read from git
   * again (so .gitignore still holds); otherwise the listing changes the
   * files under `dir` in place.
   */
  syncListing(dir: string, listing: Listing): void {
    if (!this.loaded) return;
    if (this.gitBacked) {
      this.gitDirty = true;
      this.refreshGit();
      return;
    }
    this.applyListing(dir, listing);
  }

  private refreshGit(): void {
    if (this.gitRefresh) return;
    this.gitRefresh = (async () => {
      while (this.gitDirty) {
        this.gitDirty = false;
        const files = await this.readGit();
        if (files === null) return;
        this.setPaths(files);
      }
    })().finally(() => {
      this.gitRefresh = null;
      if (this.gitDirty) this.refreshGit();
    });
  }

  private applyListing(dir: string, listing: Listing): void {
    const inFolder = relativeTo(this.root, dir);
    if (inFolder === null && dir !== this.root) return;
    const prefix = inFolder ? inFolder + "/" : "";
    const children = new Map<string, boolean>();
    for (const entry of listing.entries) {
      const relative = relativeTo(this.root, entry.path);
      if (relative === null || !relative.startsWith(prefix)) continue;
      const name = relative.slice(prefix.length);
      if (name.length === 0 || name.includes("/")) continue;
      children.set(name, entry.isDirectory);
    }

    const next: string[] = [];
    for (const file of this.paths) {
      if (!file.startsWith(prefix) || listing.truncated) {
        next.push(file);
        continue;
      }
      const rest = file.slice(prefix.length);
      const slash = rest.indexOf("/");
      if (slash < 0) {
        // A file directly in the directory stays only if it is still a file there.
        if (children.get(rest) === false) next.push(file);
      } else {
        // A file deeper down stays while its top directory is still there.
        if (children.get(rest.slice(0, slash)) === true) next.push(file);
      }
    }

    const present = new Set(next);
    for (const entry of listing.entries) {
      if (entry.isDirectory) continue;
      const relative = relativeTo(this.root, entry.path);
      if (relative === null || !relative.startsWith(prefix)) continue;
      const name = relative.slice(prefix.length);
      if (name.length === 0 || name.includes("/") || !walked(relative) || present.has(relative)) continue;
      present.add(relative);
      next.push(relative);
    }
    this.setPaths(next);
  }

  private setPaths(paths: readonly string[]): void {
    const seen = new Set<string>();
    const files: string[] = [];
    for (const file of paths) {
      if (seen.has(file)) continue;
      seen.add(file);
      files.push(file);
    }
    this.paths = files;
    this.lower = files.map((file) => file.toLowerCase());
  }
}

/** A `FileIndex` of `root`, reading git through `git` when given. */
export function fileIndex(root: string, git: Git | null): FileIndex {
  return new FileIndex(root, git);
}
