// The open file and how it stands with the disk. The file on disk is the
// source of truth: this module only reads it, and follows it as it changes.
//
// nsh 0.9.0 has no file-watch API in TSX, so the file is polled with `stat`
// (its mtime and size) every `pollMs`, and checked again on `check()` (the
// window getting the focus).

import { batch, signal } from "nsh";
import fs from "fs/promises";
import { changedLines, type LineChange } from "./diff";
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
  /** Stops following the disk. */
  close(): void;
}

export interface OpenFileOptions {
  /** How often the file is polled, in milliseconds. */
  pollMs?: number;
  /** How long `changed` lasts, in milliseconds. */
  noticeMs?: number;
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

/** Opens `path` and follows it on disk until `close()`. */
export function openFile(path: string, options: OpenFileOptions = {}): OpenFile {
  const pollMs = options.pollMs ?? 250;
  const noticeMs = options.noticeMs ?? 3000;

  const state = signal<DiskState>("inStep");
  const content = signal<FileContent | null>(null);
  const changes = signal<readonly LineChange[]>([]);

  let seen: string | null = null;
  let closed = false;
  let pollTimer: number | undefined;
  let noticeTimer: number | undefined;
  let running: Promise<void> | null = null;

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
    } else if (shown.kind !== "error" && state() !== "gone") {
      clearNotice();
      seen = null;
      state.set("gone");
    }
  };

  /** Reads the file, and shows what changed since the last read. */
  const load = async (sig: string) => {
    const next = await readFileContent(path);
    if (closed) return;
    const before = content();
    if (before === null || before.kind === "error") {
      // The first read, or the first since one failed: nothing to compare with.
      seen = sig;
      batch(() => {
        content.set(next);
        state.set("inStep");
      });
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
      return;
    }
    if (before.kind !== "text" && before.kind === next.kind && newText === null) {
      // Still not text: nothing to show differently.
      if (wasGone) state.set("inStep");
      return;
    }
    clearNotice();
    batch(() => {
      content.set(next);
      changes.set(oldText !== null && newText !== null ? changedLines(oldText, newText) : []);
      state.set("changed");
    });
    noticeTimer = setTimeout(() => {
      noticeTimer = undefined;
      if (!closed && state() === "changed") state.set("inStep");
    }, noticeMs);
  };

  const poll = async () => {
    let sig: string;
    try {
      const stats = await fs.stat(path);
      if (stats.isDirectory()) {
        missing();
        return;
      }
      sig = signature(stats);
    } catch (e) {
      // Any other failure (a permission, a busy disk) is left to the next poll.
      if (isMissing(e)) missing();
      return;
    }
    if (closed || sig === seen) return;
    await load(sig);
  };

  /** One poll at a time: a check while one runs waits for it. */
  const check = (): Promise<void> => {
    if (closed) return Promise.resolve();
    if (!running) {
      running = poll()
        .catch((e) => console.warn("openFile", path, e))
        .finally(() => (running = null));
    }
    return running;
  };

  const loop = async () => {
    await check();
    if (!closed) pollTimer = setTimeout(loop, pollMs);
  };
  void loop();

  return {
    path,
    state: () => state(),
    content: () => content(),
    text: () => textOf(content()),
    changedLines: () => changes(),
    check,
    close: () => {
      closed = true;
      if (pollTimer !== undefined) clearTimeout(pollTimer);
      clearNotice();
    },
  };
}
