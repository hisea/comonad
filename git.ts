// Running git for the open folder. Everything that needs git goes through a
// `Git`, so tests can answer with recorded output: the headless test engine
// cannot start processes (nsh 0.9.0).

import process from "process";

/** What a git command gave. */
export interface GitOutput {
  /** The exit status; `null` when a signal ended git. */
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Runs git with `args` in one folder. Rejects only when git could not be run at all. */
export type Git = (args: readonly string[]) => Promise<GitOutput>;

/**
 * The `Git` of `folder`: `git -C <folder> …`. The child's working directory
 * must be inside an `fs.write` root, so it is the app's data directory (the
 * default), and `-C` points git at the folder, which needs no write grant.
 * `--no-optional-locks` keeps `git status` from writing the index while an
 * agent works in the repository.
 */
export function gitIn(folder: string): Git {
  return async (args) => {
    const out = await process.run("git", ["--no-optional-locks", "-C", folder, ...args], { timeoutMs: 20_000 });
    return { code: out.code ?? null, stdout: out.stdout, stderr: out.stderr };
  };
}
