// Obsidian vaults, as Comonad reads them: the folder a note is in, raised to
// the vault root its `.obsidian/` names, the names and aliases the vault's
// notes have, the files an embed can show, and the links between notes.
// Reading only: nothing here writes a note.
//
// The index is built in `comonad-native` (a vault may not be a git repository,
// and 20,000 notes are too many to walk in QuickJS), off the UI thread. It is
// refreshed in the background, so a note added while the folder is open
// resolves too. Resolving a link is a few map lookups: under a millisecond.
// Backlinks and unlinked mentions come from the same index, and use the same
// resolver.

import { signal, type Signal } from "nsh";
import fs from "fs/promises";
import { Vault, type VaultAnchor, type VaultBacklink, type VaultEntry, type VaultIndex, type VaultMention, type VaultSuggestion } from "comonad-native";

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
  /** Resolves when the index is there (or its first read failed). */
  ready: () => Promise<void>;
  /** The id `comonad-native` knows the index by; empty until it is there. */
  indexId: () => string;
  /** Notes, attachments, paths or tags matching `query`, best first; `kind` is one of those words. */
  suggest: (kind: "note" | "attachment" | "path" | "tag", query: string, recent: readonly string[]) => Promise<VaultSuggestion[]>;
  /** A note's headings and block ids, for `[[Note#` and `[[Note^` completion. */
  anchors: (path: string) => Promise<VaultAnchor[]>;
  /** How many links across the vault point at the note at `path`. */
  linkCount: (path: string) => Promise<number>;
  /** Rewrites the links to the note at `from` so they point at `to` (both absolute), after a rename. */
  renameLinks: (from: string, to: string) => Promise<{ files: number; links: number }>;
  /** Prepares those updates without writing: apply them once the rename succeeded, or discard them. */
  prepareRenameLinks: (from: string, to: string) => Promise<{ id: string; files: number; links: number }>;
  applyRenameLinks: (plan: string) => Promise<{ files: number; links: number }>;
  discardRenameLinks: (plan: string) => void;
  /** Resolves a note link's path and anchor from `from`, the note that links. */
  resolve(name: string, anchor: string | null, from: string): WikiTarget;
  /** Resolves an embed's file by name; images and other attachments are not notes. */
  resolveAttachment(name: string, from: string): WikiTarget;
  /** The notes that link to `path`, in line order; the note itself is not one. */
  backlinks(path: string): Promise<VaultBacklink[]>;
  /** The notes that `text`, the note `path`, links to, in the order it names them. */
  outgoing(path: string, text: string): Promise<string[]>;
  /** The notes that mention `path`'s name or aliases as plain text. */
  unlinked(path: string): Promise<VaultMention[]>;
  /** The text of a note, once it has been read: for an embed. */
  text(path: string): string | null;
  /** Reads `path` if needed and resolves when its text is there (or `null`). */
  load(path: string): Promise<string | null>;
  /** Looks at the vault now: a rename, move or delete the app made shows at once. */
  refresh(): void;
  /** Stops the background look for a moment (a rename's link update reads the old index). */
  pauseRefresh(): void;
  /** Starts it again. */
  resumeRefresh(): void;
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

/** The folder of an absolute path, for comparing with a vault entry's. */
function absoluteFolder(path: string): string {
  const slash = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return slash < 0 ? "" : path.slice(0, slash);
}

/** `path` from the vault root, when it is inside it; else its name. */
function relativeToRoot(root: string, path: string): string {
  const prefix = root.endsWith("/") ? root : `${root}/`;
  return path.startsWith(prefix) ? path.slice(prefix.length) : path;
}

/** The index state of one open folder: shared by the note and its embeds. */
interface Session {
  state: VaultState;
  id: string | null;
  texts: Map<string, string | null>;
  loading: Map<string, Promise<string | null>>;
  timer: ReturnType<typeof setInterval> | undefined;
  disposeTimer: ReturnType<typeof setTimeout> | undefined;
  refs: number;
  disposed: boolean;
  /** The background look is off while a rename reads the old index. */
  paused: boolean;
  version: Signal<number>;
  ready: Promise<void>;
}

/** The sessions, by the folder they index. */
const sessions = new Map<string, Session>();

function apply(session: Session, index: VaultIndex) {
  session.state.root = index.root;
  session.state.vault = index.vault;
  session.state.attachmentFolder = index.attachmentFolder;
  session.version.update((n) => n + 1);
}

function indexOf(session: Session, file: string, fallback: string) {
  return Vault.index(file, fallback)
    .then((index) => {
      if (session.disposed) {
        void Vault.close(index.id);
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
  if (session.paused) return;
  const id = session.id;
  if (!id) return;
  void Vault.refresh(id)
    .then((change) => {
      if (session.disposed || session.paused || session.id !== id || change.missing) return;
      if (change.entries.length === 0 && change.removed.length === 0) return;
      for (const entry of change.entries) session.texts.delete(entry.path);
      for (const rel of change.removed) session.texts.delete(`${session.state.root}/${rel}`);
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
    texts: new Map(),
    loading: new Map(),
    timer: undefined,
    disposeTimer: undefined,
    refs: 1,
    disposed: false,
    paused: false,
    version,
    ready: Promise.resolve(),
    state: {
      root: location.root,
      vault: location.vault,
      attachmentFolder: "",
      version,
      ready() {
        return current.ready;
      },
      indexId() {
        return current.id ?? "";
      },
      suggest(kind, query, recent) {
        const id = current.id;
        if (!id) return current.ready.then(() => (current.id ? Vault.suggest(current.id, kind, query, 50, [...recent]) : []));
        return Vault.suggest(id, kind, query, 50, [...recent]).catch(() => []);
      },
      anchors(path) {
        const id = current.id;
        if (!id) return current.ready.then(() => (current.id ? Vault.anchors(current.id, path) : []));
        return Vault.anchors(id, path).catch(() => []);
      },
      linkCount(path) {
        return current.ready.then(() => (current.id ? Vault.linkCount(current.id, path) : 0));
      },
      // A rename made before the index has loaded waits for it: answered
      // early, it would leave the links pointing at the old name.
      renameLinks(from, to) {
        return current.ready
          .then(() => (current.id ? Vault.renameLinks(current.id, from, to) : { files: 0, links: 0 }))
          .catch(() => ({ files: 0, links: 0 }));
      },
      prepareRenameLinks(from, to) {
        const none = { id: "", files: 0, links: 0 };
        return current.ready
          .then(() => (current.id ? Vault.prepareRenameLinks(current.id, from, to) : none))
          .catch(() => none);
      },
      applyRenameLinks(plan) {
        if (!plan) return Promise.resolve({ files: 0, links: 0 });
        return Vault.applyRenameLinks(plan).catch(() => ({ files: 0, links: 0 }));
      },
      discardRenameLinks(plan) {
        if (plan) Vault.discardRenameLinks(plan);
      },
      resolve(name, anchor, from) {
        if (name.trim() === "") {
          return { path: from, anchor, name, note: true };
        }
        if (!current.id) return { path: null, anchor, name, note: true };
        const target = Vault.resolve(current.id, name, relativeToRoot(current.state.root, from), true);
        return { path: target.path ?? null, anchor, name, note: target.note };
      },
      resolveAttachment(name, from) {
        if (!current.id) return { path: null, anchor: null, name, note: false };
        const target = Vault.resolveAttachment(current.id, name, relativeToRoot(current.state.root, from));
        return { path: target.path ?? null, anchor: null, name, note: target.note };
      },
      backlinks(path) {
        if (!current.id) return Promise.resolve([]);
        return Vault.backlinks(current.id, path).catch(() => []);
      },
      outgoing(path, text) {
        if (!current.id) return Promise.resolve([]);
        return Vault.outgoing(current.id, path, text).catch(() => []);
      },
      unlinked(path) {
        if (!current.id) return Promise.resolve([]);
        return Vault.unlinked(current.id, path).catch(() => []);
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
      refresh() {
        refreshOf(current);
      },
      pauseRefresh() {
        current.paused = true;
        clearInterval(current.timer);
        current.timer = undefined;
      },
      resumeRefresh() {
        current.paused = false;
        if (current.disposed || current.timer !== undefined) return;
        current.timer = setInterval(() => refreshOf(current), 500);
      },
      dispose() {
        if (current.disposed) return;
        current.disposed = true;
        clearInterval(current.timer);
        clearTimeout(current.disposeTimer);
        if (current.id) void Vault.close(current.id);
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
  current.ready = indexOf(current, file, location.root);
  // A vault may be edited while it is read: names, aliases and links follow.
  current.timer = setInterval(() => refreshOf(current), 500);
  return current.state;
}

/** Types the app re-exports from the native module, for tests and the vault. */
export type { VaultAnchor, VaultBacklink, VaultEntry, VaultIndex, VaultMention, VaultSuggestion };
