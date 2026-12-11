// The folders a window has switched between, for Back and Forward across
// worktrees. Each visit remembers the file and line it left, so going back to
// a worktree puts the reader where they were.

import { signal } from "nsh";

/** A place across folders: the folder, and the file and line in it. */
export interface FolderVisit {
  folder: string;
  file: string | null;
  line: number;
}

const visits = signal<readonly FolderVisit[]>([]);
const index = signal(-1);
const pending = signal<FolderVisit | null>(null);

/** The visit history, oldest first (reactive). */
export function folderHistory(): readonly FolderVisit[] {
  return visits();
}

/** Which visit is current (reactive); -1 while none is. */
export function folderHistoryIndex(): number {
  return index();
}

/** Starts a window's trail at `visit`, or moves its current step to it. */
export function resetFolderTrail(visit: FolderVisit): void {
  visits.set([visit]);
  index.set(0);
}

/** Updates the current visit's file and line without adding a step. */
export function updateFolderVisit(folder: string, file: string | null, line: number): void {
  const list = visits();
  const at = index();
  const current = list[at];
  if (!current || current.folder !== folder) {
    if (file !== null) insertVisit({ folder, file, line });
    return;
  }
  if (current.file === file && current.line === line) return;
  const next = [...list];
  next[at] = { folder, file, line };
  visits.set(next);
}

/** Goes to `visit`: what was ahead is dropped, as in file history. */
export function insertVisit(visit: FolderVisit): void {
  const list = visits();
  const at = index();
  const current = list[at];
  if (current && current.folder === visit.folder && current.file === visit.file && current.line === visit.line) return;
  const next = list.slice(0, Math.max(0, at + 1));
  next.push(visit);
  const limit = 100;
  if (next.length > limit) next.splice(0, next.length - limit);
  visits.set(next);
  index.set(next.length - 1);
}

/** Goes `delta` steps through the trail; `null` at an end. */
export function stepFolderTrail(delta: 1 | -1): FolderVisit | null {
  const list = visits();
  const next = index() + delta;
  if (next < 0 || next >= list.length) return null;
  index.set(next);
  return list[next] ?? null;
}

/** Leaves `visit` for the next FolderView to restore, then takes it. */
export function setPendingVisit(visit: FolderVisit | null): void {
  pending.set(visit);
}

/** The pending visit when it is for `folder`; it is consumed. */
export function takePendingVisit(folder: string): FolderVisit | null {
  const visit = pending();
  if (!visit || visit.folder !== folder) return null;
  pending.set(null);
  return visit;
}
