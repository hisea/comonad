// The `comonad` command: a small shell script that hands a path (and a line
// and column) to the running app through its `comonad://` link, or starts it.
// The palette command "Install command-line tool" writes it into the first of
// `~/.local/bin` and `/usr/local/bin` that is writable and on PATH, asking
// before it replaces one.

import fs from "fs/promises";
import os from "os";
import path from "path";
import process from "process";
import { AlertDialog } from "nsh/base";

/** The command's name. */
export const CLI_NAME = "comonad";

/**
 * The script the command is. macOS and Linux have a way to open a link;
 * Windows uses the app's declared file types for files and a shortcut for
 * line numbers, so the shell script is not installed there.
 */
export function cliScript(): string {
  return `#!/bin/sh
# comonad: open a file (with a line and column) or a folder in Comonad.
# Installed by Comonad's "Install command-line tool" command.
set -eu

case "\${1:-}" in
  -h|--help)
    echo "Usage: comonad <path>[:line[:column]]"
    exit 0
    ;;
esac

if [ "$#" -eq 0 ]; then
  case "$(uname -s)" in
    Darwin) exec open -a Comonad ;;
    *) echo "comonad: give a path to open" >&2; exit 2 ;;
  esac
fi

# A relative path is relative to the shell's directory, not the app's.
target=$1
case "$target" in
  /*) ;;
  *) target="$PWD/$target" ;;
esac

# Percent-encode every byte: the link's target is a query value and a path
# may hold spaces, #, ? or &.
encoded=$(printf '%s' "$target" | od -An -v -tx1 | tr -d ' \\n' | sed 's/../%&/g')

case "$(uname -s)" in
  Darwin) exec open "comonad://open?target=$encoded" ;;
  Linux) exec xdg-open "comonad://open?target=$encoded" ;;
  *) echo "comonad: no link launcher on this system" >&2; exit 1 ;;
esac
`;
}

/** One place the command may go. */
export interface CliDirectory {
  /** Its absolute path. */
  path: string;
  /** It is on the PATH the user's shell has. */
  onPath: boolean;
}

/**
 * Where the command may go, in the order to try: `/usr/local/bin`, then
 * `~/.local/bin`. Only directories on `pathEnv` count.
 */
export function cliDirectories(home: string, pathEnv: string): CliDirectory[] {
  const entries = pathEnv.split(path.delimiter).filter((p) => p !== "");
  const onPath = (dir: string) => entries.includes(dir);
  return [
    { path: "/usr/local/bin", onPath: onPath("/usr/local/bin") },
    { path: path.join(home, ".local", "bin"), onPath: onPath(path.join(home, ".local", "bin")) },
  ].filter((d) => d.onPath);
}

/** How installing went. */
export type InstallResult =
  | { kind: "installed"; file: string }
  | { kind: "declined"; file: string }
  | { kind: "unavailable"; message: string }
  | { kind: "failed"; message: string };

/** What installing reads and writes, for tests to stand in for. */
export interface InstallOptions {
  /** The user's home directory (default `os.homedir()`). */
  home?: string;
  /** The PATH to look for the directories in (default `process.env.PATH`). */
  pathEnv?: string;
  /** Whether one can write into a directory; the default probes by creating a file. */
  writable?(dir: string): Promise<boolean>;
  /** Whether the command is there already. */
  exists?(file: string): Promise<boolean>;
  /** Makes a candidate directory, with its parents. */
  makeDir?(dir: string): Promise<void>;
  /** Asks before replacing `file`; the default is the system alert. */
  confirm?(file: string): Promise<boolean>;
  /** Writes the script. */
  write?(file: string, text: string): Promise<void>;
}

/** Whether `dir` can be written to, by creating and removing a small file. */
async function probeWritable(dir: string): Promise<boolean> {
  const probe = path.join(dir, `.comonad-write-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  try {
    await fs.writeFile(probe, "");
    await fs.unlink(probe);
    return true;
  } catch {
    return false;
  }
}

/**
 * Writes the `comonad` command into the first writable directory on PATH,
 * asking first when a command is already there. The command is executable
 * (mode 755). The app asks the user before calling this for a directory it
 * is about to replace.
 */
export async function installCli(options: InstallOptions = {}): Promise<InstallResult> {
  const home = options.home ?? os.homedir();
  const pathEnv = options.pathEnv ?? process.env.PATH ?? "";
  const writable = options.writable ?? probeWritable;
  const exists = options.exists ?? (async (file: string) => fs.exists(file));
  const makeDir = options.makeDir ?? (async (dir: string) => {
    await fs.mkdir(dir, { recursive: true });
  });
  const confirm = options.confirm ?? (async (file: string) => {
    const { action } = await AlertDialog.show({
      title: "Replace the command-line tool?",
      description: `${file} is already there. Replace it with Comonad's?`,
      actions: [
        { id: "cancel", label: "Cancel", role: "cancel" },
        { id: "replace", label: "Replace", role: "destructive" },
      ],
    });
    return action === "replace";
  });
  const write = options.write ?? (async (file: string, text: string) => {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, text);
    // The shell script runs directly; nsh has no chmod, so the mode is set
    // by the standard tool the platform has.
    if (process.platform !== "windows") await process.run("chmod", ["755", file], { timeoutMs: 5_000 });
  });

  const directories = cliDirectories(home, pathEnv);
  if (directories.length === 0) {
    return {
      kind: "unavailable",
      message: "Add ~/.local/bin to PATH, then install the command-line tool again.",
    };
  }
  for (const dir of directories) {
    try {
      await makeDir(dir.path);
    } catch {
      continue;
    }
    if (!(await writable(dir.path))) continue;
    const file = path.join(dir.path, CLI_NAME);
    if (await exists(file)) {
      if (!(await confirm(file))) return { kind: "declined", file };
    }
    try {
      await write(file, cliScript());
      return { kind: "installed", file };
    } catch (e) {
      return { kind: "failed", message: (e as { message?: string }).message ?? String(e) };
    }
  }
  return {
    kind: "unavailable",
    message: "Neither /usr/local/bin nor ~/.local/bin is writable and on PATH.",
  };
}
