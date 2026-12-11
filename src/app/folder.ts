// The open folder: the one piece of app state the views build on. Comonad has
// no workspace concept, so this is only the folder the user is looking at.

import { signal } from "nsh";
import fs from "fs/promises";
import path from "path";
import { Folders, Launch } from "comonad-native";
import { defaultStoreDir } from "../annotations/store";
import { confirmUnsaved } from "../files/edit";
import { prepareFolderNavigation } from "./recent";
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
  if (resolved !== current() && !(await confirm())) return false;
  if (resolved !== current()) {
    // Recent files and history are read before the folder shows, so a quick
    // switch after it opens already has them.
    await prepareFolderNavigation(resolved, storeDir()).catch((e) => console.warn("recent files", e));
  }
  current.set(resolved);
  return true;
}

/** Shows the system's folder dialog and opens the folder the user chose; nothing when cancelled. */
export async function chooseFolder(): Promise<void> {
  const picked = await Folders.pick();
  if (picked) await setOpenFolder(picked);
}

/**
 * The folder named on the command line (`comonad path/to/repo`): the last
 * argument, resolved against `cwd`. It is none when the last argument is a flag
 * or follows one, as it then is the flag's value: the development host is
 * started with `--name Comonad … -ApplePersistenceIgnoreState YES`. Whether
 * the folder exists is checked when it is opened.
 */
export function folderArgument(args: readonly string[], cwd: string): string | null {
  const isFlag = (a: string | undefined) => a !== undefined && a.startsWith("-");
  const arg = args[args.length - 1];
  if (!arg || isFlag(arg) || isFlag(args[args.length - 2])) return null;
  return cwd ? path.resolve(cwd, arg) : path.resolve(arg);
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
  testStoreDir = (await Launch.storeDirForTests()) ?? null;
  await openLaunch({ args: await Launch.args(), cwd: await Launch.cwd() }, host);
}
