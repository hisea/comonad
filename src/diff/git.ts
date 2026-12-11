// Running git for the open folder. Everything that needs git goes through a
// `Git`, so tests can answer with recorded output: the headless test engine
// cannot start processes (nsh 0.9.0).

import fs from "fs/promises";
import process from "process";
import { Images } from "comonad-native";

/** An image blob from git: a data URI and its details (the Rust module reads the header). */
export interface GitBlob {
  data: string;
  format: string;
  width: number;
  height: number;
  size: number;
}

/** What a git command gave. */
export interface GitOutput {
  /** The exit status; `null` when a signal ended git. */
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Runs git with `args` in one folder. Rejects only when git could not be run at all. */
export interface Git {
  (args: readonly string[]): Promise<GitOutput>;
  /** The bytes of blob `id`, for formats text cannot carry; `null` when it cannot be read. `allowLarge`: the user chose Open anyway. */
  blob?(id: string, allowLarge?: boolean): Promise<GitBlob | null>;
}

/**
 * Where git is started. nsh refuses a child whose working directory is not in
 * an `fs.write` root; the app's data directory is one (`${dataDir}` in
 * `nsh.json`). A host without a data directory (a headless run) has only the
 * tests' root, `/tmp/comonad-tests`. git writes nothing there: `-C` sends it
 * to the open folder.
 */
export function gitCwd(dataDir: string | null = process.dataDir): string {
  return dataDir ?? "/tmp/comonad-tests";
}

/**
 * The `Git` of `folder`: `git -C <folder> …`, started in `cwd`, which is made
 * if it is missing (nsh makes the data directory only when it picks the
 * directory itself). `--no-optional-locks` keeps `git status` from writing
 * the index while an agent works in the repository.
 */
export function gitIn(folder: string, cwd: string = gitCwd()): Git {
  let ready: Promise<unknown> | null = null;
  const run = async (args: readonly string[]): Promise<GitOutput> => {
    ready ??= fs.mkdir(cwd, { recursive: true }).catch(() => undefined);
    await ready;
    const out = await process.run("git", ["--no-optional-locks", "-C", folder, ...args], { cwd, timeoutMs: 20_000 });
    return { code: out.code ?? null, stdout: out.stdout, stderr: out.stderr };
  };
  run.blob = async (id: string, allowLarge = false) => Images.gitBlob(folder, id, allowLarge);
  return run;
}
