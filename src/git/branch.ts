// A branch read from git objects. The tree comes from `git ls-tree` (in
// Rust), files from `git cat-file --batch` (also in Rust): nothing on disk is
// read or written for the branch's files, and a branch with 100,000 files is
// listed off the UI thread.

import { signal } from "nsh";
import path from "path";
import { GitRepo, Images } from "comonad-native";
import { relativeTo } from "../annotations/paths";
import { type FileContent, decodeText, READ_LIMIT } from "../files/file";
import { type FileSession, NO_SELECTION, type ImageZoom } from "../files/session";
import { findSession } from "../code/FindBar";
import { editorText, setUnsaved } from "../files/edit";
import type { Range } from "../annotations/model";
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
  /** Directories by absolute path, as the tree shows them. */
  dirs: Map<string, Listing>;
  /** Blob ids by relative path ("/" separated). */
  blobs: Map<string, string>;
  /** Blob sizes by relative path. */
  sizes: Map<string, number>;
  /** Every file, relative, in tree order. */
  files: string[];
  /** How many files the tree has. */
  count: number;
  /** How long listing it took, in milliseconds. */
  listMs: number;
}

/** Reads the tree of `rev` in `folder`, rooted at `root`. */
export async function readBranchTree(folder: string, root: string, rev: string): Promise<BranchTree> {
  const tree = await GitRepo.tree(folder, root, rev);
  const head = await GitRepo.head(folder, rev);
  const dirs = new Map<string, Listing>();
  const blobs = new Map<string, string>();
  const sizes = new Map<string, number>();
  const files: string[] = [];
  for (const dir of tree.dirs) {
    dirs.set(
      dir.path,
      {
        entries: dir.entries.map((e) => ({ path: e.path, name: e.name, isDirectory: e.isDir })),
        truncated: false,
      },
    );
    for (const e of dir.entries) {
      if (e.isDir) continue;
      const relative = relativeTo(root, e.path);
      if (relative === null) continue;
      files.push(relative);
      if (e.id) {
        blobs.set(relative, e.id);
        sizes.set(relative, e.size);
      }
    }
  }
  files.sort();
  return {
    folder,
    root,
    rev,
    sha: head.sha,
    short: head.short,
    dirs,
    blobs,
    sizes,
    files,
    count: tree.files,
    listMs: tree.listMs,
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

/** Reads blobs from a branch in batches: calls in the same turn share one `cat-file --batch`. */
export class BranchBlobs {
  private readonly folder: string;
  private readonly waiting = new Map<string, Promise<Uint8Array | null>>();
  private pending = new Map<string, (bytes: Uint8Array | null) => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private disposed = false;

  constructor(folder: string) {
    this.folder = folder;
  }

  /** The bytes of blob `id`; `null` when it cannot be read. */
  get(id: string): Promise<Uint8Array | null> {
    if (this.disposed) return Promise.resolve(null);
    const known = this.waiting.get(id);
    if (known) return known;
    const promise = new Promise<Uint8Array | null>((resolve) => {
      this.pending.set(id, resolve);
      this.timer ??= setTimeout(() => void this.flush(), 0);
    });
    this.waiting.set(id, promise);
    return promise;
  }

  private async flush(): Promise<void> {
    this.timer = undefined;
    const ids = [...this.pending.keys()];
    const resolvers = this.pending;
    this.pending = new Map();
    if (ids.length === 0) return;
    try {
      const objects = await GitRepo.blobs(this.folder, ids);
      const byId = new Map(objects.map((o) => [o.id, o]));
      for (const id of ids) {
        const object = byId.get(id);
        const bytes = object && object.data.length > 0 ? bytesOf(object.data) : null;
        resolvers.get(id)?.(bytes);
        this.waiting.set(id, Promise.resolve(bytes));
      }
    } catch {
      for (const id of ids) {
        resolvers.get(id)?.(null);
        this.waiting.set(id, Promise.resolve(null));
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
  id: string,
  size: number,
  blobs: BranchBlobs,
): Promise<FileContent> {
  try {
    const format = imageFormatOf(relative);
    if (format !== null && format !== "svg") {
      const image = await Images.gitBlob(folder, id, false);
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
    if (size > READ_LIMIT) return { kind: "tooLarge", size };
    const bytes = await blobs.get(id);
    if (bytes === null) return { kind: "error", message: `Cannot read ${relative}` };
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

/** The read-only files of a branch, for the code view, Quick Open and search. */
export class BranchFiles {
  readonly tree: BranchTree;
  readonly blobs: BranchBlobs;
  private readonly index: FileIndex;

  constructor(tree: BranchTree) {
    this.tree = tree;
    this.blobs = new BranchBlobs(tree.folder);
    this.index = fileIndex(tree.root, null);
    this.index.seed(tree.files);
  }

  /** The tree's listing of `dir`, when it has one. */
  listing(dir: string): Listing | undefined {
    return this.tree.dirs.get(dir);
  }

  /** The file list for Quick Open. */
  quickOpen(): FileIndex {
    return this.index;
  }

  /** The text of `relative`, `null` when it is not text or cannot be read. */
  async text(relative: string): Promise<string | null> {
    const id = this.tree.blobs.get(relative);
    if (!id) return null;
    const content = await readBranchFile(this.tree.folder, relative, id, this.tree.sizes.get(relative) ?? 0, this.blobs);
    return content.kind === "text" ? content.text : null;
  }

  /** The file's size, `null` when it cannot be read. */
  size(relative: string): number | null {
    return this.tree.sizes.get(relative) ?? null;
  }

  /** A session factory for the branch's files; each keeps its place while it is open. */
  sessions(): BranchSessions {
    return new BranchSessions(this);
  }

  dispose(): void {
    this.blobs.dispose();
  }
}

/** A read-only file of a branch. */
function branchSession(files: BranchFiles, file: string): FileSession {
  const relative = relativeTo(files.tree.root, file) ?? path.basename(file);
  const id = files.tree.blobs.get(relative);
  const content = signal<FileContent | null>(null);
  const mode = signal<"rendered" | "source">("rendered");
  const selection = signal<Range>(NO_SELECTION);
  const find = findSession();
  let top = 0;
  let zoom: ImageZoom = "fit";
  let closed = false;
  let loaded = false;

  const load = async () => {
    if (closed || !id) {
      if (!closed && !id) content.set({ kind: "error", message: `Cannot read ${relative}` });
      return false;
    }
    const next = await readBranchFile(files.tree.folder, relative, id, files.tree.sizes.get(relative) ?? 0, files.blobs);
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

/** What a search of the branch's files reads. */
export function branchSearchSource(files: BranchFiles) {
  return {
    git: null,
    files: async () => files.tree.files,
    read: (relative: string) => files.text(relative),
    size: async (relative: string) => files.size(relative),
    small: async (paths: readonly string[]) => paths.filter((p) => (files.size(p) ?? Infinity) <= 1_000_000),
  };
}
