// The open file and how it stands with the disk. The file on disk is the
// source of truth: this module reads it and follows it as it changes, and
// writes it only when the user saves (`save`), never over a change on disk.
//
// nsh 0.9.0 has no file-watch API in TSX, so the file is polled with `stat`
// (its mtime and size) every `pollMs`, and checked again on `check()` (the
// window getting the focus).

import { batch, signal } from "nsh";
import fs from "fs/promises";
import nodePath from "path";
import { Files } from "comonad-native";
import { changedLines, type LineChange } from "../diff/diff";
import { type FileContent, readFileContent } from "./file";

/**
 * How the open file stands with the disk:
 * - `inStep`: what is shown is what is on disk;
 * - `changed`: it was just reloaded because it changed on disk (for
 *   `noticeMs`, then `inStep` again; its changed lines stay marked until
 *   the next reload);
 * - `gone`: it was deleted or renamed; the last text read stays.
 */
export type DiskState = "inStep" | "changed" | "gone";

export interface OpenFile {
  /** Its absolute path. */
  readonly path: string;
  /** How it stands with the disk (reactive). */
  state(): DiskState;
  /** What was read of it last, `null` before the first read (reactive). */
  content(): FileContent | null;
  /** Its text as read last, `null` before the first read or when it is not text (reactive). */
  text(): string | null;
  /** The lines the last reload changed, in the text as it is now; none before one (reactive). */
  changedLines(): readonly LineChange[];
  /** Checks the disk now, as a poll does. */
  check(): Promise<void>;
  /** Follows the same file now at `next`: a rename or move the app made, so its session stays. */
  relocate(next: string): void;
  /**
   * Writes `text` over the file, as the user's save of edits made to
   * `base`, the text they started from: refused when the file is gone, when
   * it changed on disk (its size or mtime) since it was read last, or when
   * what was read last is not `base` (a reload since the edits began; `null`:
   * what was read last is not text, so a file that became binary or too
   * large is written over only when the user chose to). On success,
   * `text()` is `text` and the file is in step.
   */
  save(text: string, base: string | null): Promise<SaveResult>;
  /**
   * Creates the file again with `text`, as the user's save of edits to a file
   * that is `gone`: refused (`conflict`) unless it is gone, and when another
   * program made a file at the path meanwhile, which is never written over.
   * On success, `text()` is `text` and the file is in step.
   */
  recreate(text: string): Promise<SaveResult>;
  /** The file is missing: there is none at the path (reactive). */
  missing(): boolean;
  /**
   * Creates the missing file with `text`, as the user's save of a new file:
   * refused unless the path is still missing, and when another program made
   * a file there meanwhile, which is never written over. On success,
   * `text()` is `text` and the file is in step.
   */
  create(text: string): Promise<SaveResult>;
  /** Stops following the disk. */
  close(): void;
}

/**
 * How a save went: `conflict`, the file changed on disk since it was read (or
 * is gone), or during the save, and was not written over; `message` is the
 * writer's reason, which names both paths when it kept two versions.
 */
export type SaveResult =
  | { kind: "saved" }
  | { kind: "conflict"; message?: string }
  | { kind: "error"; message: string };

/**
 * Writes `text` over the existing file at `path`, keeping its permissions
 * (`Files.save`), unless its size or mtime is no longer `expected`'s, or
 * another program changes it during the save: resolves with the size and
 * mtime of the file it wrote, or with why it did not (`conflict`).
 */
export type FileWriter = (
  path: string,
  text: string,
  expected: { size: number; mtimeMs: number },
) => Promise<{ conflict?: string | null; size: number; mtimeMs: number }>;

/**
 * Creates a file at `path` with `text`, never over one that is there (then
 * `conflict` says so): resolves with the size and mtime of the file it wrote.
 */
export type FileCreator = (
  path: string,
  text: string,
) => Promise<{ conflict?: string | null; size: number; mtimeMs: number }>;

export interface OpenFileOptions {
  /** How often the file is polled, in milliseconds. */
  pollMs?: number;
  /** How long `changed` lasts, in milliseconds. */
  noticeMs?: number;
  /** How a save writes the file (default `Files.save`: a temporary file renamed over it). */
  write?: FileWriter;
  /** How `recreate` creates the file (default `Files.create`). */
  create?: FileCreator;
  /** How the lines a reload changed are found (default `changedLines`). */
  diff?: typeof changedLines;
  /** Called after each change of what was read, or of how the file stands. */
  onDisk?: () => void;
}

/** What a `stat` of the file says, to tell a change by. */
function signature(stats: { mtimeMs: number; size: number }): string {
  return `${stats.mtimeMs}:${stats.size}`;
}

/** Whether `error` says the file is not there (deleted, renamed, or a folder in its path gone). */
function isMissing(error: unknown): boolean {
  const code = (error as { code?: string }).code;
  return code === "ENOENT" || code === "ENOTDIR";
}

function messageOf(e: unknown): string {
  const err = e as { code?: string; message?: string };
  return err.message ?? err.code ?? String(e);
}

/** Opens `path` and follows it on disk until `close()`. */
export function openFile(initial: string, options: OpenFileOptions = {}): OpenFile {
  let path = initial;
  const pollMs = options.pollMs ?? 250;
  const noticeMs = options.noticeMs ?? 3000;
  const write: FileWriter = options.write ?? ((p, t, e) => Files.save(p, t, e.size, e.mtimeMs));
  const create: FileCreator = options.create ?? ((p, t) => Files.create(p, t));
  const diff = options.diff ?? changedLines;

  const state = signal<DiskState>("inStep");
  const content = signal<FileContent | null>(null);
  const changes = signal<readonly LineChange[]>([]);

  let seen: string | null = null;
  // The file was just renamed or moved by the app: its new path has not been
  // read yet, but its text is still the text the edits began from.
  let relocated = false;
  // How often the path has changed: what a read under way learns about the
  // old path says nothing about the file.
  let moves = 0;
  let closed = false;
  let pollTimer: number | undefined;
  let noticeTimer: number | undefined;
  // The poll or save under way: one at a time.
  let running: Promise<unknown> | null = null;

  const textOf = (c: FileContent | null) => (c?.kind === "text" ? c.text : null);

  const clearNotice = () => {
    if (noticeTimer !== undefined) clearTimeout(noticeTimer);
    noticeTimer = undefined;
  };

  /** No file at `path`: gone if one was shown, else the reason it cannot be read. */
  const missing = () => {
    if (closed) return;
    const shown = content();
    if (shown === null) {
      content.set({ kind: "error", message: "ENOENT" });
      options.onDisk?.();
    } else if (shown.kind !== "error" && state() !== "gone") {
      clearNotice();
      seen = null;
      state.set("gone");
      options.onDisk?.();
    }
  };

  /** Reads the file, and shows what changed since the last read. */
  const load = async (sig: string, move: number) => {
    const next = await readFileContent(path);
    if (closed || move !== moves) return;
    const before = content();
    relocated = false;
    if (before === null || before.kind === "error") {
      // The first read, or the first since one failed: nothing to compare with.
      seen = sig;
      batch(() => {
        content.set(next);
        state.set("inStep");
      });
      options.onDisk?.();
      return;
    }
    // Gone between the stat and the read, or unreadable for now: the next poll looks again.
    if (next.kind === "error") return;
    const wasGone = state() === "gone";
    seen = sig;
    const oldText = textOf(before);
    const newText = textOf(next);
    if (oldText !== null && oldText === newText) {
      // Same text (touched, or back as it was): in step, nothing changed to mark.
      clearNotice();
      batch(() => {
        changes.set([]);
        state.set("inStep");
      });
      options.onDisk?.();
      return;
    }
    if (before.kind === "image" && next.kind === "image") {
      // A replaced image, even one of the same size: its URL changes with its mtime.
      clearNotice();
      batch(() => {
        content.set(next);
        changes.set([]);
        state.set("changed");
      });
      options.onDisk?.();
      noticeTimer = setTimeout(() => {
        noticeTimer = undefined;
        if (!closed && state() === "changed") state.set("inStep");
      }, noticeMs);
      return;
    }
    if (before.kind !== "text" && before.kind === next.kind && newText === null) {
      // Still not text: nothing to show differently.
      if (wasGone) {
        state.set("inStep");
        options.onDisk?.();
      }
      return;
    }
    clearNotice();
    const changed = oldText !== null && newText !== null ? await diff(oldText, newText) : [];
    if (closed || move !== moves) return;
    batch(() => {
      content.set(next);
      changes.set(changed);
      state.set("changed");
    });
    options.onDisk?.();
    noticeTimer = setTimeout(() => {
      noticeTimer = undefined;
      if (!closed && state() === "changed") state.set("inStep");
    }, noticeMs);
  };

  const poll = async () => {
    let sig: string;
    const move = moves;
    try {
      const stats = await fs.stat(path);
      if (move !== moves) return;
      if (stats.isDirectory()) {
        missing();
        return;
      }
      sig = signature(stats);
    } catch (e) {
      // Any other failure (a permission, a busy disk) is left to the next poll.
      if (move === moves && isMissing(e)) missing();
      return;
    }
    if (closed || sig === seen) return;
    await load(sig, move);
  };

  /** One poll at a time: a check while one runs waits for it; a check while a save runs, for the save. */
  let polling: Promise<void> | null = null;
  const check = (): Promise<void> => {
    if (closed) return Promise.resolve();
    if (!polling) {
      polling = exclusive(poll)
        .catch((e) => console.warn("openFile", path, e))
        .finally(() => (polling = null));
    }
    return polling;
  };

  /** Runs `task` once the poll or save under way is done, alone. */
  const exclusive = <T>(task: () => Promise<T>): Promise<T> => {
    const before = running ?? Promise.resolve();
    const next = before.catch(() => {}).then(task);
    const mine = next.finally(() => {
      if (running === mine) running = null;
    });
    running = mine;
    return next;
  };

  const save = (text: string, base: string | null): Promise<SaveResult> =>
    exclusive(async (): Promise<SaveResult> => {
      const shown = content();
      if (closed || shown === null || shown.kind === "error") {
        return { kind: "error", message: "The file is not open." };
      }
      // Changed on disk since the edits began, or since it was read (or gone): not written over.
      if (textOf(shown) !== base || state() === "gone") return { kind: "conflict" };
      const bom = shown.kind === "text" && shown.bom === true;
      let stats: { size: number; mtimeMs: number };
      try {
        if (relocated) {
          // A move just made: the destination must still hold the text the
          // edits began from, or another program changed it before the next
          // poll. The read's own size and mtime are what the writer checks,
          // so a change during the read is a conflict rather than overwritten.
          const moved = await readFileContent(path);
          if (moved.kind !== "text" || moved.text !== base) return { kind: "conflict" };
          stats = { size: moved.size ?? 0, mtimeMs: moved.mtimeMs ?? 0 };
          if (stats.size === 0 && stats.mtimeMs === 0) return { kind: "conflict" };
          seen = signature(stats);
          relocated = false;
        } else {
          stats = await fs.stat(path);
          if (seen === null || signature(stats) !== seen) return { kind: "conflict" };
        }
      } catch (e) {
        if (isMissing(e)) return { kind: "conflict" };
        return { kind: "error", message: messageOf(e) };
      }
      // The writer checks the size and mtime again right before it replaces the file.
      let written: { size: number; mtimeMs: number };
      try {
        const expected = { size: stats.size, mtimeMs: stats.mtimeMs };
        const result = await write(path, bom ? "\uFEFF" + text : text, expected);
        if (result.conflict) return { kind: "conflict", message: result.conflict };
        written = result;
      } catch (e) {
        if (isMissing(e)) return { kind: "conflict" };
        return { kind: "error", message: messageOf(e) };
      }
      relocated = false;
      return saved(text, bom, written);
    });

  /** After a write of `text` that made a file of size and mtime `written`: in step with it. */
  const saved = async (text: string, bom: boolean, written: { size: number; mtimeMs: number }): Promise<SaveResult> => {
    // The file as saved is what was read last, so the polls do not take the
    // save for a change; but only while the path still holds that file: one
    // another program put there since is reloaded by the next poll.
    try {
      const now = await fs.stat(path);
      const same = now.size === written.size && Math.abs(now.mtimeMs - written.mtimeMs) < 1;
      seen = same ? signature(now) : `saved:${signature(written)}`;
    } catch {
      seen = null;
    }
    if (closed) return { kind: "saved" };
    clearNotice();
    batch(() => {
      content.set(bom ? { kind: "text", text, bom: true } : { kind: "text", text });
      changes.set([]);
      state.set("inStep");
    });
    options.onDisk?.();
    return { kind: "saved" };
  };

  const recreate = (text: string): Promise<SaveResult> =>
    exclusive(async (): Promise<SaveResult> => {
      const shown = content();
      if (closed || shown?.kind !== "text") return { kind: "error", message: "The file is not open as text." };
      if (state() !== "gone") return { kind: "conflict" };
      let result: Awaited<ReturnType<FileCreator>>;
      try {
        result = await create(path, shown.bom ? "\uFEFF" + text : text);
      } catch (e) {
        return { kind: "error", message: messageOf(e) };
      }
      if (result.conflict) return { kind: "conflict", message: result.conflict };
      return saved(text, shown.bom === true, result);
    });

  /** The path has no file: the first read, or a poll after one, found none. */
  const isMissingFile = (): boolean => {
    const shown = content();
    return shown?.kind === "error" && shown.message === "ENOENT";
  };

  const createMissing = (text: string): Promise<SaveResult> =>
    exclusive(async (): Promise<SaveResult> => {
      if (closed || !isMissingFile()) return { kind: "error", message: "The file is not missing." };
      let result: Awaited<ReturnType<FileCreator>>;
      try {
        await fs.mkdir(nodePath.dirname(path), { recursive: true });
        result = await create(path, text);
      } catch (e) {
        return { kind: "error", message: messageOf(e) };
      }
      if (result.conflict) return { kind: "conflict", message: result.conflict };
      return saved(text, false, result);
    });

  const loop = async () => {
    await check();
    if (!closed) pollTimer = setTimeout(loop, pollMs);
  };
  void loop();

  const relocate = (next: string) => {
    if (next === path) return;
    path = next;
    moves++;
    // The next poll reads the file at its new path, even when its size and
    // mtime are the same as the old one's.
    seen = null;
    relocated = true;
    // A poll of the old path marked it gone just before the move: the session
    // follows the file, with its edits unsaved rather than in conflict.
    if (state() === "gone") state.set("inStep");
    options.onDisk?.();
  };

  return {
    get path() {
      return path;
    },
    state: () => state(),
    content: () => content(),
    text: () => textOf(content()),
    changedLines: () => changes(),
    check,
    relocate,
    save,
    recreate,
    missing: isMissingFile,
    create: createMissing,
    close: () => {
      closed = true;
      if (pollTimer !== undefined) clearTimeout(pollTimer);
      clearNotice();
    },
  };
}
