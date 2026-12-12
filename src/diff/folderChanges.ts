// The open folder's changes, kept in step with the disk: git is asked again
// about once a second, never while it is still answering, and never more
// often than once a second, so a large repository is not kept busy.

import { cleanup, signal } from "nsh";
import { type Base, type ChangesCache, type ChangesResult, HEAD_BASE, readChanges, sameBase } from "./changes";
import type { Git } from "./git";

/** The shortest time between the starts of two reads, in milliseconds. */
export const MIN_INTERVAL_MS = 1000;

export interface FolderChanges {
  /** The base the changes are measured against (reactive). */
  base(): Base;
  /** Switches the base; the list follows at the next read, at most a second later. */
  setBase(base: Base): void;
  /** The last read of the current base, `null` until it is done (reactive). */
  result(): ChangesResult | null;
}

/**
 * Follows the changes of the folder `git` runs in. Reads start at least
 * `MIN_INTERVAL_MS` apart, and a slow read waits as long again before the
 * next, so git never takes more than half the time. Stops with the owner.
 *
 * `known` is what the folder showed the last time it was open: it is shown at
 * once, and the read that follows replaces it, so a switch back to a worktree
 * never waits for `git status` to show its changes.
 */
export function folderChanges(git: Git, known: ChangesResult | null = null): FolderChanges {
  const base = signal<Base>(HEAD_BASE);
  const result = signal<{ base: Base; result: ChangesResult } | null>(
    known ? { base: HEAD_BASE, result: known } : null,
  );

  let stopped = false;
  let running = false;
  let lastStart = -Infinity;
  let wait = MIN_INTERVAL_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cache: ChangesCache = { base: null, signature: "", result: null };

  const schedule = (delay: number) => {
    clearTimeout(timer);
    timer = setTimeout(() => void read(), Math.max(0, delay));
  };

  const read = async () => {
    if (stopped || running) return;
    running = true;
    lastStart = Date.now();
    const asked = base();
    try {
      const next = await readChanges(git, asked, cache);
      const prev = result();
      const unchanged = prev !== null && sameBase(prev.base, asked) && sameResult(prev.result, next);
      if (!stopped && sameBase(asked, base()) && !unchanged) result.set({ base: asked, result: next });
    } finally {
      running = false;
      const took = Date.now() - lastStart;
      wait = Math.max(MIN_INTERVAL_MS, took);
      if (!stopped) schedule(lastStart + took + wait - Date.now());
    }
  };

  void read();
  cleanup(() => {
    stopped = true;
    clearTimeout(timer);
  });

  return {
    base,
    setBase(next) {
      if (sameBase(next, base())) return;
      base.set(next);
      // Read the new base as soon as the interval allows.
      if (!running) schedule(lastStart + wait - Date.now());
    },
    result() {
      const r = result();
      return r && sameBase(r.base, base()) ? r.result : null;
    },
  };
}

function sameResult(a: ChangesResult, b: ChangesResult): boolean {
  if (a.state !== b.state) return false;
  if (a.state === "not-repo") return true;
  if (a.state === "error") return b.state === "error" && a.message === b.message;
  if (b.state !== "ok" || a.changes.length !== b.changes.length) return false;
  return a.changes.every((c, i) => {
    const d = b.changes[i];
    return c.path === d.path && c.kind === d.kind && c.from === d.from;
  });
}
