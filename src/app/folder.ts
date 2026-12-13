// The open folder: the one piece of app state the views build on. Comonad has
// no workspace concept, so this is only the folder the user is looking at.

import { signal } from "nsh";
import fs from "fs/promises";
import path from "path";
import { Folders, Launch } from "comonad-native";
import { defaultStoreDir } from "../annotations/store";
import { confirmUnsaved } from "../files/edit";
import { loadRecentFolders } from "./recentFolders";
import { openLaunch, type OpenHost } from "../open/windows";

const current = signal<string | null>(null);

/** The open folder's absolute path, or `null` while none is open (reactive). */
export function openFolder(): string | null {
  return current();
}

/**
 * Makes `dir` the open folder if it is an existing directory, once the open
 * file's unsaved changes, if any, are saved or discarded (the user is asked);
 * says whether it did. `confirm` asks (tests stand in for the user).
 *
 * The folder is set as soon as the answer is in; its recent files and history
 * are read in the background, so no switch waits for the disk.
 */
export async function setOpenFolder(
  dir: string,
  confirm: () => Promise<boolean> = confirmUnsaved,
): Promise<boolean> {
  const resolved = path.resolve(dir);
  try {
    if (!(await fs.stat(resolved)).isDirectory()) return false;
  } catch {
    return false;
  }
  return showFolder(resolved, confirm);
}

/**
 * Switches to `dir`, which is known to be a folder already: the worktree the
 * location picker chose, whose path git just listed. Nothing waits for a
 * `stat` or for the folder's stored history: the window shows `dir` in the
 * same frame as the choice, and what the folder needs arrives after it.
 */
export async function switchToFolder(
  dir: string,
  confirm: () => Promise<boolean> = confirmUnsaved,
): Promise<boolean> {
  return showFolder(path.resolve(dir), confirm);
}

/** Makes `resolved` the open folder, once its unsaved changes are answered. */
async function showFolder(resolved: string, confirm: () => Promise<boolean>): Promise<boolean> {
  if (resolved === current()) return true;
  if (!(await confirm())) return false;
  current.set(resolved);
  return true;
}

/** Shows the system's folder dialog and opens the folder the user chose; nothing when cancelled. */
export async function chooseFolder(): Promise<void> {
  const picked = await Folders.pick();
  if (picked) await setOpenFolder(picked);
}

let testStoreDir: string | null = null;

/**
 * Where the annotation store files are: in the app's own data directory, the
 * only place for them (null when the host has none, as in headless runs). A
 * headless test gives a directory of its own through
 * `Launch.storeDirForTests`, a native function it stands in for; the app has
 * no option for it.
 */
export function storeDir(): string | null {
  return testStoreDir ?? defaultStoreDir();
}

/** Opens the folder or file given on the command line, if any. */
export async function openLaunchFolder(host: OpenHost): Promise<void> {
  const params = host.params ?? {};
  const store = typeof params.storeDir === "string" ? params.storeDir : null;
  testStoreDir = (await Launch.storeDirForTests()) ?? store;
  void loadRecentFolders(storeDir());
  // An embedding host that asks for no folder gets the empty state.
  if (params.folder === null) return;
  const args = await Launch.args();
  const folder = typeof params.folder === "string" ? params.folder : null;
  await openLaunch({ args: folder === null ? args : [folder], cwd: await Launch.cwd() }, host);
}
