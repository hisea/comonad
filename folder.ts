// The open folder: the one piece of app state the views build on. Comonad has
// no workspace concept, so this is only the folder the user is looking at.

import { signal } from "nsh";
import fs from "fs/promises";
import path from "path";
import process from "process";
import { Folders, Launch } from "comonad-native";
import { confirmUnsaved } from "./edit";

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

/**
 * The data directory given on the command line with `--data-dir DIR`, as
 * `comonad-mcp` takes it, resolved against `cwd`; null when none is given.
 */
export function dataDirArgument(args: readonly string[], cwd: string): string | null {
  const i = args.lastIndexOf("--data-dir");
  const dir = i === -1 ? undefined : args[i + 1];
  if (!dir || dir.startsWith("-")) return null;
  return cwd ? path.resolve(cwd, dir) : path.resolve(dir);
}

/**
 * Where a `--data-dir` may be: the tests' write root, the one folder besides
 * the app's own data directory that `nsh.json` lets the app write in. The app
 * could not keep a store anywhere else.
 */
export const DATA_DIR_ROOT = "/tmp/comonad-tests";

/**
 * The data directory the annotation store is in: `dir` (null: there is none,
 * as in headless runs), and whether it was given with `--data-dir`. Or, when
 * the one given cannot be used, why: the app then uses no store at all, rather
 * than another one than the user asked for.
 */
export type DataDirChoice = { dir: string | null; given: boolean } | { unusable: string };

/** The data directory to use when `--data-dir` gave `given` (null: none given) and the app's own is `own`. */
export function chooseDataDir(given: string | null, own: string | null): DataDirChoice {
  if (given === null) return { dir: own, given: false };
  if (given.startsWith(DATA_DIR_ROOT + "/")) return { dir: given, given: true };
  return {
    unusable:
      `The data directory ${given}, given with --data-dir, cannot be used: the app may only write in its own ` +
      `data directory or in ${DATA_DIR_ROOT}. Annotations are kept only until the app quits.`,
  };
}

let launchDataDir: DataDirChoice | null = null;

/** The data directory to use, as the command line chose it (the app's own until it was read). */
export function dataDir(): DataDirChoice {
  return launchDataDir ?? { dir: process.dataDir ?? null, given: false };
}

/** Opens the folder given on the command line, if any and if it is a directory. */
export async function openLaunchFolder(): Promise<void> {
  const args = await Launch.args();
  const cwd = await Launch.cwd();
  launchDataDir = chooseDataDir(dataDirArgument(args, cwd), process.dataDir ?? null);
  if ("unusable" in launchDataDir) console.error(launchDataDir.unusable);
  const dir = folderArgument(args, cwd);
  if (dir) await setOpenFolder(dir);
}
