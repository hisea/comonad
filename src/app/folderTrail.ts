// The folders one window has switched between, for Back and Forward across
// worktrees. Each visit remembers the file and line it left, so going back to
// a worktree puts the reader where they were. Every window has a trail of its
// own: Back in one window never walks another window's history.

import { signal } from "nsh";

/** A place across folders: the folder, and the file and line in it. */
export interface FolderVisit {
  folder: string;
  file: string | null;
  line: number;
}

export interface FolderTrail {
  /** The visit history, oldest first (reactive). */
  history(): readonly FolderVisit[];
  /** Which visit is current (reactive); -1 while none is. */
  index(): number;
  /** Starts the trail at `visit`. */
  reset(visit: FolderVisit): void;
  /** Updates the current visit's file and line without adding a step. */
  update(folder: string, file: string | null, line: number): void;
  /**
   * Whether the current visit is `folder` with no file yet: nothing was chosen
   * there, so a restore that arrives late may still apply.
   */
  awaitingFile(folder: string): boolean;
  /** Goes to `visit`: what was ahead is dropped, as in file history. */
  insert(visit: FolderVisit): void;
  /** Goes `delta` steps through the trail; `null` at an end. */
  step(delta: 1 | -1): FolderVisit | null;
  /** Leaves `visit` for the next FolderView to restore, then takes it. */
  setPending(visit: FolderVisit | null): void;
  /** The pending visit when it is for `folder`; it is consumed. */
  takePending(folder: string): FolderVisit | null;
}

/** A trail of its own, for one window. */
export function folderTrail(): FolderTrail {
  const visits = signal<readonly FolderVisit[]>([]);
  const at = signal(-1);
  const pending = signal<FolderVisit | null>(null);

  const insert = (visit: FolderVisit) => {
    const list = visits();
    const current = list[at()];
    if (current && current.folder === visit.folder && current.file === visit.file && current.line === visit.line) return;
    const next = list.slice(0, Math.max(0, at() + 1));
    next.push(visit);
    const limit = 100;
    if (next.length > limit) next.splice(0, next.length - limit);
    visits.set(next);
    at.set(next.length - 1);
  };

  const update = (folder: string, file: string | null, line: number) => {
    const list = visits();
    const current = list[at()];
    if (!current || current.folder !== folder) {
      insert({ folder, file, line });
      return;
    }
    if (current.file === file && current.line === line) return;
    const next = [...list];
    next[at()] = { folder, file, line };
    visits.set(next);
  };

  return {
    history: () => visits(),
    index: () => at(),
    reset(visit) {
      visits.set([visit]);
      at.set(0);
    },
    update,
    awaitingFile(folder) {
      const current = visits()[at()];
      return current?.folder === folder && current.file === null;
    },
    insert,
    step(delta) {
      const list = visits();
      const next = at() + delta;
      if (next < 0 || next >= list.length) return null;
      at.set(next);
      return list[next] ?? null;
    },
    setPending(visit) {
      pending.set(visit);
    },
    takePending(folder) {
      const visit = pending();
      if (!visit || visit.folder !== folder) return null;
      pending.set(null);
      return visit;
    },
  };
}
