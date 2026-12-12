// Opening files and folders the system or a later launch asks for: one
// window per folder. A window already showing the folder is reused and comes
// forward; another folder opens a window of its own. The folder of a file is
// its git repository root, or its parent folder outside a repository.

import {
  type Location,
  locationsFromArgs,
  parseTarget,
  resolved,
  targetFromUrl,
} from "./location";
import { type OpenTarget, resolveTarget, type TargetOptions } from "./target";

/** A window the app has open, as opening requests see it. */
export interface OpenWindow {
  /** The folder it shows, or `null` for an empty window. */
  folder(): string | null;
  /** Opens `target` in it and brings it to the front (`target.file` is set). */
  open(target: OpenTarget): void;
  /** Brings it to the front without opening anything. */
  focus(): void;
}

/** What opening requests do to the app's windows, for tests to stand in for. */
export interface OpenHost {
  /** Launch parameters an embedding host passed (`nsh/host`); none in a normal window. */
  params?: Readonly<Record<string, unknown>>;
  /** The windows there are now, in opening order. */
  windows(): readonly OpenWindow[];
  /** Opens a window for `target`'s folder and brings it to the front. */
  create(target: OpenTarget): void;
  /** Says quietly that a path cannot be opened. */
  notice(message: string): void;
}

/** The message shown for a path that does not exist or cannot be read. */
export function missingNotice(target: string): string {
  return `Cannot open ${target}`;
}

/**
 * Opens `targets`, one window per folder: each already open folder's window
 * is reused (and brought forward), and each other folder gets a window. The
 * files of a folder share its window; the last one is the one shown.
 */
export async function openTargets(
  targets: readonly Location[],
  host: OpenHost,
  options: TargetOptions = {},
): Promise<void> {
  // New windows open once the whole request is read: the folder of the last
  // target in a batch is the one its window shows.
  const pending = new Map<string, OpenTarget>();
  for (const location of targets) {
    const target = await resolveTarget(location, options);
    if (!target) {
      host.notice(missingNotice(location.path));
      continue;
    }
    const existing = host.windows().find((w) => w.folder() === target.folder);
    if (existing) {
      existing.focus();
      if (target.file) existing.open(target);
      continue;
    }
    pending.set(target.folder, target);
  }
  for (const target of pending.values()) host.create(target);
}

/**
 * The paths the system opened the app with (`Application.on("openFiles")`):
 * files to show from their start, or folders. A file's name may hold a colon,
 * so it is never read as a line.
 */
export function openFiles(paths: readonly string[], host: OpenHost, options: TargetOptions = {}): Promise<void> {
  return openTargets(paths.map((path) => ({ path, line: 0, column: 0 })), host, options);
}

/** A later launch (`Application.on("secondInstance")`), its relative paths against its working directory. */
export function openLaunch(
  launch: { args: readonly string[]; cwd: string },
  host: OpenHost,
  options: TargetOptions = {},
): Promise<void> {
  return openTargets(locationsFromArgs(launch.args, launch.cwd), host, options);
}

/** A `comonad://open?target=...` link, its target as a command line's. */
export function openLink(url: string, host: OpenHost, options: TargetOptions = {}): Promise<void> {
  const target = targetFromUrl(url);
  if (target === null) return Promise.resolve();
  const parsed = parseTarget(target);
  if (!parsed) {
    host.notice(missingNotice(target));
    return Promise.resolve();
  }
  // A link carries an absolute path: its target is resolved against the
  // current directory only when the link did not make it absolute.
  return openTargets([resolved(parsed, "")], host, options);
}
