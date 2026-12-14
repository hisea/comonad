// A branch read from git objects. The tree comes from `git ls-tree` (in
// Rust), files from `git cat-file --batch` (also in Rust): nothing on disk is
// read or written for the branch's files, and a branch with 100,000 files is
// listed off the UI thread.

import { signal, untracked } from "nsh";
import path from "path";
import { GitRepo, Images } from "comonad-native";
import { relativeTo } from "../annotations/paths";
import { type FileContent, decodeText, READ_LIMIT } from "../files/file";
import { type FileSession, NO_SELECTION, type ImageZoom } from "../files/session";
import { findSession } from "../code/FindBar";
import { editorText, setUnsaved } from "../files/edit";
import type { Range } from "../annotations/model";
import type { MarkdownMode } from "../code/CodeView";
import { imageFormatOf, mimeOf } from "../images/image";
import type { FileIndex } from "../search/fileIndex";
import { fileIndex } from "../search/fileIndex";
import type { Listing } from "../files/tree";
import { type Git, gitIn } from "../diff/git";

/** A branch's tree as the read-only view uses it. */
export interface BranchTree {
  /** The worktree the git commands run in. */
  folder: string;
  /** The absolute root the tree's paths are under. */
  root: string;
  /** The branch (or commit) read. */
  rev: string;
  /** The commit it pointed at when it was read. */
  sha: string;
  short: string;
  /** Every file, relative with "/" separators, in tree order. */
  files: string[];
  /** How many files the tree has. */
  count: number;
  /** How long listing the files took, in milliseconds. */
  listMs: number;
}

/** Reads the tree of `rev` in `folder`: its files, and what the branch points at now. */
export async function readBranchTree(folder: string, root: string, rev: string): Promise<BranchTree> {
  const started = Date.now();
  // Resolve the ref once, then read its tree at that commit: a branch that
  // moves while the view is open shows its new commits only after Refresh.
  const head = await GitRepo.head(folder, rev);
  const files = await GitRepo.files(folder, head.sha);
  return {
    folder,
    root,
    rev,
    sha: head.sha,
    short: head.short,
    files,
    count: files.length,
    listMs: Date.now() - started,
  };
}

function bytesOf(base64: string): Uint8Array {
  if (base64.length === 0) return new Uint8Array(0);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function hasBom(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
}

/** A blob read from git: its id and bytes. */
export interface BranchObject {
  id: string;
  bytes: Uint8Array;
}

/** Reads objects from a branch in batches: calls in the same turn share one `cat-file --batch`. */
export class BranchBlobs {
  private readonly folder: string;
  private readonly waiting = new Map<string, Promise<BranchObject | null>>();
  private pending = new Map<string, (object: BranchObject | null) => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private disposed = false;

  constructor(folder: string) {
    this.folder = folder;
  }

  /** The object `spec` names (a blob id or `<rev>:<path>`); `null` when it cannot be read. */
  object(spec: string): Promise<BranchObject | null> {
    if (this.disposed) return Promise.resolve(null);
    const known = this.waiting.get(spec);
    if (known) return known;
    const promise = new Promise<BranchObject | null>((resolve) => {
      this.pending.set(spec, resolve);
      this.timer ??= setTimeout(() => void this.flush(), 0);
    });
    this.waiting.set(spec, promise);
    return promise;
  }

  /** The bytes `spec` names; `null` when it cannot be read. */
  async get(spec: string): Promise<Uint8Array | null> {
    return (await this.object(spec))?.bytes ?? null;
  }

  private async flush(): Promise<void> {
    this.timer = undefined;
    const specs = [...this.pending.keys()];
    const resolvers = this.pending;
    this.pending = new Map();
    if (specs.length === 0) return;
    try {
      const objects = await GitRepo.blobs(this.folder, specs);
      for (let i = 0; i < specs.length; i++) {
        const spec = specs[i];
        const object = objects[i];
        const value = object?.found ? { id: object.id, bytes: bytesOf(object.data) } : null;
        resolvers.get(spec)?.(value);
        this.waiting.set(spec, Promise.resolve(value));
      }
    } catch {
      for (const spec of specs) {
        resolvers.get(spec)?.(null);
        this.waiting.set(spec, Promise.resolve(null));
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer !== undefined) clearTimeout(this.timer);
    for (const resolve of this.pending.values()) resolve(null);
    this.pending.clear();
  }
}

/** Reads a branch file as the code view shows it. */
export async function readBranchFile(
  folder: string,
  relative: string,
  rev: string,
  blobs: BranchBlobs,
): Promise<FileContent> {
  try {
    const spec = `${rev}:${relative}`;
    const format = imageFormatOf(relative);
    if (format !== null && format !== "svg") {
      const object = await blobs.object(spec);
      if (object === null) return { kind: "error", message: `Cannot read ${relative}` };
      const image = await Images.gitBlob(folder, object.id, false);
      if (image === null) return { kind: "error", message: `Cannot read ${relative}` };
      return {
        kind: "image",
        size: image.size,
        mtimeMs: 0,
        format: image.format,
        data: image.data,
        width: image.width,
        height: image.height,
      };
    }
    const bytes = await blobs.get(spec);
    if (bytes === null) return { kind: "error", message: `Cannot read ${relative}` };
    if (bytes.length > READ_LIMIT) return { kind: "tooLarge", size: bytes.length };
    const text = decodeText(bytes);
    if (text === null) return { kind: "binary" };
    return hasBom(bytes)
      ? { kind: "text", text, bom: true, size: bytes.length, mtimeMs: 0 }
      : { kind: "text", text, size: bytes.length, mtimeMs: 0 };
  } catch (e) {
    const err = e as { message?: string; code?: string };
    return { kind: "error", message: err.message ?? err.code ?? String(e) };
  }
}

/** How long after each of the first failed reads of a branch's note index it is read again. */
const NOTES_RETRY_MS = [200, 1000, 5000];
/** The delay after each later failed read, for as long as the branch view is open. */
const NOTES_SLOW_RETRY_MS = 10_000;

/** The read-only files of a branch, for the code view, Quick Open and search. */
export class BranchFiles {
  readonly tree: BranchTree;
  readonly blobs: BranchBlobs;
  private readonly index: FileIndex;
  private readonly fileSet: Set<string>;
  private readonly listings = new Map<string, Promise<Listing>>();

  constructor(tree: BranchTree) {
    this.tree = tree;
    this.blobs = new BranchBlobs(tree.folder);
    this.index = fileIndex(tree.root, null);
    this.index.seed(tree.files);
    this.fileSet = new Set(tree.files);
  }

  private readonly notes = signal<number | null>(null);
  private readingNotes = false;
  private disposed = false;
  private readonly failedReads = signal(0);
  private retry: ReturnType<typeof setTimeout> | undefined;

  /**
   * Whether the names and aliases of the branch's notes have been indexed
   * (reactive). The first call starts indexing them, off the UI thread; a
   * failed read changes what was read, so that whoever asked asks again.
   */
  notesRead(): boolean {
    this.failedReads();
    if (!this.readingNotes && !this.disposed) {
      this.readingNotes = true;
      // Unindexed, links by name alone or by alias stay unlisted.
      GitRepo.readNotes(this.tree.folder, this.tree.sha).then(
        (id) => (this.disposed ? GitRepo.releaseNotes(id) : this.notes.set(id)),
        () => this.notesFailed(),
      );
    }
    return this.notes() !== null;
  }

  private notesFailed(): void {
    if (this.disposed) return;
    const failed = untracked(this.failedReads);
    this.retry = setTimeout(() => {
      this.readingNotes = false;
      this.failedReads.set(failed + 1);
    }, NOTES_RETRY_MS[failed] ?? NOTES_SLOW_RETRY_MS);
  }

  /** The first Markdown file named `name` (no suffix), relative to the root. */
  noteNamed(name: string): string | null {
    const id = untracked(this.notes);
    return id === null ? null : (GitRepo.noteNamed(id, name) ?? null);
  }

  /** The note with the alias `name`, the one in `folder` first, relative to the root. */
  aliasNamed(name: string, folder: string): string | null {
    const id = untracked(this.notes);
    return id === null ? null : (GitRepo.aliasNamed(id, name, folder) ?? null);
  }

  /** Whether the branch has `relative`. */
  has(relative: string): boolean {
    return this.fileSet.has(relative);
  }

  /** The entries of `dir`, read from git the first time it is shown. */
  listing(dir: string): Promise<Listing> {
    const known = this.listings.get(dir);
    if (known) return known;
    let relative = relativeTo(this.tree.root, dir);
    if (relative === null && dir.replace(/\/+$/, "") === this.tree.root.replace(/\/+$/, "")) relative = "";
    const read = (async (): Promise<Listing> => {
      if (relative === null) return { entries: [], truncated: false };
      const entries = await GitRepo.listDir(this.tree.folder, this.tree.sha, relative);
      return {
        entries: entries.map((e) => ({ path: path.join(dir, e.name), name: e.name, isDirectory: e.isDir })),
        truncated: false,
      };
    })();
    this.listings.set(dir, read);
    return read;
  }

  /** The file list for Quick Open. */
  quickOpen(): FileIndex {
    return this.index;
  }

  /** Reads `relative` as the code view shows it. */
  read(relative: string): Promise<FileContent> {
    return readBranchFile(this.tree.folder, relative, this.tree.sha, this.blobs);
  }

  /** The text of `relative`, `null` when it is not text or cannot be read. */
  async text(relative: string): Promise<string | null> {
    const content = await this.read(relative);
    return content.kind === "text" ? content.text : null;
  }

  /** The file's size is not read until its bytes are; search treats its files as small. */
  size(relative: string): number | null {
    return this.has(relative) ? 0 : null;
  }

  /** A session factory for the branch's files; each keeps its place while it is open. */
  sessions(): BranchSessions {
    return new BranchSessions(this);
  }

  dispose(): void {
    this.disposed = true;
    clearTimeout(this.retry);
    const id = untracked(this.notes);
    if (id !== null) GitRepo.releaseNotes(id);
    this.notes.set(null);
    this.blobs.dispose();
  }
}

/** A read-only file of a branch. */
function branchSession(files: BranchFiles, file: string): FileSession {
  const relative = relativeTo(files.tree.root, file) ?? path.basename(file);
  const content = signal<FileContent | null>(null);
  // An SVG is shown as its source: the image element reads files from the
  // disk, which a branch's file is not.
  const mode = signal<MarkdownMode>(imageFormatOf(relative) === "svg" ? "source" : "rendered");
  const selection = signal<Range>(NO_SELECTION);
  const find = findSession();
  let top = 0;
  let zoom: ImageZoom = "fit";
  let closed = false;
  let loaded = false;

  const load = async () => {
    if (closed) return false;
    if (!files.has(relative)) {
      content.set({ kind: "error", message: `Cannot read ${relative}` });
      return false;
    }
    const next = await files.read(relative);
    if (closed) return false;
    content.set(next);
    return next.kind === "text";
  };
  void load();

  const open = {
    path: file,
    state: (): "inStep" => "inStep",
    content: () => content(),
    text: () => {
      const c = content();
      return c?.kind === "text" ? c.text : null;
    },
    changedLines: () => [],
    check: async () => {
      if (!loaded) loaded = true;
      else if (!closed && content() === null) await load();
    },
    save: async () => ({ kind: "conflict" as const }),
    recreate: async () => ({ kind: "conflict" as const }),
    create: async () => ({ kind: "conflict" as const }),
    missing: () => false,
    relocate: () => {},
    close: () => {
      closed = true;
    },
  };

  // Nothing can be edited, so no file is ever unsaved.
  void setUnsaved(file, null);

  return {
    file,
    open,
    buffer: () => null,
    value: () => editorText(open.text() ?? ""),
    beginGroup: () => {},
    endGroup: () => {},
    text: () => open.text() ?? "",
    unsaved: () => false,
    state: () => "inStep",
    conflict: () => false,
    gone: () => false,
    notice: () => null,
    canEdit: () => false,
    editable: () => false,
    setEditable: () => {},
    mode: () => mode(),
    setMode: (next) => mode.set(next),
    selection: () => selection(),
    setSelection: (next) => selection.set(next),
    topLine: () => top,
    setTopLine: (line) => (top = Math.max(0, line)),
    imageZoom: () => zoom,
    setImageZoom: (next) => (zoom = next),
    find,
    edit: () => {},
    startWith: () => {},
    undo: () => false,
    redo: () => false,
    save: async () => false,
    write: async () => false,
    discard: () => {},
    relocate() {},
    dispose() {
      open.close();
      find.close();
    },
  };
}

/** The sessions of one branch view. */
export class BranchSessions {
  private readonly files: BranchFiles;
  private readonly map = new Map<string, FileSession>();

  constructor(files: BranchFiles) {
    this.files = files;
  }

  open(file: string): FileSession {
    let session = this.map.get(file);
    if (!session) {
      session = branchSession(this.files, file);
      this.map.set(file, session);
    }
    return session;
  }

  get(file: string): FileSession | null {
    return this.map.get(file) ?? null;
  }

  unsaved(): FileSession[] {
    return [];
  }

  dispose(): void {
    for (const session of this.map.values()) session.dispose();
    this.map.clear();
  }
}

/** The changes between two revisions of a branch, root paths. */
export async function compareRevisions(folder: string, from: string, to: string): Promise<{ path: string; kind: string; from: string }[]> {
  const changes = await GitRepo.compare(folder, from, to);
  return changes.map((c) => ({ path: c.path, kind: c.kind, from: c.from }));
}

/** The merge base of `branch` and `against`, or `null` when they share none. */
export async function mergeBase(folder: string, branch: string, against: string): Promise<string | null> {
  return (await GitRepo.mergeBase(folder, branch, against)) ?? null;
}

/** A `Git` for the branch folder, for the places that still run git there. */
export function branchGit(folder: string): Git {
  return gitIn(folder);
}

/** What a search of the branch's files reads: `git grep` in the branch's tree, off the UI thread. */
export function branchSearchSource(files: BranchFiles) {
  const base = gitIn(files.tree.folder);
  // Search asks for the working tree; the branch's tree is named as the
  // revision git grep takes, and its working-tree-only options are dropped.
  const rewrite = (args: readonly string[]): string[] => {
    if (args[0] !== "grep") return [...args];
    const out = args.filter((a) => a !== "--untracked" && a !== "--exclude-standard");
    const at = out.indexOf("--");
    out.splice(at < 0 ? out.length : at, 0, files.tree.sha);
    return out;
  };
  const git = (async (args: readonly string[]) => base(rewrite(args))) as Git;
  git.stream = (args, handlers) => base.stream!(rewrite(args), handlers);
  return {
    git,
    files: async () => files.tree.files,
    read: (relative: string) => files.text(relative),
    size: async (relative: string) => files.size(relative),
    small: async (paths: readonly string[]) => paths,
  };
}
