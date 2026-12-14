// The folders opened lately, for the empty state and Switch Folder: remembered
// across launches in the app's own data directory, never in a folder. What a row says about its
// folder (its branch, the repository it is a worktree of, a vault) is read
// from a few files when the list is shown, without running git.

import { signal } from "nsh";
import fs from "fs/promises";
import path from "path";

/** How many folders the empty state lists. */
export const RECENT_FOLDERS = 4;
/** How many folders are remembered, for Switch Folder. */
export const RECENT_HISTORY = 20;
const FILE = "recent-folders.json";

export interface RecentFolder {
  folder: string;
  name: string;
  /** "main · ~/Code", "worktree of comonad", "vault · ~/Notes", or where it is. */
  detail: string;
  vault: boolean;
}

/** `folders` with `folder` first and once. */
export function touchFolder(folders: readonly string[], folder: string): string[] {
  return [folder, ...folders.filter((f) => f !== folder)].slice(0, RECENT_HISTORY);
}

/** `dir` with a home directory written `~`. */
export function shortenHome(dir: string): string {
  return dir.replace(/^\/(Users|home)\/[^/]+(?=\/|$)/, "~");
}

/** What a row says, from what the folder's `.git` and `.obsidian` hold. */
export function folderDetail(
  folder: string,
  facts: { head: string | null; gitFile: string | null; vault: boolean },
): string {
  const parent = shortenHome(path.dirname(folder));
  const linked = facts.gitFile?.match(/^gitdir:\s*(.*?)\/(?:\.git\/)?worktrees\/[^/]+\s*$/m);
  if (linked) return `worktree of ${path.basename(linked[1]).replace(/\.git$/, "")}`;
  if (facts.head !== null) {
    const branch = facts.head.match(/^ref: refs\/heads\/(.+?)\s*$/m);
    return `${branch ? branch[1] : "detached"} · ${parent}`;
  }
  return facts.vault ? `vault · ${parent}` : parent;
}

const read = (file: string) => fs.readFile(file, "utf8").then((text) => String(text), () => null);
const isDirectory = (file: string) => fs.stat(file).then((s) => s.isDirectory(), () => false);

async function describe(folder: string): Promise<RecentFolder> {
  const git = path.join(folder, ".git");
  const facts = (await isDirectory(git))
    ? { head: await read(path.join(git, "HEAD")), gitFile: null }
    : { head: null, gitFile: await read(git) };
  const vault = await isDirectory(path.join(folder, ".obsidian"));
  return { folder, name: path.basename(folder) || folder, detail: folderDetail(folder, { ...facts, vault }), vault };
}

let paths: string[] = [];
const listed = signal<readonly RecentFolder[]>([]);
/** Reads and writes, one after another, so none undoes another. */
let queue: Promise<unknown> = Promise.resolve();

/** The recent folders that still exist, newest first (reactive). */
export function recentFolders(): readonly RecentFolder[] {
  return listed();
}

async function stored(dir: string): Promise<string[]> {
  try {
    const data = JSON.parse((await read(path.join(dir, FILE))) ?? "[]");
    return Array.isArray(data) ? data.filter((f): f is string => typeof f === "string") : [];
  } catch {
    return [];
  }
}

async function show(): Promise<void> {
  const there: string[] = [];
  for (const folder of paths) if (await isDirectory(folder)) there.push(folder);
  listed.set(await Promise.all(there.map(describe)));
}

function enqueue(task: () => Promise<void>): Promise<void> {
  const next = queue.then(task).catch((e) => console.warn("recent folders", e));
  queue = next;
  return next;
}

/** Reads the list kept in `dir` (null: the host keeps none). */
export function loadRecentFolders(dir: string | null): Promise<void> {
  return enqueue(async () => {
    if (dir !== null) paths = await stored(dir);
    await show();
  });
}

/** Changes the list, keeps it in `dir` and shows it. */
function change(dir: string | null, to: (folders: readonly string[]) => string[]): Promise<void> {
  return enqueue(async () => {
    paths = to(dir === null ? paths : await stored(dir));
    if (dir !== null) {
      await fs.mkdir(dir, { recursive: true });
      const file = path.join(dir, FILE);
      const temporary = `${file}.${crypto.randomUUID()}.tmp`;
      await fs.writeFile(temporary, JSON.stringify(paths, null, 2) + "\n");
      await fs.rename(temporary, file);
    }
    await show();
  });
}

/** Puts `folder` first in the list, and keeps it in `dir`. */
export function rememberFolder(folder: string, dir: string | null): Promise<void> {
  return change(dir, (folders) => touchFolder(folders, folder));
}

/** Drops `folder` from the list; the folder itself is left alone. */
export function forgetFolder(folder: string, dir: string | null): Promise<void> {
  return change(dir, (folders) => folders.filter((f) => f !== folder));
}
