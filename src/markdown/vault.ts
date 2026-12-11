// Obsidian vaults, as Comonad reads them: the folder a note is in, raised to
// the vault root its `.obsidian/` names, the names and aliases the vault's
// notes have, and the files an embed can show. Reading only: nothing here
// writes a note.
//
// The index is built in `comonad-native` (a vault may not be a git repository,
// and 20,000 notes are too many to walk in QuickJS), off the UI thread. It is
// refreshed in the background, so a note added while the folder is open
// resolves too. Resolving a link is a few map lookups: under a millisecond.

import { signal, type Signal } from "nsh";
import fs from "fs/promises";
import { Vault, type VaultEntry, type VaultIndex } from "comonad-native";

/** What a wikilink names: the file it resolved to, and the part of it to show. */
export interface WikiTarget {
  /** The absolute path of the note or file, or `null` when nothing has that name. */
  path: string | null;
  /** The note's part: a heading, `^block-id`, or `null`. */
  anchor: string | null;
  /** What was asked for: the name in the link, for the notice. */
  name: string;
  /** The name is a note (Markdown): a press opens it rendered. */
  note: boolean;
}

/** A vault's index, ready to resolve names from. */
export interface VaultState {
  /** The vault root, or the open folder outside a vault. */
  root: string;
  /** The folder is a vault (`.obsidian/`). */
  vault: boolean;
  /** The attachment folder `.obsidian/app.json` names, from the root; empty when none. */
  attachmentFolder: string;
  /** The index changed (it loaded, or a file was added, removed or renamed). */
  version: () => number;
  /** Resolves a note link's path and anchor from `from`, the note that links. */
  resolve(name: string, anchor: string | null, from: string): WikiTarget;
  /** Resolves an embed's file by name; images and other attachments are not notes. */
  resolveAttachment(name: string, from: string): WikiTarget;
  /** The text of a note, once it has been read: for an embed. */
  text(path: string): string | null;
  /** Reads `path` if needed and resolves when its text is there (or `null`). */
  load(path: string): Promise<string | null>;
  /** Stops the refresh and forgets the index, when no note uses it any more. */
  dispose(): void;
  /** A note stopped using the vault: it is disposed after a moment with no other. */
  release(): void;
}

/** The file extensions the image viewer shows, as `images/image.ts` has them. */
const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "jpe", "gif", "webp", "bmp", "ico", "svg"]);

/** Whether a file name is an image the image viewer shows. */
export function isImageName(name: string): boolean {
  const dot = name.lastIndexOf(".");
  return dot > 0 && IMAGE_EXTENSIONS.has(name.slice(dot + 1).toLowerCase());
}

/** A file's folder, in a vault's relative paths. */
function folderOf(rel: string): string {
  const slash = rel.lastIndexOf("/");
  return slash < 0 ? "" : rel.slice(0, slash);
}

/** The name part of a note link (`Note`, `folder/Note.md`) without its extension. */
function noteStem(name: string): string {
  return name.toLowerCase().replace(/\.(md|markdown)$/, "");
}

/** The folder of an absolute path, for comparing with a vault entry's. */
function absoluteFolder(path: string): string {
  const slash = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return slash < 0 ? "" : path.slice(0, slash);
}

/** The shorter of two paths, by folder depth then length. */
function nearer(a: VaultEntry, b: VaultEntry): VaultEntry {
  const depth = (rel: string) => rel.split("/").length;
  return depth(a.rel) < depth(b.rel) || (depth(a.rel) === depth(b.rel) && a.rel.length <= b.rel.length) ? a : b;
}

/** The best of `candidates`: one in `folder` first, then the shortest path. */
function choose(candidates: readonly VaultEntry[], folder: string): VaultEntry | null {
  if (candidates.length === 0) return null;
  const same = candidates.filter((e) => folderOf(e.rel) === folder);
  const pool = same.length ? same : candidates;
  return pool.reduce((best, e) => nearer(e, best));
}

/** The maps one index snapshot resolves names from. */
export interface VaultLookup {
  notesByStem: Map<string, VaultEntry[]>;
  notesByAlias: Map<string, VaultEntry[]>;
  notesByRel: Map<string, VaultEntry>;
  filesByName: Map<string, VaultEntry[]>;
  filesByRel: Map<string, VaultEntry>;
}

function push<K>(map: Map<K, VaultEntry[]>, key: K, entry: VaultEntry) {
  const list = map.get(key);
  if (list) list.push(entry);
  else map.set(key, [entry]);
}

/** Builds the name maps of `entries`. */
export function lookupFor(entries: readonly VaultEntry[]): VaultLookup {
  const lookup: VaultLookup = {
    notesByStem: new Map(),
    notesByAlias: new Map(),
    notesByRel: new Map(),
    filesByName: new Map(),
    filesByRel: new Map(),
  };
  for (const entry of entries) {
    const rel = entry.rel.toLowerCase();
    lookup.filesByRel.set(rel, entry);
    push(lookup.filesByName, entry.name.toLowerCase(), entry);
    if (entry.note) {
      lookup.notesByRel.set(rel, entry);
      lookup.notesByRel.set(rel.replace(/\.(md|markdown)$/, ""), entry);
      push(lookup.notesByStem, entry.base.toLowerCase(), entry);
      for (const alias of entry.aliases) push(lookup.notesByAlias, alias.toLowerCase(), entry);
    }
  }
  return lookup;
}

/** Resolves a path inside a vault: an explicit vault path first, else by name. */
export function resolveEntry(lookup: VaultLookup, name: string, from: string, notesOnly: boolean): VaultEntry | null {
  const clean = name.trim().replace(/^\/+/, "").replace(/\\/g, "/");
  if (clean === "") return null;
  const folder = folderOf(from);
  const lower = clean.toLowerCase();
  if (clean.includes("/")) {
    if (notesOnly) {
      const direct =
        lookup.notesByRel.get(lower) ??
        lookup.notesByRel.get(lower.replace(/\.md$/, "")) ??
        lookup.notesByRel.get(`${lower}.md`);
      if (direct) return direct;
    } else {
      const direct = lookup.filesByRel.get(lower) ?? lookup.filesByRel.get(`${lower}.md`);
      if (direct) return direct;
    }
  }
  if (notesOnly) {
    const stem = noteStem(lower);
    return (
      choose(lookup.notesByStem.get(stem) ?? [], folder) ??
      choose(lookup.notesByAlias.get(lower) ?? [], folder) ??
      choose(lookup.notesByAlias.get(stem) ?? [], folder)
    );
  }
  return (
    choose(lookup.filesByName.get(lower) ?? [], folder) ??
    choose(lookup.notesByStem.get(noteStem(lower)) ?? [], folder)
  );
}

/** The index state of one open folder: shared by the note and its embeds. */
interface Session {
  state: VaultState;
  id: string | null;
  lookup: VaultLookup;
  entries: VaultEntry[];
  texts: Map<string, string | null>;
  loading: Map<string, Promise<string | null>>;
  timer: ReturnType<typeof setInterval> | undefined;
  disposeTimer: ReturnType<typeof setTimeout> | undefined;
  refs: number;
  disposed: boolean;
  version: Signal<number>;
}

/** The sessions, by the folder they index. */
const sessions = new Map<string, Session>();

function apply(session: Session, index: VaultIndex) {
  session.lookup = lookupFor(index.entries);
  session.entries = index.entries;
  session.state.root = index.root;
  session.state.vault = index.vault;
  session.state.attachmentFolder = index.attachmentFolder;
  session.version.update((n) => n + 1);
}

function indexOf(session: Session, file: string, fallback: string) {
  return Vault.index(file, fallback)
    .then((index) => {
      if (session.disposed) {
        Vault.close(index.id);
        return;
      }
      session.id = index.id;
      apply(session, index);
    })
    .catch((e) => {
      // Outside a readable folder: links stay unresolved, quietly.
      console.warn("vault index", e);
    });
}

function refreshOf(session: Session) {
  const id = session.id;
  if (!id) return;
  void Vault.refresh(id)
    .then((change) => {
      if (session.disposed || session.id !== id || change.missing) return;
      if (change.entries.length === 0 && change.removed.length === 0) return;
      const byRel = new Map(session.entries.map((e) => [e.rel, e]));
      for (const entry of change.entries) {
        byRel.set(entry.rel, entry);
        session.texts.delete(entry.path);
      }
      for (const rel of change.removed) {
        const entry = byRel.get(rel);
        if (entry) session.texts.delete(entry.path);
        byRel.delete(rel);
      }
      const entries = [...byRel.values()];
      session.lookup = lookupFor(entries);
      session.entries = entries;
      session.version.update((n) => n + 1);
    })
    .catch(() => {
      // The index was closed: the next look at the folder starts it again.
      session.id = null;
    });
}

/** The vault of the folder `root` (or of `file`'s folder when there is none). */
export function vaultFor(root: string | null, file: string): VaultState {
  const fallback = root ?? absoluteFolder(file);
  // At or above the note, the nearest `.obsidian/` names its vault; outside
  // one, the window's folder is the root. A few directory lookups, before the
  // index loads, so the session is keyed by the vault the note belongs to.
  const location = Vault.locate(file, fallback);
  const key = location.root;
  let session = sessions.get(key);
  if (session) {
    session.refs++;
    clearTimeout(session.disposeTimer);
    session.disposeTimer = undefined;
    return session.state;
  }

  const version = signal(0);
  const current: Session = {
    id: null,
    lookup: lookupFor([]),
    entries: [],
    texts: new Map(),
    loading: new Map(),
    timer: undefined,
    disposeTimer: undefined,
    refs: 1,
    disposed: false,
    version,
    state: {
      root: location.root,
      vault: location.vault,
      attachmentFolder: "",
      version,
      resolve(name, anchor, from) {
        if (name.trim() === "") {
          return { path: from, anchor, name, note: true };
        }
        const entry = resolveEntry(current.lookup, name, relativeToRoot(current.state.root, from), true);
        return { path: entry?.path ?? null, anchor, name, note: true };
      },
      resolveAttachment(name, from) {
        const folder = current.state.attachmentFolder;
        if (folder && !name.includes("/")) {
          const rel = `${folder}/${name}`.toLowerCase();
          const preferred = current.lookup.filesByRel.get(rel) ?? current.lookup.filesByRel.get(`${rel}.md`);
          if (preferred) return { path: preferred.path, anchor: null, name, note: preferred.note };
        }
        const entry = resolveEntry(current.lookup, name, relativeToRoot(current.state.root, from), false);
        return { path: entry?.path ?? null, anchor: null, name, note: entry?.note === true };
      },
      text(path) {
        return current.texts.get(path) ?? null;
      },
      load(path) {
        const known = current.texts.get(path);
        if (known !== undefined) return Promise.resolve(known);
        const pending = current.loading.get(path);
        if (pending) return pending;
        const promise = fs
          .readFile(path, "utf8")
          .then((text) => {
            current.texts.set(path, text);
            return text;
          })
          .catch(() => {
            current.texts.set(path, null);
            return null;
          })
          .finally(() => current.loading.delete(path));
        current.loading.set(path, promise);
        return promise;
      },
      dispose() {
        if (current.disposed) return;
        current.disposed = true;
        clearInterval(current.timer);
        clearTimeout(current.disposeTimer);
        if (current.id) Vault.close(current.id);
        sessions.delete(key);
      },
      release() {
        current.refs--;
        if (current.refs > 0 || current.disposed) return;
        clearTimeout(current.disposeTimer);
        current.disposeTimer = setTimeout(() => {
          if (current.refs <= 0) current.state.dispose();
        }, 500);
      },
    },
  };
  sessions.set(key, current);
  void indexOf(current, file, location.root);
  // A vault may be edited while it is read: names and aliases follow.
  current.timer = setInterval(() => refreshOf(current), 2000);
  return current.state;
}

/** `path` from the vault root, when it is inside it; else its name. */
function relativeToRoot(root: string, path: string): string {
  const prefix = root.endsWith("/") ? root : `${root}/`;
  return path.startsWith(prefix) ? path.slice(prefix.length) : path;
}

/** Types the app re-exports from the native module, for tests and the vault. */
export type { VaultEntry, VaultIndex };
