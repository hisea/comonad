// Reading the open folder for the sidebar tree: one directory at a time, as
// its folder is first expanded.

import fs from "fs/promises";
import path from "path";

/** The most entries nsh's `readdir` returns for one directory (nsh 0.9.0). */
export const READDIR_LIMIT = 10_000;

/** An entry of a directory, as the tree shows it. */
export interface Entry {
  /** Its absolute path: the tree item's id. */
  path: string;
  name: string;
  isDirectory: boolean;
}

/** A directory's entries in the tree's order, and whether `readdir` cut the list. */
export interface Listing {
  entries: Entry[];
  truncated: boolean;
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
 * says the raw list was as long as `readdir` lists, so it may be cut.
 */
export function arrange(
  dir: string,
  raw: readonly { name: string; isDirectory(): boolean }[],
): Listing {
  const entries = raw
    .filter((d) => !HIDDEN.has(d.name))
    .map((d) => ({ path: path.join(dir, d.name), name: d.name, isDirectory: d.isDirectory() }));
  entries.sort((a, b) =>
    a.isDirectory !== b.isDirectory ? (a.isDirectory ? -1 : 1) : compareNames(a.name, b.name),
  );
  return { entries, truncated: raw.length >= READDIR_LIMIT };
}

/** Lists directory `dir` for the tree. */
export async function listDirectory(dir: string): Promise<Listing> {
  return arrange(dir, await fs.readdir(dir, { withFileTypes: true }));
}
