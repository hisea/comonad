// Reading the open folder for the sidebar tree: one directory at a time, as
// its folder is expanded, and again as the tree follows the disk.

import fs from "fs/promises";
import path from "path";
import { Dirs, Tree as NativeTree, type DirUpdate as NativeDirUpdate, type TreeEntry as NativeTreeEntry } from "comonad-native";

/** The most entries nsh's `readdir` lists for one directory (nsh 0.9.0); a larger one shows this many. */
export const READDIR_LIMIT = 10_000;

/** An entry of a directory, as the tree shows it. */
export interface Entry {
  /** Its absolute path: the tree item's id. */
  path: string;
  name: string;
  isDirectory: boolean;
}

/** A directory's entries in the tree's order, and whether the list is cut. */
export interface Listing {
  entries: Entry[];
  truncated: boolean;
}

/** A raw directory entry, as `readdir` gives it. */
export interface RawEntry {
  name: string;
  isDirectory(): boolean;
}

/** Names the tree never shows. */
const HIDDEN = new Set([".git"]);

function compareNames(a: string, b: string): number {
  const la = a.toLowerCase();
  const lb = b.toLowerCase();
  if (la !== lb) return la < lb ? -1 : 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Puts a directory's raw entries in the tree's order: folders first, then
 * files, each by name (ignoring case first); `.git` left out. `truncated`
 * says the raw list is only part of the directory.
 */
export function arrange(dir: string, raw: readonly RawEntry[], truncated = false): Listing {
  const entries = raw
    .filter((d) => !HIDDEN.has(d.name))
    .map((d) => ({ path: path.join(dir, d.name), name: d.name, isDirectory: d.isDirectory() }));
  entries.sort((a, b) =>
    a.isDirectory !== b.isDirectory ? (a.isDirectory ? -1 : 1) : compareNames(a.name, b.name),
  );
  return { entries, truncated };
}

/**
 * `listing` of `dir` without the vault's own `.obsidian`: the one directly in
 * the opened folder `root`. Any other folder of the name is listed.
 */
export function withoutVaultConfig(root: string, dir: string, listing: Listing): Listing {
  if (dir !== root) return listing;
  const entries = listing.entries.filter((e) => !(e.isDirectory && e.name === ".obsidian"));
  return entries.length === listing.entries.length ? listing : { ...listing, entries };
}

/** Whether two listings of a directory show the same entries. */
export function sameListing(a: Listing, b: Listing): boolean {
  if (a.truncated !== b.truncated || a.entries.length !== b.entries.length) return false;
  return a.entries.every((e, i) => e.path === b.entries[i].path && e.isDirectory === b.entries[i].isDirectory);
}

/** How long a file counts as recently changed, in milliseconds. */
export const RECENT_MS = 60_000;

/** The most files whose times a refresh of the tree reads. */
export const RECENT_STAT_LIMIT = 2_000;

/**
 * The files of `listings` changed on disk in the last `RECENT_MS` before
 * `now`: their paths. Reads the times of at most `RECENT_STAT_LIMIT` files;
 * a file that cannot be read is left out.
 */
export async function recentlyChanged(
  listings: Iterable<Listing>,
  now: number,
  stat: (file: string) => Promise<{ mtimeMs: number }> = (f) => fs.stat(f),
): Promise<Set<string>> {
  const files: string[] = [];
  for (const listing of listings) {
    for (const e of listing.entries) if (!e.isDirectory && files.length < RECENT_STAT_LIMIT) files.push(e.path);
  }
  const times = await Promise.all(files.map((f) => stat(f).then((s) => s.mtimeMs, () => -Infinity)));
  return new Set(files.filter((_, i) => now - times[i] < RECENT_MS));
}

/** How a directory is read: the native listing, and the fallbacks for tests. */
export interface DirectoryReader {
  /** The tree's listing of `dir`, at most `limit` entries. */
  list?(dir: string, limit: number): Promise<Listing>;
  readdir(dir: string): Promise<RawEntry[]>;
  /** The first `limit` names of `dir`, a directory's ending with `/`. */
  listFirst(dir: string, limit: number): Promise<string[]>;
}

function toListing(entries: readonly NativeTreeEntry[], truncated: boolean): Listing {
  return {
    entries: entries.map((e) => ({ path: e.path, name: e.name, isDirectory: e.isDirectory })),
    truncated,
  };
}

const nshReader: DirectoryReader = {
  list: async (dir, limit) => {
    const listing = await NativeTree.list(dir, limit);
    return toListing(listing.entries, listing.truncated);
  },
  readdir: (dir) => fs.readdir(dir, { withFileTypes: true }),
  listFirst: (dir, limit) => Dirs.listFirst(dir, limit),
};

/**
 * Lists directory `dir` for the tree. nsh's `readdir` rejects a directory of
 * more than 10,000 entries (or 1 MiB of names) with `ERR_OUT_OF_RANGE` and
 * gives none of them; such a directory shows its first 10,000 entries, cut
 * only when it has more (one too many is asked for, to tell).
 */
export async function listDirectory(dir: string, reader: DirectoryReader = nshReader): Promise<Listing> {
  if (reader.list) return reader.list(dir, READDIR_LIMIT);
  try {
    return arrange(dir, await reader.readdir(dir));
  } catch (e) {
    if ((e as { code?: string }).code !== "ERR_OUT_OF_RANGE") throw e;
  }
  const names = await reader.listFirst(dir, READDIR_LIMIT + 1);
  const raw = names.slice(0, READDIR_LIMIT).map((n) => {
    const isDir = n.endsWith("/");
    return { name: isDir ? n.slice(0, -1) : n, isDirectory: () => isDir };
  });
  return arrange(dir, raw, names.length > READDIR_LIMIT);
}

/** A directory whose listing a watcher looked at again. */
export interface DirRefresh {
  dir: string;
  entries: readonly Entry[];
  truncated: boolean;
  missing: boolean;
  error: string;
  changed: boolean;
}

/** What one poll of the tree found changed. */
export interface TreeRefresh {
  listings: DirRefresh[];
  recent: string[];
  recentChanged: boolean;
}

/** Looks at `dirs` again in Rust: only listings that changed come back. */
export async function refreshTree(
  id: string,
  dirs: readonly string[],
  limit: number,
  now: number,
  recentMs: number,
  recentLimit: number,
): Promise<TreeRefresh> {
  const result = await NativeTree.refresh(id, [...dirs], limit, now, recentMs, recentLimit);
  return {
    listings: result.listings.map((d: NativeDirUpdate) => ({
      dir: d.dir,
      entries: d.entries.map((e) => ({ path: e.path, name: e.name, isDirectory: e.isDirectory })),
      truncated: d.truncated,
      missing: d.missing,
      error: d.error,
      changed: d.changed,
    })),
    recent: result.recent,
    recentChanged: result.recentChanged,
  };
}

/** Forgets a tree watcher. */
export function finishTree(id: string): void {
  NativeTree.finish(id);
}
