// The annotations of the open folder, as the UI sees them: a reactive list,
// which of them are stale, and the store behind it. Every change is saved to
// the store (outside the folder); the annotated files are only ever read.
// The MCP server changes the store too (an agent marks a note handled): the
// store is polled, and what changed there is merged into the list, as each
// save merges the list into what the store has then.

import { batch, signal, untracked } from "nsh";
import fs from "fs/promises";
import { anchorAll } from "./anchor";
import { mergeAnnotations } from "./merge";
import type { Annotation, Status } from "./model";
import {
  defaultStoreDir,
  loadAnnotations,
  sameVersion,
  type StoreFs,
  type StoreVersion,
  storeVersion,
  updateAnnotations,
} from "./store";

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
  /** Makes the handled annotation `id` pending again, without the agent's reply (as `reopen` over MCP does). */
  reopen(id: string): void;
  /** Finds the annotations of the file at `path` (relative, "/") again in `text`, its current text. */
  anchorFile(path: string, text: string): Promise<void>;
  /** Resolves once every change so far is in the store. */
  saved(): Promise<void>;
  /** Takes in what others changed in the store now, without waiting for the next poll. */
  refresh(): Promise<void>;
  /** Stops following the store. */
  dispose(): void;
}

export interface FolderAnnotationsOptions {
  /** Where the store files are (default: the app's data directory); `null`: nowhere, kept in memory only. */
  dir?: string | null;
  files?: StoreFs;
  /** How often the store is checked for changes made by others, in ms (default 1000; 0: never). */
  pollMs?: number;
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
  // Saves and checks of the store run one after the other.
  let saving: Promise<void> = Promise.resolve();
  // What the store had when it was last read or written, and its version then.
  let base: readonly Annotation[] = [];
  let known: StoreVersion | null = null;
  // The last anchoring of each file: a slower earlier read must not overwrite it.
  const anchoring = new Map<string, number>();

  const save = () => {
    if (dir === null) return;
    dirty = true;
    if (!writable) return;
    saving = saving.then(async () => {
      if (!dirty) return;
      dirty = false;
      const local = untracked(() => list());
      try {
        const { annotations, version, corrupt } = await updateAnnotations(
          dir,
          folder,
          (stored) => mergeAnnotations(base, local, stored),
          files,
        );
        base = annotations;
        known = version;
        // Others' changes the store had; the app's changes made during the save are kept.
        list.set(mergeAnnotations(local, untracked(() => list()), annotations));
        if (corrupt) error.set(`The annotation store could not be read and was kept as ${corrupt.keptAs}.`);
      } catch (e) {
        error.set(`Cannot save annotations: ${e instanceof Error ? e.message : String(e)}`);
      }
    });
  };

  // Takes in what others changed in the store since it was last read or written.
  const check = (): Promise<void> => {
    if (dir === null || !writable) return saving;
    saving = saving.then(async () => {
      try {
        const version = await storeVersion(dir, folder, files);
        if (sameVersion(version, known)) return;
        const { annotations, corrupt } = await loadAnnotations(dir, folder, files);
        list.set(mergeAnnotations(base, untracked(() => list()), annotations));
        base = annotations;
        known = corrupt ? null : version;
        if (corrupt) {
          error.set(`The annotation store could not be read (${corrupt.reason}); it was kept as ${corrupt.keptAs}.`);
        }
      } catch (e) {
        error.set(`Cannot read annotations: ${e instanceof Error ? e.message : String(e)}`);
      }
    });
    return saving;
  };

  let poll: ReturnType<typeof setInterval> | undefined;
  if (dir !== null) {
    const read = async () => {
      const version = await storeVersion(dir, folder, files).catch(() => null);
      return { version, ...(await loadAnnotations(dir, folder, files)) };
    };
    void read().then(
      ({ version, annotations, corrupt }) => {
        batch(() => {
          // Annotations made while it was read come after the saved ones.
          const made = list();
          list.set([...annotations.filter((a) => !made.some((m) => m.id === a.id)), ...made]);
          if (corrupt) {
            error.set(`The annotation store could not be read (${corrupt.reason}); it was kept as ${corrupt.keptAs}.`);
          }
          loaded.set(true);
        });
        base = annotations;
        known = corrupt ? null : version;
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
    const every = options.pollMs ?? 1000;
    if (every > 0) poll = setInterval(() => void check(), every);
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
    reopen(id) {
      const a = untracked(() => list()).find((x) => x.id === id);
      if (!a || (a.status === "pending" && a.reply === undefined)) return;
      const { reply: _, ...rest } = a;
      list.update((l) => l.map((x) => (x.id === id ? ({ ...rest, status: "pending" } as Annotation) : x)));
      save();
    },
    async anchorFile(path, text) {
      const n = (anchoring.get(path) ?? 0) + 1;
      anchoring.set(path, n);
      const mine = untracked(() => list().filter((a) => a.path === path));
      const anchored = await anchorAll(mine, text);
      if (anchoring.get(path) !== n) return;
      const moved = new Map<string, Annotation>();
      anchored.forEach((r, i) => {
        if (r.annotation !== mine[i]) moved.set(r.annotation.id, r.annotation);
      });
      batch(() => {
        // The list may have changed while the search ran (an agent handled an
        // annotation, the user set a status): keep those fields and take only
        // the place and context from the anchored copy.
        if (moved.size > 0) {
          list.update((l) =>
            l.map((a) => {
              const found = moved.get(a.id);
              return found
                ? { ...a, range: found.range, before: found.before, after: found.after, quote: found.quote }
                : a;
            }),
          );
        }
        setStale(path, anchored.filter((r) => r.stale).map((r) => r.annotation.id));
      });
      if (moved.size > 0) save();
    },
    saved: async () => {
      // A save queued while waiting is waited for too.
      let last: Promise<void>;
      do {
        last = saving;
        await last;
      } while (last !== saving);
    },
    refresh: () => check(),
    dispose() {
      clearInterval(poll);
    },
  };
}
