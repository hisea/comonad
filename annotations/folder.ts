// The annotations of the open folder, as the UI sees them: a reactive list,
// which of them are stale, and the store behind it. Every change is saved to
// the store (outside the folder); the annotated files are only ever read.

import { batch, signal, untracked } from "nsh";
import fs from "fs/promises";
import { anchorAll } from "./anchor";
import type { Annotation, Status } from "./model";
import { defaultStoreDir, loadAnnotations, saveAnnotations, type StoreFs } from "./store";

export interface FolderAnnotations {
  /** The folder's absolute path. */
  readonly folder: string;
  /** Every annotation of the folder, in the order they were made (reactive). */
  all(): readonly Annotation[];
  /** The ids of the annotations whose quote was not found when their file was read last (reactive). */
  stale(): ReadonlySet<string>;
  /** The store was read (or there is none): `all()` holds what was saved (reactive). */
  loaded(): boolean;
  /** What went wrong with the store, if anything (reactive). */
  error(): string | null;
  add(annotation: Annotation): void;
  /** Replaces the annotation of the same id. */
  replace(annotation: Annotation): void;
  remove(id: string): void;
  /** Gives the annotations of `ids` the status `status`. */
  setStatus(ids: Iterable<string>, status: Status): void;
  /** Finds the annotations of the file at `path` (relative, "/") again in `text`, its current text. */
  anchorFile(path: string, text: string): void;
  /** Resolves once every change so far is in the store. */
  saved(): Promise<void>;
}

export interface FolderAnnotationsOptions {
  /** Where the store files are (default: the app's data directory); `null`: nowhere, kept in memory only. */
  dir?: string | null;
  files?: StoreFs;
}

/** The annotations of the folder at absolute path `folder`, read from the store. */
export function folderAnnotations(folder: string, options: FolderAnnotationsOptions = {}): FolderAnnotations {
  const dir = options.dir === undefined ? defaultStoreDir() : options.dir;
  const files = options.files ?? fs;

  const list = signal<readonly Annotation[]>([]);
  const stale = signal<ReadonlySet<string>>(new Set());
  const loaded = signal(dir === null);
  const error = signal<string | null>(null);

  // Never written before it was read, nor when it belongs to another folder.
  let writable = false;
  let dirty = false;
  let saving: Promise<void> = Promise.resolve();

  const save = () => {
    if (dir === null) return;
    dirty = true;
    if (!writable) return;
    saving = saving.then(async () => {
      if (!dirty) return;
      dirty = false;
      try {
        const { corrupt } = await saveAnnotations(dir, folder, list(), files);
        if (corrupt) error.set(`The annotation store could not be read and was kept as ${corrupt.keptAs}.`);
      } catch (e) {
        error.set(`Cannot save annotations: ${e instanceof Error ? e.message : String(e)}`);
      }
    });
  };

  if (dir !== null) {
    void loadAnnotations(dir, folder, files).then(
      ({ annotations, corrupt }) => {
        batch(() => {
          // Annotations made while it was read come after the saved ones.
          const made = list();
          list.set([...annotations.filter((a) => !made.some((m) => m.id === a.id)), ...made]);
          if (corrupt) {
            error.set(`The annotation store could not be read (${corrupt.reason}); it was kept as ${corrupt.keptAs}.`);
          }
          loaded.set(true);
        });
        writable = true;
        if (dirty) save();
      },
      (e) => {
        batch(() => {
          error.set(`Cannot read annotations: ${e instanceof Error ? e.message : String(e)}`);
          loaded.set(true);
        });
      },
    );
  }

  const setStale = (path: string, ids: Iterable<string>) => {
    const next = new Set(stale());
    const byId = new Map(list().map((a) => [a.id, a]));
    for (const id of stale()) if (byId.get(id)?.path === path || !byId.has(id)) next.delete(id);
    for (const id of ids) next.add(id);
    const same = next.size === stale().size && [...next].every((id) => stale().has(id));
    if (!same) stale.set(next);
  };

  return {
    folder,
    all: () => list(),
    stale: () => stale(),
    loaded: () => loaded(),
    error: () => error(),
    add(annotation) {
      list.update((l) => [...l, annotation]);
      save();
    },
    replace(annotation) {
      list.update((l) => l.map((a) => (a.id === annotation.id ? annotation : a)));
      save();
    },
    remove(id) {
      batch(() => {
        list.update((l) => l.filter((a) => a.id !== id));
        if (stale().has(id)) {
          const next = new Set(stale());
          next.delete(id);
          stale.set(next);
        }
      });
      save();
    },
    setStatus(ids, status) {
      const set = new Set(ids);
      let changed = false;
      const next = untracked(() => list()).map((a) => {
        if (!set.has(a.id) || a.status === status) return a;
        changed = true;
        return { ...a, status };
      });
      if (!changed) return;
      list.set(next);
      save();
    },
    anchorFile(path, text) {
      untracked(() => {
        const mine = list().filter((a) => a.path === path);
        const anchored = anchorAll(mine, text);
        const moved = new Map<string, Annotation>();
        anchored.forEach((r, i) => {
          if (r.annotation !== mine[i]) moved.set(r.annotation.id, r.annotation);
        });
        batch(() => {
          if (moved.size > 0) list.update((l) => l.map((a) => moved.get(a.id) ?? a));
          setStale(path, anchored.filter((r) => r.stale).map((r) => r.annotation.id));
        });
        if (moved.size > 0) save();
      });
    },
    saved: async () => {
      // A save queued while waiting is waited for too.
      let last: Promise<void>;
      do {
        last = saving;
        await last;
      } while (last !== saving);
    },
  };
}
