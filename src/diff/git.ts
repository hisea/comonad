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

/** A running git command's output, as it comes. */
export interface GitStreamHandlers {
  /** A piece of standard output. */
  stdout?: (chunk: string) => void;
  /** A piece of standard error. */
  stderr?: (chunk: string) => void;
}

/** A git command started by `Git.stream`. */
export interface GitStream {
  /** Resolves when git exits, with all its output. */
  done: Promise<GitOutput>;
  /** Ends git and its children now. */
  kill(): void;
}

/** Runs git with `args` in one folder. Rejects only when git could not be run at all. */
export type Git = ((args: readonly string[]) => Promise<GitOutput>) & {
  /** The bytes of blob `id`, for formats text cannot carry; `null` when it cannot be read. `allowLarge`: the user chose Open anyway. */
  blob?: (id: string, allowLarge?: boolean) => Promise<GitBlob | null>;
  /** Runs git and streams its output; when it is absent, callers fall back to `Git`. */
  stream?: (args: readonly string[], handlers: GitStreamHandlers) => Promise<GitStream>;
};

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
  const start = async () => {
    ready ??= fs.mkdir(cwd, { recursive: true }).catch(() => undefined);
    await ready;
  };
  const line = ["--no-optional-locks", "-C", folder];
  const git = (async (args: readonly string[]) => {
    await start();
    const out = await process.run("git", [...line, ...args], { cwd, timeoutMs: 20_000 });
    return { code: out.code ?? null, stdout: out.stdout, stderr: out.stderr };
  }) as Git;
  git.blob = async (id: string, allowLarge = false) => Images.gitBlob(folder, id, allowLarge);
  git.stream = async (args, handlers) => {
    await start();
    const child = process.spawn("git", [...line, ...args], { cwd, timeoutMs: 20_000 });
    let stdout = "";
    let stderr = "";
    const done = new Promise<GitOutput>((resolve) => {
      child.on("stdout", (chunk) => {
        stdout += chunk;
        handlers.stdout?.(chunk);
      });
      child.on("stderr", (chunk) => {
        stderr += chunk;
        handlers.stderr?.(chunk);
      });
      child.on("exit", (exit) => {
        const error = exit.error;
        if (error) stderr += `${stderr === "" || stderr.endsWith("\n") ? "" : "\n"}${error}`;
        resolve({ code: exit.code ?? null, stdout, stderr });
      });
    });
    return {
      done,
      kill: () => {
        try {
          child.kill();
        } catch {
          // It had already exited.
        }
      },
    };
  };
  return git;
}
