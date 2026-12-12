// What a folder's views showed the last time it was open, kept in memory so a
// switch back to a worktree shows its tree, its changes and its worktrees at
// once, then refreshes them from the disk. Nothing is written: the disk stays
// the source of truth, and the cached values are replaced by what it says.

import type { ChangesResult } from "../diff/changes";
import type { Listing } from "../files/tree";
import type { RepositoryResult } from "../git/repository";

/** The tree of a folder: the folders that were open, and the listings read. */
export interface TreeSnapshot {
  expanded: readonly string[];
  listings: ReadonlyMap<string, Listing>;
}

interface CachedFolder {
  tree?: TreeSnapshot;
  changes?: ChangesResult;
  repository?: RepositoryResult;
}

/** How many folders keep what they showed; the oldest goes first. */
export const CACHED_FOLDERS = 8;

// The map's order is the order folders were last shown in.
const folders = new Map<string, CachedFolder>();

function entry(folder: string): CachedFolder | undefined {
  return folders.get(folder);
}

/** `folder`'s entry, made the most recent one and kept within the limit. */
function touch(folder: string): CachedFolder {
  const known = folders.get(folder) ?? {};
  folders.delete(folder);
  folders.set(folder, known);
  while (folders.size > CACHED_FOLDERS) {
    const oldest = folders.keys().next().value;
    if (oldest === undefined) break;
    folders.delete(oldest);
  }
  return known;
}

/** The tree `folder` showed last time, if it was open before. */
export function cachedTree(folder: string): TreeSnapshot | undefined {
  return entry(folder)?.tree;
}

/** Keeps the tree `folder` shows now, for the next visit. */
export function rememberTree(folder: string, tree: TreeSnapshot): void {
  touch(folder).tree = tree;
}

/** The changes `folder` showed last time, if it was open before. */
export function cachedChanges(folder: string): ChangesResult | null {
  return entry(folder)?.changes ?? null;
}

/** Keeps the changes `folder` showed now, for the next visit. */
export function rememberChanges(folder: string, result: ChangesResult): void {
  touch(folder).changes = result;
}

/** What git said about `folder`'s repository last time, if it was open before. */
export function cachedRepository(folder: string): RepositoryResult | null {
  return entry(folder)?.repository ?? null;
}

/** Keeps what git said about `folder`'s repository now, for the next visit. */
export function rememberRepository(folder: string, result: RepositoryResult): void {
  touch(folder).repository = result;
}

/** Forgets every folder's cached view (a test starts with none). */
export function forgetCachedFolders(): void {
  folders.clear();
}
