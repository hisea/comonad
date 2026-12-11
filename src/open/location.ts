// What the system and the command line ask Comonad to open: a path, and for
// a file a line and column. A request is untrusted input (anyone can make a
// link or start the app with arguments), so parsing is strict and the path is
// checked when it is opened, never here.

import path from "path";

/** A path named to open, with a line and column from 0 (they are 1-based on input). */
export interface Location {
  /** Absolute when resolved against a working directory; otherwise as given. */
  path: string;
  /** The line to show, from 0. */
  line: number;
  /** The column on that line, from 0. */
  column: number;
  /** A line or column was named, even the first one: show the source at it. */
  explicit?: true;
}

/**
 * The path with the line and column a command line or a link names:
 * `path`, `path:line` or `path:line:column`, the numbers 1-based. A path
 * whose own name ends in `:<digits>` (unlikely, and never a file a terminal
 * link would make) is read as a line; a drive letter's colon is kept. `null`
 * for an empty target or numbers that do not parse.
 */
export function parseTarget(target: string): Location | null {
  if (target === "") return null;
  const trailing = /^(.*?):(\d+)(?::(\d+))?$/.exec(target);
  const location = trailing
    ? {
        path: trailing[1],
        line: Number(trailing[2]),
        column: trailing[3] === undefined ? 1 : Number(trailing[3]),
      }
    : { path: target, line: 1, column: 1 };
  // `:12` with nothing before it names no path; a drive letter alone is no
  // file the app can open either.
  if (location.path === "" || location.path === "." || location.path === "..") return null;
  if (!Number.isSafeInteger(location.line) || !Number.isSafeInteger(location.column)) return null;
  return {
    path: location.path,
    line: Math.max(0, location.line - 1),
    column: Math.max(0, location.column - 1),
    ...(trailing ? { explicit: true as const } : {}),
  };
}

/** `location` with its path made absolute against `cwd` (which may be empty). */
export function resolved(location: Location, cwd: string): Location {
  const base = cwd === "" ? undefined : cwd;
  return { ...location, path: path.resolve(base ?? ".", location.path) };
}

/**
 * The target of a `comonad://open?target=...` link, decoded; `null` for a
 * link of another shape or one whose encoding is broken. The link is opened
 * by the installed `comonad` command and by `open` on macOS; a terminal only
 * starts the app with arguments, which is the `secondInstance` way in.
 */
export function targetFromUrl(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "comonad:" || parsed.host !== "open") return null;
  const target = parsed.searchParams.get("target");
  return target === null || target === "" ? null : target;
}

/**
 * The flags the development host starts the app with and the value each
 * takes: their values are not paths. Other flags (`--verbose`) take none, so
 * a path after one is still a path.
 */
const FLAGS_WITH_VALUES = new Set([
  "--dev-server",
  "--name",
  "--app-id",
  "-ApplePersistenceIgnoreState",
]);

/**
 * The paths among `args`, the app's later launch's arguments after the
 * program: flags are left out, and so is the value after a flag that takes
 * one (the development host starts the app with `--name Comonad`). Relative
 * paths stay as they are; `resolved` makes them absolute against the
 * launch's directory.
 */
export function targetsFromArgs(args: readonly string[]): string[] {
  const targets: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--") continue;
    if (arg.startsWith("-")) {
      if (!arg.includes("=") && FLAGS_WITH_VALUES.has(arg)) i++;
      continue;
    }
    targets.push(arg);
  }
  return targets;
}

/** The `Location`s a later launch names, made absolute against its `cwd`; malformed targets are left out. */
export function locationsFromArgs(args: readonly string[], cwd: string): Location[] {
  const list: Location[] = [];
  for (const target of targetsFromArgs(args)) {
    const parsed = parseTarget(target);
    if (parsed) list.push(resolved(parsed, cwd));
  }
  return list;
}
