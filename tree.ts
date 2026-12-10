// Reading the open folder for the sidebar tree: one directory at a time, as
// its folder is first expanded.

import fs from "fs/promises";
import path from "path";
import { Dirs } from "comonad-native";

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

/** How a directory is read: nsh's `readdir`, and the native fallback for one it refuses as too large. */
export interface DirectoryReader {
  readdir(dir: string): Promise<RawEntry[]>;
  /** The first `limit` names of `dir`, a directory's ending with `/`. */
  listFirst(dir: string, limit: number): Promise<string[]>;
}

const nshReader: DirectoryReader = {
  readdir: (dir) => fs.readdir(dir, { withFileTypes: true }),
  listFirst: (dir, limit) => Dirs.listFirst(dir, limit),
};

/**
 * Lists directory `dir` for the tree. nsh's `readdir` rejects a directory of
 * more than 10,000 entries (or 1 MiB of names) with `ERR_OUT_OF_RANGE` and
 * gives none of them; such a directory shows its first 10,000 entries, cut.
 */
export async function listDirectory(dir: string, reader: DirectoryReader = nshReader): Promise<Listing> {
  try {
    return arrange(dir, await reader.readdir(dir));
  } catch (e) {
    if ((e as { code?: string }).code !== "ERR_OUT_OF_RANGE") throw e;
  }
  const raw = (await reader.listFirst(dir, READDIR_LIMIT)).map((n) => {
    const isDir = n.endsWith("/");
    return { name: isDir ? n.slice(0, -1) : n, isDirectory: () => isDir };
  });
  return arrange(dir, raw, true);
}
