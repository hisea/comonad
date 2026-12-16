// Recent files and the back/forward history of one open folder, remembered
// across launches outside the working tree. The lists hold absolute paths in
// memory and relative ones ("/" separators) on disk; only files that still
// exist are remembered.

import { signal } from "nsh";
import fs from "fs/promises";
import path from "path";
import { absoluteIn, relativeTo } from "../annotations/paths";
import { remapPath } from "../files/operations";
import { storeFileName } from "../annotations/store";

/** A place in the folder: a file and the line (from 0) in view. */
export interface Location {
  file: string;
  line: number;
}

/** How many recent files a folder keeps. */
export const RECENT_LIMIT = 20;
/** How many locations the history keeps. */
export const HISTORY_LIMIT = 100;
/** A move of at least this many lines inside a file is a jump worth remembering. */
export const JUMP_LINES = 20;

/** `recent` with `file` first, without a second copy of it. */
export function touchRecent(recent: readonly string[], file: string, limit: number = RECENT_LIMIT): string[] {
  return [file, ...recent.filter((f) => f !== file)].slice(0, limit);
}

/**
 * `history` with its current location `index`, after going to `location`:
 * what was ahead is dropped. Going to the place already current changes
 * nothing; a new place is added after it.
 */
export function pushLocation(
  history: readonly Location[],
  index: number,
  location: Location,
  limit: number = HISTORY_LIMIT,
): { history: Location[]; index: number } {
  const current = history[index];
  if (current && current.file === location.file && current.line === location.line) return { history: [...history], index };
  const next = history.slice(0, Math.max(0, index + 1));
  next.push(location);
  if (next.length > limit) next.splice(0, next.length - limit);
  return { history: next, index: next.length - 1 };
}

/** `history` with the current location's line changed (the same file), or `history` as it is. */
export function setLocationLine(
  history: readonly Location[],
  index: number,
  file: string,
  line: number,
): Location[] {
  const current = history[index];
  if (!current || current.file !== file || current.line === line) return [...history];
  const next = [...history];
  next[index] = { file, line };
  return next;
}

/**
 * `history` after the view in `file` scrolled to `line`: a scroll of more
 * than `JUMP_LINES` from the current location is remembered as a jump, a
 * shorter one only moves the current location's line.
 */
export function scrolled(
  history: readonly Location[],
  index: number,
  file: string,
  line: number,
  jump: number = JUMP_LINES,
): { history: Location[]; index: number } {
  const current = history[index];
  if (!current || current.file !== file) return { history: [...history], index };
  if (Math.abs(current.line - line) >= jump && line !== current.line) return pushLocation(history, index, { file, line });
  return { history: setLocationLine(history, index, file, line), index };
}

/** The location `delta` steps from `index` in `history`, or `null` at an end. */
export function stepHistory(
  history: readonly Location[],
  index: number,
  delta: 1 | -1,
): { location: Location; index: number } | null {
  const next = index + delta;
  if (next < 0 || next >= history.length) return null;
  return { location: history[next], index: next };
}

interface StoredNavigation {
  version: 1;
  folder: string;
  recent: string[];
  history: Location[];
  index: number;
  /** When each recent file was last opened, in milliseconds since 1970. */
  opened?: Record<string, number>;
}

/** The file in `dir` that holds the recent files and history of `folder`; null without a store directory. */
function fileName(dir: string | null, folder: string): string | null {
  return dir === null ? null : path.join(dir, `nav-${storeFileName(folder)}`);
}

function isLocation(v: unknown): v is Location {
  if (typeof v !== "object" || v === null) return false;
  const l = v as { file?: unknown; line?: unknown };
  return typeof l.file === "string" && Number.isInteger(l.line) && (l.line as number) >= 0;
}

/** A stored path that stays inside the folder, with "/" separators; null for anything else. */
function inside(relative: string): string | null {
  if (!relative || relative.startsWith("/") || relative.includes("\\")) return null;
  if (relative.split("/").some((part) => part === "" || part === "." || part === "..")) return null;
  return relative;
}

async function exists(file: string): Promise<boolean> {
  try {
    return (await fs.stat(file)).isFile();
  } catch {
    return false;
  }
}

/** What a folder's store holds. */
type Stored = Omit<StoredNavigation, "version" | "folder">;

/** The stored open times that are numbers. */
function readTimes(value: unknown): Record<string, number> {
  if (typeof value !== "object" || value === null) return {};
  return Object.fromEntries(Object.entries(value).filter((e): e is [string, number] => Number.isFinite(e[1])));
}

/** Reads what is stored for `folder` in `dir`; nothing when there is no file or it is not readable as one. */
async function readStored(dir: string | null, folder: string): Promise<Stored> {
  const file = fileName(dir, folder);
  if (!file) return { recent: [], history: [], index: 0 };
  let raw: string;
  try {
    raw = await fs.readFile(file, "utf8");
  } catch {
    return { recent: [], history: [], index: 0 };
  }
  try {
    const data = JSON.parse(raw) as Partial<StoredNavigation>;
    if (data.version !== 1 || data.folder !== folder) return { recent: [], history: [], index: 0 };
    const recent = Array.isArray(data.recent)
      ? data.recent.filter((r): r is string => typeof r === "string" && inside(r) !== null)
      : [];
    const history = Array.isArray(data.history) ? data.history.filter(isLocation) : [];
    const index = Number.isInteger(data.index) ? (data.index as number) : history.length - 1;
    return { recent, history, index, opened: readTimes(data.opened) };
  } catch {
    return { recent: [], history: [], index: 0 };
  }
}

/** A folder's recent files and history, as the UI follows them. */
export class FolderMemory {
  readonly root: string;
  private readonly dir: string | null;
  private readonly recentList = signal<readonly string[]>([]);
  private readonly historyList = signal<readonly Location[]>([]);
  private readonly historyIndex = signal(0);
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  private disposed = false;
  /** When each file was last opened, by absolute path. */
  private readonly times = new Map<string, number>();

  constructor(root: string, dir: string | null, stored: Stored) {
    this.root = root;
    this.dir = dir;
    this.recentList.set(stored.recent.map((r) => absoluteIn(root, r)));
    this.historyList.set(stored.history.map((h) => ({ file: absoluteIn(root, h.file), line: h.line })));
    this.historyIndex.set(Math.max(0, Math.min(stored.index, Math.max(0, stored.history.length - 1))));
    this.takeTimes(stored);
  }

  private takeTimes(stored: Stored): void {
    for (const [file, at] of Object.entries(stored.opened ?? {})) this.times.set(absoluteIn(this.root, file), at);
  }

  /** When `file` was last opened, if that is known. */
  openedAt(file: string): number | undefined {
    return this.times.get(file);
  }

  /** The folder's recent files, most recent first (reactive). */
  recent(): readonly string[] {
    return this.recentList();
  }

  /** The locations gone through, oldest first (reactive). */
  history(): readonly Location[] {
    return this.historyList();
  }

  /** Which location of the history is current (reactive). */
  index(): number {
    return this.historyIndex();
  }

  /** Whether there is a location to go back to, or forward to (reactive). */
  canBack(): boolean {
    return this.historyIndex() > 0;
  }

  canForward(): boolean {
    return this.historyIndex() < this.historyList().length - 1;
  }

  /** `file` was opened at `line`: it comes first among the recent files, and the location is added to the history. */
  visit(file: string, line: number): void {
    if (relativeTo(this.root, file) === null) return;
    const place = { file, line: Math.max(0, line) };
    this.times.set(file, Date.now());
    this.recentList.set(touchRecent(this.recentList(), file));
    const pushed = pushLocation(this.historyList(), this.historyIndex(), place);
    this.historyList.set(pushed.history);
    this.historyIndex.set(pushed.index);
    this.save();
  }

  /** `file` was opened (by going back or forward): first among the recent files, the history as it is. */
  touch(file: string): void {
    if (relativeTo(this.root, file) === null) return;
    this.times.set(file, Date.now());
    this.recentList.set(touchRecent(this.recentList(), file));
    this.save();
  }

  /** The current history location, when it is `file`, moves to `line` (a link's heading) without a new step. */
  moveCurrent(file: string, line: number): void {
    const current = this.historyList()[this.historyIndex()];
    if (!current || current.file !== file || current.line === line) return;
    this.historyList.set(setLocationLine(this.historyList(), this.historyIndex(), file, Math.max(0, line)));
    this.save();
  }

  /** Follows a renamed or moved file or folder, in the recent files and the history. */
  relocate(from: string, to: string): void {
    let changed = false;
    const recent = this.recentList().map((file) => {
      const next = remapPath(file, from, to);
      if (next !== file) {
        changed = true;
        const at = this.times.get(file);
        if (at !== undefined) this.times.set(next, at);
      }
      return next;
    });
    const history = this.historyList().map((place) => {
      const next = remapPath(place.file, from, to);
      if (next !== place.file) changed = true;
      return next === place.file ? place : { file: next, line: place.line };
    });
    if (!changed) return;
    this.recentList.set(recent);
    this.historyList.set(history);
    this.save();
  }

  /** The view in `file` scrolled to `line`: a jump goes into the history, a short move updates its line. */
  scroll(file: string, line: number): void {
    const moved = scrolled(this.historyList(), this.historyIndex(), file, Math.max(0, line));
    const same =
      moved.index === this.historyIndex() &&
      moved.history.length === this.historyList().length &&
      moved.history.every((h, i) => h.file === this.historyList()[i].file && h.line === this.historyList()[i].line);
    if (same) return;
    this.historyList.set(moved.history);
    this.historyIndex.set(moved.index);
    this.save(false);
  }

  /** Goes `delta` steps through the history; null at an end. */
  step(delta: 1 | -1): Location | null {
    const moved = stepHistory(this.historyList(), this.historyIndex(), delta);
    if (!moved) return null;
    this.historyIndex.set(moved.index);
    this.save();
    return moved.location;
  }

  /** Whether the store's lists were taken in (a later `restore` does nothing). */
  restored = false;
  /** A save asked for before the store was in: it runs once it is. */
  private saveWanted = false;

  /**
   * Takes in what the store holds, read after the memory was made: only when
   * nothing was visited since, so a file opened meanwhile is not pushed out.
   * A view that went away meanwhile had asked for a save; it runs now, with
   * what the store holds in it, rather than before this read and over it.
   */
  restore(stored: Stored): void {
    if (this.disposed || this.restored) return;
    this.restored = true;
    if (this.historyList().length === 0 && this.recentList().length === 0) {
      this.recentList.set(stored.recent.map((r) => absoluteIn(this.root, r)));
      this.historyList.set(stored.history.map((h) => ({ file: absoluteIn(this.root, h.file), line: h.line })));
      this.historyIndex.set(Math.max(0, Math.min(stored.index, Math.max(0, stored.history.length - 1))));
      this.takeTimes(stored);
    }
    if (this.saveWanted) {
      this.saveWanted = false;
      this.save();
    }
  }

  /** Writes the lists to the store now (and after a moment, for scrolls). */
  save(soon = true): void {
    if (this.dir === null || this.disposed) return;
    if (!this.restored) {
      // The store's lists are still on their way in. Writing now would put the
      // memory's empty lists over them; `restore` saves what it brought.
      this.saveWanted = true;
      return;
    }
    if (soon) {
      clearTimeout(this.saveTimer);
      this.saveTimer = undefined;
      this.write();
      return;
    }
    if (this.saveTimer !== undefined) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = undefined;
      this.write();
    }, 250);
  }

  /**
   * Queues a write after the ones before it. Each write takes the lists when
   * it runs, so a slow earlier write can never put an older snapshot back
   * over a newer one.
   */
  private write(): void {
    if (!this.restored) {
      this.saveWanted = true;
      return;
    }
    const file = fileName(this.dir, this.root);
    if (!file) return;
    const before = writeQueues.get(file) ?? Promise.resolve();
    const task = before.then(async () => {
      const relative = (f: string) => relativeTo(this.root, f);
      const recent = this.recentList().map(relative).filter((r): r is string => r !== null);
      const history = this.historyList()
        .map((h) => ({ file: relative(h.file), line: h.line }))
        .filter((h): h is Location => h.file !== null);
      // A location that could not be made relative would move the indexes: none can, the lists only take files in the folder.
      const data: StoredNavigation = {
        version: 1,
        folder: this.root,
        recent,
        history,
        index: Math.max(0, Math.min(this.historyIndex(), history.length - 1)),
        opened: Object.fromEntries(
          this.recentList().flatMap((file): [string, number][] => {
            const at = this.times.get(file);
            const name = relative(file);
            return at === undefined || name === null ? [] : [[name, at]];
          }),
        ),
      };
      try {
        await fs.mkdir(this.dir!, { recursive: true });
        const temporary = `${file}.${crypto.randomUUID()}.tmp`;
        await fs.writeFile(temporary, JSON.stringify(data, null, 2) + "\n");
        await fs.rename(temporary, file);
      } catch (e) {
        console.warn("navigation", e);
      }
    });
    writeQueues.set(file, task);
    void task.finally(() => {
      if (writeQueues.get(file) === task) writeQueues.delete(file);
    });
  }

  /** Stops saving; what changed is written first. */
  dispose(): void {
    if (this.disposed) return;
    clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    this.write();
    this.disposed = true;
    if (folderNavigation(this.root) === this) prepared.delete(this.root);
  }
}

const prepared = new Map<string, FolderMemory>();
/** How many folders keep their recent files and history in memory between visits. */
export const PREPARED_FOLDERS = 12;
// One writer at a time per stored file, across the memories of folders.
const writeQueues = new Map<string, Promise<void>>();

/** Resolves once every write of recent files and history queued so far is done. */
export async function navigationSaved(): Promise<void> {
  await Promise.all(writeQueues.values());
}

/** Removes stored recent files and history entries whose files are gone, keeping order. */
async function prune(root: string, stored: Awaited<ReturnType<typeof readStored>>) {
  const recent: string[] = [];
  for (const file of stored.recent) {
    if (await exists(absoluteIn(root, file))) recent.push(file);
  }
  const history: Location[] = [];
  for (const place of stored.history) {
    if (await exists(absoluteIn(root, place.file))) history.push(place);
  }
  return { recent, history, index: Math.max(0, Math.min(stored.index, history.length - 1)), opened: stored.opened };
}

/** Reads a folder's recent files and history from the store, keeping only the files that still exist. */
export async function prepareFolderNavigation(root: string, dir: string | null): Promise<FolderMemory> {
  const stored = await prune(root, await readStored(dir, root));
  const before = prepared.get(root);
  before?.dispose();
  const memory = new FolderMemory(root, dir, stored);
  memory.restored = true;
  prepared.set(root, memory);
  keepWithinLimit();
  return memory;
}

/** The prepared recent files and history of `root`, if any. */
export function folderNavigation(root: string): FolderMemory | null {
  return prepared.get(root) ?? null;
}

/**
 * The recent files and history of `root`, at once: a folder shown before
 * keeps them in memory, and a folder shown the first time starts with none
 * while the store is read in the background, so a folder switch never waits
 * for the disk. It becomes the most recent one remembered.
 */
export function navigationFor(root: string, dir: string | null): FolderMemory {
  const known = prepared.get(root);
  if (known) {
    prepared.delete(root);
    prepared.set(root, known);
    return known;
  }
  const memory = new FolderMemory(root, dir, { recent: [], history: [], index: 0 });
  prepared.set(root, memory);
  keepWithinLimit();
  void readStored(dir, root)
    .then((stored) => prune(root, stored))
    .then((stored) => memory.restore(stored))
    .catch((e) => {
      // The store could not be read; the lists start empty and can still be
      // written, so a later save is not held back for ever.
      console.warn("recent files", e);
      memory.restore({ recent: [], history: [], index: 0 });
    });
  return memory;
}

/** Leaves at most `PREPARED_FOLDERS` folders remembered, the oldest forgotten. */
function keepWithinLimit(): void {
  while (prepared.size > PREPARED_FOLDERS) {
    const oldest = prepared.keys().next().value;
    if (oldest === undefined) break;
    prepared.get(oldest)?.dispose();
  }
}
