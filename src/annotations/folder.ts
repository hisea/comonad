// The annotations of the open folder, as the UI sees them: a reactive list,
// which of them are stale, and the store behind it. The set is the one of the
// folder's scope: the repository and branch (or commit, on a detached HEAD),
// or the folder itself outside a repository. A checkout, inside Comonad or
// out, switches to the new branch's set as soon as HEAD changes; nothing is
// moved or deleted.
//
// Every change is saved to the store (outside the folder); the annotated files
// are only ever read. The MCP server changes the store too (an agent marks a
// note handled): the store is polled, and what changed there is merged into
// the list, as each save merges the list into what the store has then.

import { batch, signal, untracked } from "nsh";
import fs from "fs/promises";
import { anchorAll } from "./anchor";
import { absoluteIn } from "./paths";
import { readFileContent } from "../files/file";
import { mergeAnnotations } from "./merge";
import type { Annotation, Status } from "./model";
import {
  defaultStoreDir,
  loadAnnotations,
  listScopes,
  removeScope,
  sameVersion,
  type ScopeSummary,
  type StoreFs,
  type StoreVersion,
  scopeFileName,
  storeVersion,
  updateAnnotations,
} from "./store";
import {
  existingBranches,
  folderScope,
  type Scope,
  scopeKey,
  textAtCommit,
  resolveScope,
} from "./scope";

export interface FolderAnnotations {
  /** The folder's absolute path. */
  readonly folder: string;
  /** Every annotation of the set the panel shows, in the order they were made (reactive). */
  all(): readonly Annotation[];
  /** The ids of the annotations whose quote was not found when their file was read last (reactive). */
  stale(): ReadonlySet<string>;
  /** The store was read (or there is none): `all()` holds what was saved (reactive). */
  loaded(): boolean;
  /** What went wrong with the store, if anything (reactive). */
  error(): string | null;
  /** The scope whose set is shown: the current branch, or one chosen from the scope menu (reactive). */
  scope(): Scope | null;
  /** The scope the folder is on now, as HEAD says (reactive). */
  currentScope(): Scope | null;
  /** Whether the shown set is the current branch's (reactive). */
  viewingCurrent(): boolean;
  /** The stored sets of the repository or folder, for the scope menu (reactive). */
  scopes(): readonly ScopeSummary[];
  /** Reads the stored sets for the scope menu. */
  loadScopes(): Promise<void>;
  /** Shows the set of `scope`, an older branch's or one of a deleted branch. */
  viewScope(scope: Scope): Promise<void>;
  /** Goes back to the current branch's set. */
  showCurrent(): Promise<void>;
  /** Removes a stored set, as the scope menu's Remove does. */
  removeStoredScope(scope: Scope): Promise<void>;
  /** Reads the scope again now, rather than at the next poll: a checkout or a branch being browsed. */
  refreshScope(): Promise<void>;
  /** The set of a deleted branch that may be this branch renamed outside Comonad (reactive). */
  renameOffer(): ScopeSummary | null;
  /** Gives the offered set to the current branch. */
  acceptRename(): Promise<void>;
  /** Keeps the offered set where it is; it will not be offered again. */
  dismissRename(): void;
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
  /** Follows a renamed or moved file or folder: annotations under `from` name `to` instead (both relative, "/"). */
  movePath(from: string, to: string): void;
  /** The text of the file at `path` (relative, "/") in the shown scope; `null` when it is not text there. */
  readText(path: string): Promise<string | null>;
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
  /** How often the store and HEAD are checked, in ms (default 1000; 0: never). */
  pollMs?: number;
  /** How the folder's scope is found (default: git, in `comonad-native`). */
  resolve?: (folder: string) => Promise<Scope>;
  /** The branches that exist in the folder's repository (default: git's own list). */
  branches?: (folder: string) => Promise<string[]>;
  /**
   * Reads a file of the scope being shown, for a branch browsed read-only
   * (`undefined`: read it as the kind of scope tells).
   */
  readText?: (relative: string, scope: Scope) => Promise<string | null | undefined>;
}

/** The offers the user dismissed, by scope key and offered set: offered once only. */
const dismissedRenames = new Set<string>();

/** The annotations of the folder at absolute path `folder`, read from the store of its scope. */
export function folderAnnotations(folder: string, options: FolderAnnotationsOptions = {}): FolderAnnotations {
  const dir = options.dir === undefined ? defaultStoreDir() : options.dir;
  const files = options.files ?? fs;
  const resolve = options.resolve ?? resolveScope;
  const branchNames = options.branches ?? existingBranches;

  const list = signal<readonly Annotation[]>([]);
  const stale = signal<ReadonlySet<string>>(new Set());
  const loaded = signal(dir === null);
  const error = signal<string | null>(null);
  const shown = signal<Scope | null>(dir === null ? folderScope(folder) : null);
  const current = signal<Scope | null>(null);
  const onCurrent = signal(dir === null);
  const scopes = signal<readonly ScopeSummary[]>([]);
  const offer = signal<ScopeSummary | null>(null);

  // The set being shown, and whether the user chose it rather than the branch HEAD is on.
  let viewed: Scope | null = dir === null ? folderScope(folder) : null;
  let pinned = false;
  let head: Scope | null = null;
  // Never written before it was read, nor when it belongs to another scope.
  let writable = dir === null;
  let dirty = false;
  // Saves, checks and scope switches run one after the other.
  let saving: Promise<void> = Promise.resolve();
  // What the store had when it was last read or written, and its version then.
  let base: readonly Annotation[] = [];
  let known: StoreVersion | null = null;
  // The last anchoring of each file: a slower earlier read must not overwrite it.
  const anchoring = new Map<string, number>();
  // Set once the current scope's missing store was looked at for a rename.
  const lookedForRename = new Set<string>();
  // The poll timer, stopped by `dispose`.
  const polls: ReturnType<typeof setInterval>[] = [];

  const save = () => {
    if (dir === null) return;
    dirty = true;
    if (!writable) return;
    saving = saving.then(async () => {
      if (!dirty || !viewed) return;
      dirty = false;
      const scope = viewed;
      const local = untracked(() => list());
      try {
        const { annotations, version, corrupt } = await updateAnnotations(
          dir,
          scope,
          (stored) => mergeAnnotations(base, local, stored),
          files,
        );
        if (viewed === null || scopeKey(viewed) !== scopeKey(scope)) return;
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
    if (dir === null || !writable || !viewed) return saving;
    saving = saving.then(async () => {
      const scope = viewed!;
      try {
        const version = await storeVersion(dir, scope, files);
        if (sameVersion(version, known)) return;
        const { annotations, corrupt } = await loadAnnotations(dir, scope, files);
        if (viewed === null || scopeKey(viewed) !== scopeKey(scope)) return;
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

  const readView = async (scope: Scope) => {
    const version = await storeVersion(dir!, scope, files).catch(() => null);
    const { annotations, corrupt } = await loadAnnotations(dir!, scope, files);
    if (viewed === null || scopeKey(viewed) !== scopeKey(scope)) return;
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
  };

  /** Shows `next`'s set, reading it unless it is the set already shown. */
  const open = (next: Scope, pin: boolean): Promise<void> => {
    onCurrent.set(!pin);
    if (dir === null) {
      viewed = next;
      pinned = pin;
      shown.set(next);
      loaded.set(true);
      return Promise.resolve();
    }
    saving = saving.then(async () => {
      const same = viewed !== null && scopeKey(viewed) === scopeKey(next);
      // Annotations made before the first read belong to this set.
      const made = viewed === null ? untracked(() => list()) : [];
      viewed = next;
      pinned = pin;
      shown.set(next);
      if (same && loaded()) return;
      base = [];
      known = null;
      writable = false;
      batch(() => {
        list.set(made);
        stale.set(new Set());
        loaded.set(false);
        error.set(null);
      });
      try {
        await readView(next);
      } catch (e) {
        if (viewed === next) {
          batch(() => {
            error.set(`Cannot read annotations: ${e instanceof Error ? e.message : String(e)}`);
            loaded.set(true);
          });
        }
      }
    });
    return saving;
  };

  /** Offers a deleted branch's set to a branch that has none, as a rename outside Comonad leaves them. */
  const lookForRename = async (scope: Scope) => {
    if (dir === null || pinned || scope.kind !== "repo" || scope.branch === null) return;
    if (lookedForRename.has(scopeKey(scope))) return;
    lookedForRename.add(scopeKey(scope));
    const empty = (await storeVersion(dir, scope, files).catch(() => null)) === null;
    if (!empty) return;
    let names: string[];
    let stored: ScopeSummary[];
    try {
      names = await branchNames(folder);
      stored = await listScopes(dir, scope, files);
      if (viewed === null || scopeKey(viewed) !== scopeKey(scope)) return;
    } catch {
      return;
    }
    const candidates = stored.filter(
      (s) =>
        s.scope.branch !== null &&
        s.scope.branch !== scope.branch &&
        !names.includes(s.scope.branch) &&
        s.worktrees.includes(scope.root) &&
        s.pending + s.handled > 0,
    );
    if (candidates.length !== 1) return;
    const key = `${scopeKey(scope)}|${scopeKey(candidates[0].scope)}`;
    if (dismissedRenames.has(key)) return;
    offer.set(candidates[0]);
  };

  /** Reads HEAD again; a change of branch shows that branch's set. */
  const refreshScope = async (): Promise<void> => {
    if (dir === null) return;
    let next: Scope;
    try {
      next = await resolve(folder);
    } catch (e) {
      error.set(`Cannot read the folder's branch: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    head = next;
    current.set(next);
    if (pinned) return;
    const same = viewed !== null && scopeKey(viewed) === scopeKey(next);
    if (same) {
      // The branch may have moved: the panel shows the new commit, the set stays.
      viewed = next;
      shown.set(next);
      return;
    }
    await open(next, false);
    void lookForRename(next);
  };

  const readScopes = async () => {
    if (dir === null) {
      scopes.set([]);
      return;
    }
    const of = viewed ?? head;
    if (!of) return;
    try {
      scopes.set(await listScopes(dir, of, files));
    } catch (e) {
      error.set(`Cannot read the annotation sets: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const setStale = (path: string, ids: Iterable<string>) => {
    const next = new Set(stale());
    const byId = new Map(list().map((a) => [a.id, a]));
    for (const id of stale()) if (byId.get(id)?.path === path || !byId.has(id)) next.delete(id);
    for (const id of ids) next.add(id);
    const same = next.size === stale().size && [...next].every((id) => stale().has(id));
    if (!same) stale.set(next);
  };

  if (dir !== null) {
    void refreshScope();
    const every = options.pollMs ?? 1000;
    if (every > 0) {
      const poll = setInterval(() => {
        void refreshScope();
        void check();
      }, every);
      // Held for `dispose`.
      polls.push(poll);
    }
  }

  const api: FolderAnnotations = {
    folder,
    all: () => list(),
    stale: () => stale(),
    loaded: () => loaded(),
    error: () => error(),
    scope: () => shown(),
    currentScope: () => current(),
    viewingCurrent: () => onCurrent(),
    scopes: () => scopes(),
    loadScopes: readScopes,
    async viewScope(scope) {
      await open(scope, true);
      await readScopes();
    },
    async showCurrent() {
      if (head) await open(head, false);
      else await refreshScope();
      offer.set(null);
      await readScopes();
    },
    async removeStoredScope(scope) {
      if (dir !== null) await removeScope(dir, scope, files);
      if (viewed !== null && scopeKey(viewed) === scopeKey(scope) && head) {
        viewed = null;
        await open(head, false);
      }
      await readScopes();
    },
    refreshScope,
    renameOffer: () => offer(),
    async acceptRename() {
      const offered = offer();
      const target = viewed ?? head;
      if (offered && target && dir !== null) {
        const { annotations } = await loadAnnotations(dir, offered.scope, files);
        await updateAnnotations(
          dir,
          target,
          (stored) => {
            const ids = new Set(stored.map((a) => a.id));
            return [...stored, ...annotations.filter((a) => !ids.has(a.id))];
          },
          files,
        );
        await removeScope(dir, offered.scope, files);
      }
      offer.set(null);
      if (head) {
        viewed = null;
        await open(head, false);
      }
      await readScopes();
    },
    dismissRename() {
      const offered = offer();
      const target = viewed ?? head;
      if (offered && target) dismissedRenames.add(`${scopeKey(target)}|${scopeKey(offered.scope)}`);
      offer.set(null);
    },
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
        return { ...a, status, ...(status === "sent" ? { sentAt: new Date().toISOString() } : {}) };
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
    async readText(path) {
      const scope = viewed;
      if (options.readText && scope) {
        const text = await options.readText(path, scope);
        if (text !== undefined) return text;
      }
      if (
        scope &&
        scope.kind === "repo" &&
        scope.commit !== "" &&
        head &&
        (scopeKey(scope) !== scopeKey(head) || scope.commit !== head.commit)
      ) {
        return textAtCommit(folder, scope.commit, path);
      }
      const content = await readFileContent(absoluteIn(folder, path));
      return content.kind === "text" ? content.text : null;
    },
    async anchorFile(path, text) {
      const n = (anchoring.get(path) ?? 0) + 1;
      anchoring.set(path, n);
      const scope = viewed;
      const mine = untracked(() => list().filter((a) => a.path === path));
      const anchored = await anchorAll(mine, text);
      if (
        anchoring.get(path) !== n ||
        scope === null ||
        viewed === null ||
        scopeKey(viewed) !== scopeKey(scope)
      ) return;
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
    movePath(from, to) {
      if (from === to) return;
      const prefix = from.endsWith("/") ? from : `${from}/`;
      let changed = false;
      const next = untracked(() => list()).map((a) => {
        if (a.path === from) {
          changed = true;
          return { ...a, path: to };
        }
        if (a.path.startsWith(prefix)) {
          changed = true;
          return { ...a, path: `${to}/${a.path.slice(prefix.length)}` };
        }
        return a;
      });
      if (!changed) return;
      list.set(next);
      save();
    },
    async saved() {
      // A save queued while waiting is waited for too.
      let last: Promise<void>;
      do {
        last = saving;
        await last;
      } while (last !== saving);
    },
    refresh: () => check(),
    dispose() {
      for (const poll of polls.splice(0)) clearInterval(poll);
    },
  };
  return api;
}
