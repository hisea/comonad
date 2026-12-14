// The `comonad` command and its short alias `como`: a small shell script that
// hands a path (and a line and column) to the running app through its
// `comonad://` link, or starts it. The palette command "Install command-line
// tool" writes it under both names into the first of `/usr/local/bin` and
// `~/.local/bin` that is writable and on PATH, asking before it replaces a
// `comonad`, or a `como` that is not ours.

import fs from "fs/promises";
import os from "os";
import path from "path";
import process from "process";
import { AlertDialog } from "nsh/base";

/** The command's name. */
export const CLI_NAME = "comonad";

/** Its short alias: a second copy of the same script. */
export const CLI_ALIAS = "como";

/** The line of the script that says Comonad wrote it. */
const CLI_MARKER = `# Installed by Comonad's "Install command-line tool" command.`;

/**
 * The script the command is. macOS and Linux have a way to open a link;
 * Windows uses the app's declared file types for files and a shortcut for
 * line numbers, so the shell script is not installed there.
 */
export function cliScript(): string {
  return `#!/bin/sh
# comonad: open a file (with a line and column) or a folder in Comonad.
${CLI_MARKER}
set -eu

# Messages name the command as it was run: comonad or como.
name=\${0##*/}

case "\${1:-}" in
  -h|--help)
    echo "Usage: $name <path>[:line[:column]]"
    exit 0
    ;;
esac

if [ "$#" -eq 0 ]; then
  case "$(uname -s)" in
    Darwin) exec open -a Comonad ;;
    *) echo "$name: give a path to open" >&2; exit 2 ;;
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
  *) echo "$name: no link launcher on this system" >&2; exit 1 ;;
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

/** How installing `como` went; "skipped" is a `como` the user kept. */
export type AliasResult =
  | { kind: "installed" }
  | { kind: "skipped" }
  | { kind: "failed"; message: string };

/** How installing went. */
export type InstallResult =
  /** `comonad` is at `file`; `alias` says what became of `como` beside it. */
  | { kind: "installed"; file: string; alias: AliasResult }
  | { kind: "declined"; file: string }
  | { kind: "unavailable"; message: string }
  | { kind: "failed"; message: string };

/** What the app says when installing is done. */
export function installMessage(result: InstallResult): string {
  if (result.kind === "declined") return "Command-line tools comonad and como not changed.";
  if (result.kind !== "installed") return result.message;
  const dir = path.dirname(result.file);
  switch (result.alias.kind) {
    case "installed":
      return `Installed comonad and como in ${dir}`;
    case "skipped":
      return `Installed comonad in ${dir}; skipped como.`;
    case "failed":
      return `Installed comonad in ${dir}; could not install como: ${result.alias.message}`;
  }
}

/** The file operations behind the default `exists` and `write`. */
export interface CliFiles {
  /** Rejects with `ENOENT` when there is no entry; does not follow a symlink. */
  lstat(file: string): Promise<unknown>;
  /** Removes the entry itself, not what a symlink points at. */
  unlink(file: string): Promise<void>;
  writeFile(file: string, text: string): Promise<void>;
  /** Makes the script executable. */
  chmod(file: string): Promise<void>;
}

const CLI_FILES: CliFiles = {
  lstat: (file) => fs.lstat(file),
  unlink: (file) => fs.unlink(file),
  writeFile: (file, text) => fs.writeFile(file, text),
  // nsh has no chmod, so the mode is set by the standard tool the platform has.
  chmod: async (file) => {
    if (process.platform !== "windows") await process.run("chmod", ["755", file], { timeoutMs: 5_000 });
  },
};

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
  /** Reads a command that is there already. */
  read?(file: string): Promise<string>;
  /** Asks before replacing `file`; the default is the system alert. */
  confirm?(file: string): Promise<boolean>;
  /** Writes the script. */
  write?(file: string, text: string): Promise<void>;
  /** Stands in for single file operations; the rest stay the real ones. */
  files?: Partial<CliFiles>;
}

/** What went wrong, in words. */
function errorText(e: unknown): string {
  return (e as { message?: string }).message ?? String(e);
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
 * Writes the `comonad` command and its alias `como` into the first writable
 * directory on PATH. It asks first when a `comonad` is there, or a `como` that
 * Comonad did not write; keeping that `como` still installs `comonad`. The
 * commands are executable (mode 755).
 */
export async function installCli(options: InstallOptions = {}): Promise<InstallResult> {
  const home = options.home ?? os.homedir();
  const pathEnv = options.pathEnv ?? process.env.PATH ?? "";
  const writable = options.writable ?? probeWritable;
  const files = { ...CLI_FILES, ...options.files };
  // lstat, so that a symlink whose target is missing counts as being there. An
  // entry that cannot be looked at counts too: only a missing one is free.
  const exists = options.exists ?? (async (file: string) => {
    try {
      await files.lstat(file);
      return true;
    } catch (e) {
      return (e as { code?: string }).code !== "ENOENT";
    }
  });
  const makeDir = options.makeDir ?? (async (dir: string) => {
    await fs.mkdir(dir, { recursive: true });
  });
  const read = options.read ?? (async (file: string) => fs.readFile(file, "utf8"));
  const confirm = options.confirm ?? (async (file: string) => {
    const { action } = await AlertDialog.show({
      title: "Replace the command-line tool?",
      description: path.basename(file) === CLI_ALIAS
        ? `${file} is already there and is not Comonad's. Replace it? comonad is installed either way.`
        : `${file} is already there. Replace it with Comonad's, and install comonad and como?`,
      actions: [
        { id: "cancel", label: "Cancel", role: "cancel" },
        { id: "replace", label: "Replace", role: "destructive" },
      ],
    });
    return action === "replace";
  });
  const write = options.write ?? (async (file: string, text: string) => {
    await fs.mkdir(path.dirname(file), { recursive: true });
    // Writing through a symlink would overwrite what it points at, so the
    // entry is removed first. There may be none; any other failure stops here.
    await files.unlink(file).catch((e: { code?: string }) => {
      if (e.code !== "ENOENT") throw e;
    });
    await files.writeFile(file, text);
    // The shell script runs directly.
    await files.chmod(file);
  });

  /** Whether `file` is a command an earlier install wrote. */
  const isOurs = async (file: string) => {
    try {
      return (await read(file)).split("\n").includes(CLI_MARKER);
    } catch {
      return false;
    }
  };
  const installAlias = async (file: string): Promise<AliasResult> => {
    try {
      if ((await exists(file)) && !(await isOurs(file)) && !(await confirm(file))) return { kind: "skipped" };
      await write(file, cliScript());
      return { kind: "installed" };
    } catch (e) {
      return { kind: "failed", message: errorText(e) };
    }
  };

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
    } catch (e) {
      return { kind: "failed", message: errorText(e) };
    }
    return { kind: "installed", file, alias: await installAlias(path.join(dir.path, CLI_ALIAS)) };
  }
  return {
    kind: "unavailable",
    message: "Neither /usr/local/bin nor ~/.local/bin is writable and on PATH.",
  };
}
