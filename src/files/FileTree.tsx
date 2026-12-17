import { cleanup, colorScheme, computed, effect, keymap, platform, reduceMotion, signal, Text, untracked, View } from "nsh";
import { Input, Tree, type TreeEntry, type TreeItem, type TreeRef } from "nsh/base";
import type { InputRef, ViewRef } from "nsh";
import { Menu, type MenuItem } from "nsh/desktop";
import fs from "fs/promises";
import path from "path";
import type { ChangeKind } from "../diff/changes";
import { KIND_MARK } from "../diff/ChangesPanel";
import { FileIcon } from "./FileIcon";
import { setTreeHasFocus, treeHasFocus } from "./treeFocus";
import { settingsOpen } from "../app/settings";
import { editorHasFocus, setEditorFocus } from "../editor/target";
import { Icon, iconSize } from "../app/Icon";
import { STATE_CLASS, STATE_DOT_CLASS } from "./fileState";
import {
  copyName,
  isAtOrUnder,
  nameProblem,
  pathForName,
  stemLength,
} from "./operations";
import { type Listing, listDirectory, READDIR_LIMIT, RECENT_MS, RECENT_STAT_LIMIT, refreshTree, finishTree, sameListing, withoutVaultConfig } from "./tree";
import { chainFrom, PROBE_LIMIT } from "./compact";
import { cachedTree, rememberTree } from "../app/folderCache";
import { NUL } from "../app/nulChar";

/** The id of the note under a directory whose list `readdir` cut. */
const CUT = `${NUL}cut`;
/** The id of the inline row a New File or New Folder is being named in. */
const NEW = `${NUL}new:`;
/** The temporary id of the row being renamed, so the tree makes the row again with its input. */
const RENAME = `${NUL}rename:`;
/** How far the pointer moves before a press in the tree becomes a drag. */
const DRAG_THRESHOLD = 4;
/** How long the pointer rests on a folder while dragging before it opens. */
const AUTO_EXPAND_MS = 600;

/** A request from a palette command to name something inline in the tree (`n` tells two asks apart). */
export interface TreeRequest {
  kind: "new-file" | "new-folder" | "rename";
  n: number;
  /** The folder a new entry goes in. */
  dir?: string;
  /** The file or folder to rename. */
  path?: string;
}

interface Editing {
  kind: "new-file" | "new-folder" | "rename";
  /** The folder the input is in: the new entry's folder, or the old entry's. */
  dir: string;
  /** The old path, for a rename. */
  path?: string;
  value: string;
  error: string | null;
}

function without<V>(map: ReadonlyMap<string, V>, key: string): Map<string, V> {
  const next = new Map(map);
  next.delete(key);
  return next;
}

function sameSet(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  return a.size === b.size && [...a].every((x) => b.has(x));
}

function stemSelection(editing: Editing): number {
  return editing.kind === "rename" ? stemLength(path.basename(editing.path ?? editing.value)) : editing.value.length;
}

/** How often the tree reads its open folders again, in milliseconds. */
const REFRESH_MS = 1500;

let nextWatcher = 0;

/**
 * The open folder's tree in the sidebar. A folder's children are read when it
 * is expanded, and the open folders are read again every `REFRESH_MS`, so the
 * tree follows the disk; files changed in the last minute are marked.
 * Selecting a file reports it with `onOpen`; when that resolves `false` (the
 * file was not opened), the open file is selected again. The files in
 * `annotated` (absolute paths) are marked, so are those in `changed` with how
 * git sees them, a folder in `changedFolders` that holds one is colored too,
 * `unsaved`, the files with unsaved changes, and `conflict`, those whose
 * unsaved changes conflict with the disk; `current`, the open file, is selected. `reveal` asks to expand the folders around a file and
 * select it (`n` tells two asks for the same file apart).
 *
 * The tree also names and moves files: its context menu (the secondary button
 * and the menu key), VS Code's explorer keys, inline names that refuse a bad
 * or taken one with the reason, and a drag onto a folder (which highlights and
 * opens on a rest). The operations themselves are the app's, below in
 * `App.tsx`; this component asks for them and says where the entry goes.
 */
export function FileTree(props: {
  root: string;
  onOpen: (file: string) => void | Promise<boolean>;
  annotated?: ReadonlySet<string>;
  unsaved?: ReadonlySet<string>;
  conflict?: ReadonlySet<string>;
  changed?: ReadonlyMap<string, ChangeKind>;
  changedFolders?: ReadonlySet<string>;
  current?: string | null;
  reveal?: { file: string; n: number } | null;
  /** A directory was read (again), for the Quick Open file list. */
  onListing?: (dir: string, listing: Listing) => void;
  /** How a directory is read; the disk by default (a branch's tree is read from git objects). */
  list?: (dir: string) => Promise<Listing>;
  /** Whether the tree follows the disk (default true; a branch's tree cannot move). */
  watch?: boolean;
  /** The window whose code view focus keeps the explorer keys quiet. */
  scope?: string;
  /** A palette command's ask to name a new entry or rename one. */
  request?: TreeRequest | null;
  /** Counts the app's file operations, so the tree reads the disk again at once. */
  revision?: number;
  /** The root's entries are shown: from the folder's last visit, or from the disk. */
  onReady?: () => void;
  onCreateFile?: (file: string) => Promise<string | null>;
  onCreateFolder?: (folder: string) => Promise<string | null>;
  onRename?: (from: string, to: string) => Promise<string | null>;
  onMove?: (from: string, to: string) => Promise<string | null>;
  onDuplicate?: (from: string, to: string) => Promise<string | null>;
  onDelete?: (target: string) => Promise<{ error: string | null; cancelled?: boolean }>;
  onUndo?: () => Promise<string | null>;
  onCopyPath?: (target: string, relative: boolean) => void;
  onReveal?: (target: string) => void;
}) {
  // What this folder's tree showed the last time it was open comes back at
  // once; the poll below replaces it with what the disk says, so a switch
  // back to a worktree never waits for a directory read. A branch's tree is
  // read from git objects, and is not kept between visits.
  const kept = props.watch === false ? undefined : cachedTree(props.root);
  const listings = signal<ReadonlyMap<string, Listing>>(new Map(kept?.listings));
  const failed = signal<ReadonlyMap<string, string>>(new Map());
  const expanded = signal<string[]>([...(kept?.expanded ?? [])]);
  const selected = signal<string | null>(null);
  const recent = signal<ReadonlySet<string>>(new Set());
  const editing = signal<Editing | null>(null);
  const dropTarget = signal<string | null>(null);
  const dragging = signal(false);
  const notice = signal<string | null>(null);
  const rows = new Map<string, { ref: ViewRef; folder: boolean }>();
  let tree: TreeRef | null = null;
  const folders = new Set<string>();
  /** The folders read to see whether rows join, and those a joined row goes through. */
  const probed = new Set<string>();
  const reading = new Set<string>();
  const watcher = `tree-${Date.now()}-${nextWatcher++}`;
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;
  let hoverTimer: ReturnType<typeof setTimeout> | undefined;
  let rowContextAt = 0;
  cleanup(() => {
    clearTimeout(noticeTimer);
    clearTimeout(hoverTimer);
  });

  const tell = (text: string) => {
    clearTimeout(noticeTimer);
    notice.set(text);
    noticeTimer = setTimeout(() => notice.set(null), 5000);
  };

  // A file opened from elsewhere (the annotations panel) is selected here too.
  effect(() => {
    const current = props.current;
    if (current) untracked(() => selected() !== current && selected.set(current));
  });

  /** Reads `dir` (again), keeping its listing when nothing in it changed. */
  const load = async (dir: string) => {
    try {
      const read = props.list ? await props.list(dir) : await listDirectory(dir);
      const listing = withoutVaultConfig(props.root, dir, read);
      for (const e of listing.entries) if (e.isDirectory) folders.add(e.path);
      const known = listings().get(dir);
      if (!known || !sameListing(known, listing)) {
        listings.update((m) => new Map(m).set(dir, listing));
        props.onListing?.(dir, listing);
      }
      if (failed().has(dir)) failed.update((m) => without(m, dir));
    } catch (e) {
      const err = e as { code?: string; message?: string };
      if (err.code === "ENOENT" || err.code === "ENOTDIR") {
        // Gone: its parent's listing drops it.
        if (listings().has(dir)) listings.update((m) => without(m, dir));
        return;
      }
      failed.update((m) => new Map(m).set(dir, err.code ?? err.message ?? String(e)));
    }
  };

  // Reads ahead the folders in each open one, to join those that hold one folder
  // only. A folder that was expanded before it joined its child passes that on.
  effect(() => {
    const map = listings();
    const open = new Set(expanded());
    untracked(() => {
      probed.clear();
      const joined = new Map<string, string>();
      for (const [dir, listing] of map) {
        if (dir === props.root || !open.has(dir)) continue;
        let left = PROBE_LIMIT;
        for (const entry of listing.entries) {
          if (!entry.isDirectory || left-- <= 0) continue;
          const chain = chainFrom(entry.path, entry.name, map);
          for (const d of [...chain.through, chain.path]) probed.add(d);
          if (!map.has(chain.path) && !failed().has(chain.path) && !reading.has(chain.path)) {
            reading.add(chain.path);
            void load(chain.path).finally(() => reading.delete(chain.path));
          }
          for (const d of chain.through) if (open.has(d)) joined.set(d, chain.path);
        }
      }
      if (joined.size > 0) {
        expanded.update((current) => [...new Set(current.map((d) => joined.get(d) ?? d))]);
      }
    });
  });

  /** Reads the root and the expanded folders again, and which of their files changed lately. */
  const refresh = async () => {
    const open = new Set(expanded());
    const dirs = [props.root, ...[...listings().keys()].filter((d) => open.has(d) || probed.has(d))];
    // The directory reads, the listing comparisons and the mtime checks run in
    // Rust: an idle tree only takes back what changed.
    const update = await refreshTree(watcher, dirs, READDIR_LIMIT, Date.now(), RECENT_MS, RECENT_STAT_LIMIT);
    for (const d of update.listings) {
      if (d.missing) {
        if (listings().has(d.dir)) listings.update((m) => without(m, d.dir));
        continue;
      }
      if (d.error !== "") {
        failed.update((m) => new Map(m).set(d.dir, d.error));
        continue;
      }
      const listing = withoutVaultConfig(props.root, d.dir, { entries: [...d.entries], truncated: d.truncated });
      for (const e of listing.entries) if (e.isDirectory) folders.add(e.path);
      const known = listings().get(d.dir);
      if (!known || !sameListing(known, listing)) {
        listings.update((m) => new Map(m).set(d.dir, listing));
        props.onListing?.(d.dir, listing);
      }
      if (failed().has(d.dir)) failed.update((m) => without(m, d.dir));
    }
    if (update.recentChanged && !sameSet(new Set(update.recent), recent())) recent.set(new Set(update.recent));
  };

  let stopped = props.watch === false;
  let timer: number | undefined;
  const loop = async () => {
    await refresh().catch((e) => console.warn("tree refresh", e));
    if (!stopped) timer = setTimeout(loop, REFRESH_MS);
  };
  if (stopped) void load(props.root).catch((e) => console.warn("tree load", e));
  else void loop();
  if (props.watch !== false) {
    effect(() => {
      rememberTree(props.root, { expanded: expanded(), listings: listings() });
    });
  }
  let ready = false;
  effect(() => {
    if (ready || !listings().has(props.root)) return;
    ready = true;
    // The listener's step, not this effect's to follow.
    untracked(() => props.onReady?.());
  });
  cleanup(() => {
    stopped = true;
    if (timer !== undefined) clearTimeout(timer);
    finishTree(watcher);
  });

  // An operation elsewhere (a palette command) reads the disk again now.
  let lastRevision = props.revision ?? 0;
  effect(() => {
    const revision = props.revision ?? 0;
    if (revision === lastRevision) return;
    lastRevision = revision;
    untracked(() => {
      if (stopped) {
        for (const dir of listings().keys()) void load(dir);
      } else {
        void refresh().catch((e) => console.warn("tree refresh", e));
      }
    });
  });

  /** Expands the folders above `file` and reads them, then selects it. */
  const expandAround = (file: string, select = true) => {
    const root = props.root.endsWith(path.sep) ? props.root : props.root + path.sep;
    const dirs: string[] = [];
    let dir = path.dirname(file);
    while (dir === props.root || dir.startsWith(root)) {
      dirs.unshift(dir);
      if (dir === props.root) break;
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
    if (dirs.length > 0) {
      expanded.update((current) => [...new Set([...current, ...dirs])]);
      for (const d of dirs) void load(d);
    }
    if (select) selected.set(file);
  };

  // "Reveal open file in tree": the folders above it open, and it is selected.
  let revealedN = -1;
  effect(() => {
    const r = props.reveal;
    if (!r || r.n === revealedN) return;
    revealedN = r.n;
    // A request's handling, not a value this effect keeps.
    untracked(() => expandAround(r.file));
  });

  const beginNew = (dir: string, kind: "new-file" | "new-folder") => {
    if (props.watch === false) return;
    const parent = dir === props.root || folders.has(dir) ? dir : path.dirname(dir);
    if (parent !== props.root && !expanded().includes(parent)) {
      expanded.update((current) => [...new Set([...current, parent])]);
    }
    void load(parent);
    editing.set({ kind, dir: parent, value: "", error: null });
  };

  const beginRename = (target: string) => {
    if (props.watch === false) return;
    expandAround(target, false);
    selected.set(target);
    editing.set({
      kind: "rename",
      dir: path.dirname(target),
      path: target,
      value: path.basename(target),
      error: null,
    });
  };

  const cancelEditing = () => {
    editing.set(null);
    tree?.focus();
    setTreeHasFocus(scope(), true);
  };

  const targetOf = (editing: Editing): string =>
    editing.kind === "rename"
      ? path.join(editing.dir, editing.value)
      : pathForName(editing.dir, editing.value);

  const submitEditing = async () => {
    const current = untracked(editing);
    if (!current) return;
    const value = current.value;
    const nested = current.kind !== "rename";
    const problem = nameProblem(value, { nested });
    if (problem) {
      editing.update((e) => (e ? { ...e, error: problem } : e));
      return;
    }
    const target = targetOf(current);
    if (current.kind === "rename" && current.path === target) {
      cancelEditing();
      return;
    }
    let exists = false;
    try {
      await fs.lstat(target);
      exists = true;
    } catch {
      exists = false;
    }
    if (exists) {
      const caseOnly =
        current.kind === "rename" &&
        current.path !== undefined &&
        current.path.toLowerCase() === target.toLowerCase();
      if (!caseOnly) {
        editing.update((e) => (e ? { ...e, error: "A file or folder with this name already exists." } : e));
        return;
      }
    }
    const error =
      current.kind === "rename"
        ? await props.onRename?.(current.path!, target)
        : current.kind === "new-file"
          ? await props.onCreateFile?.(target)
          : await props.onCreateFolder?.(target);
    if (error) {
      editing.update((e) => (e ? { ...e, error } : e));
      return;
    }
    editing.set(null);
    selected.set(target);
    if (current.kind !== "rename") expandAround(target, false);
  };

  const duplicate = async (item: TreeEntry) => {
    const dir = path.dirname(item.id);
    const taken = new Set(listings().get(dir)?.entries.map((e) => e.name) ?? []);
    const name = copyName(path.basename(item.id), item.folder, taken);
    const target = path.join(dir, name);
    const error = await props.onDuplicate?.(item.id, target);
    if (error) {
      tell(error);
      return;
    }
    selected.set(target);
    tell(`Duplicated as ${name}`);
  };

  const remove = async (item: TreeEntry) => {
    const result = await props.onDelete?.(item.id);
    if (!result || result.cancelled) return;
    if (result.error) {
      tell(result.error);
      return;
    }
    selected.set(path.dirname(item.id));
  };

  const undo = async () => {
    const message = await props.onUndo?.();
    if (message) tell(message);
  };

  const fileManager = () =>
    platform.os === "macos" ? "Finder" : platform.os === "windows" ? "Explorer" : "file manager";

  const menuItems = (item: TreeEntry | null): MenuItem[] => {
    const folder = item ? (item.folder ? item.id : path.dirname(item.id)) : props.root;
    const target = item?.id ?? props.root;
    const items: MenuItem[] = [
      { label: "New File", onSelect: () => beginNew(folder, "new-file") },
      { label: "New Folder", onSelect: () => beginNew(folder, "new-folder") },
    ];
    if (item) {
      items.push(
        { type: "separator" },
        { label: "Rename", onSelect: () => beginRename(item.id) },
        { label: "Duplicate", onSelect: () => void duplicate(item) },
        { label: "Delete", onSelect: () => void remove(item) },
      );
    }
    items.push(
      { type: "separator" },
      { label: "Copy Path", onSelect: () => props.onCopyPath?.(target, false) },
    );
    if (item) items.push({ label: "Copy Relative Path", onSelect: () => props.onCopyPath?.(item.id, true) });
    if (item) {
      items.push(
        { type: "separator" },
        { label: `Reveal in ${fileManager()}`, onSelect: () => props.onReveal?.(item.id) },
      );
    }
    return items;
  };

  const openMenu = (item: TreeEntry | null, at?: { x: number; y: number }) => {
    if (props.watch === false) return;
    selected.set(item?.id ?? null);
    void Menu.popup(menuItems(item), at);
  };

  const selectedItem = (): TreeEntry | null => {
    const id = selected();
    const real = id?.startsWith(RENAME) ? id.slice(RENAME.length) : id;
    if (!real || real === props.root || real.startsWith(NEW)) return null;
    return { id: real, label: path.basename(real), depth: 0, folder: folders.has(real), disabled: false };
  };

  /** Whether the explorer keys are the tree's now: it has the focus and no other view has taken it. */
  const scope = () => props.scope ?? "main";
  const treeKeysActive = (): boolean => {
    const tree = treeHasFocus(scope());
    const settings = settingsOpen();
    const editor = editorHasFocus(props.scope ?? "main");
    const busy = editing() !== null;
    return tree && !settings && !editor && !busy && props.watch !== false;
  };

  const beginNewSelected = (kind: "new-file" | "new-folder") => {
    const id = selected();
    const folder = id && folders.has(id) ? id : id ? path.dirname(id) : props.root;
    beginNew(folder, kind);
  };

  const beginRenameSelected = () => {
    if (!treeKeysActive()) return;
    const id = selected();
    if (id && id !== props.root && !id.startsWith(NEW)) beginRename(id);
  };

  const deleteSelected = () => {
    if (!treeKeysActive()) return;
    const item = selectedItem();
    if (item) void remove(item);
  };

  // Another view taking the keyboard focus ends the tree's explorer keys,
  // even before its own focus events reach the wrapper.
  effect(() => {
    if (editorHasFocus(props.scope ?? "main") || settingsOpen()) setTreeHasFocus(scope(), false);
  });

  // The keys of VS Code's explorer. A focused editor or input keeps its own
  // (when: "notEditing"); overFocused puts Return, F2 and Delete before the
  // tree's own Return action.
  // There is no `onAction` on the tree: with these bound, it reports only a
  // double press, which opens a file and renames nothing.
  effect(() => {
    if (!treeKeysActive()) return;
    return keymap.bind(
      {
        f2: () => {
          if (platform.os !== "macos") beginRenameSelected();
        },
        enter: () => {
          const id = selected();
          if (platform.os === "macos" && id && !folders.has(id) && !id.endsWith(CUT) && !id.startsWith(NEW) && !id.startsWith(RENAME)) {
            beginRenameSelected();
          }
        },
        delete: () => {
          if (platform.os !== "macos") deleteSelected();
        },
        "mod+backspace": () => {
          if (platform.os === "macos") deleteSelected();
        },
        // Some keyboards and layouts report the Mac's delete key as Delete.
        "mod+delete": () => {
          if (platform.os === "macos") deleteSelected();
        },
        "shift+f10": () => openMenu(selectedItem()),
      },
      { when: "notEditing", overFocused: true },
    );
  });

  // The tree owns mod+z while it has the focus; a file view leaves it alone then.
  effect(() => {
    if (!treeKeysActive()) return;
    return keymap.bind("mod+z", () => void undo(), { when: "notEditing", overFocused: true });
  });

  // Escape leaves a name without making anything.
  effect(() => {
    if (!editing()) return;
    return keymap.bind("escape", cancelEditing, { when: "always", overFocused: true });
  });

  // A palette command asks for a name here.
  let handledRequest = -1;
  effect(() => {
    const request = props.request;
    if (!request || request.n === handledRequest) return;
    handledRequest = request.n;
    // Handled as the command that asked would.
    untracked(() => {
      if (request.kind === "rename" && request.path) beginRename(request.path);
      else if (request.kind === "new-file" || request.kind === "new-folder") {
        beginNew(request.dir ?? props.root, request.kind);
      }
    });
  });

  const newHere = (dir: string): Editing | null => {
    const current = editing();
    return current && current.kind !== "rename" && current.dir === dir ? current : null;
  };

  /** A name is being typed for `dir`, or for something new in it: it needs its own row. */
  const namedNow = (dir: string): boolean => {
    const current = editing();
    return !!current && (current.kind === "rename" ? current.path === dir : current.dir === dir);
  };

  const childrenOf = (dir: string): TreeItem[] | undefined => {
    const error = failed().get(dir);
    if (error) return [{ id: dir + CUT, label: `Cannot read this folder: ${error}`, disabled: true }];
    const listing = listings().get(dir);
    const fresh = newHere(dir);
    if (!listing && !fresh) return undefined;
    const renaming = editing()?.kind === "rename" ? editing()!.path : null;
    const items: TreeItem[] = (listing?.entries ?? []).map((e) => {
      const id = renaming === e.path ? RENAME + e.path : e.path;
      if (!e.isDirectory) return { id, label: e.name };
      const chain =
        dir === props.root ? { path: e.path, label: e.name } : chainFrom(e.path, e.name, listings(), namedNow);
      return {
        id: renaming === chain.path ? RENAME + chain.path : chain.path,
        label: chain.label,
        children: childrenOf(chain.path),
        expandable: true,
      };
    });
    if (fresh) {
      items.unshift({
        id: NEW + dir,
        label: fresh.kind === "new-file" ? "New File" : "New Folder",
      });
    }
    if (listing?.truncated) {
      items.push({
        id: dir + CUT,
        label: `List cut: only the first ${READDIR_LIMIT.toLocaleString("en-US")} entries are shown`,
        disabled: true,
      });
    }
    return items;
  };

  const items = computed(() => childrenOf(props.root) ?? []);

  const changeKind = (item: TreeEntry): ChangeKind | undefined =>
    item.folder ? undefined : props.changed?.get(item.id.normalize("NFC"));
  const folderChanged = (item: TreeEntry): boolean =>
    item.folder && (props.changedFolders?.has(item.id.normalize("NFC")) ?? false);
  const nameClass = (item: TreeEntry): string => {
    if (item.disabled) return "line-clamp-1 text-(length:--text-sm) leading-[1.4286] italic text-muted-foreground";
    // Names keep their ink: the marks at the row's end say what changed.
    return "line-clamp-1 text-(length:--text-sm) leading-[1.4286] text-foreground group-selected:font-medium group-selected:text-accent-foreground";
  };

  const inputRef = (ref: InputRef) => {
    if (!ref) return;
    setTimeout(() => {
      const current = untracked(editing);
      ref.focus();
      if (current?.kind === "rename") ref.setSelection(0, stemSelection(current));
    }, 0);
  };

  const nameInput = (current: Editing) => (
    <View class="min-w-0 flex-1 gap-0.5">
      <Input
        testID="tree-name-input"
        accessibilityLabel={current.kind === "rename" ? "New name" : current.kind === "new-file" ? "New file name" : "New folder name"}
        class="w-full rounded-sm border border-input bg-background px-1 py-0 text-(length:--text-sm) leading-[1.4286] text-foreground"
        value={current.value}
        placeholder={current.kind === "rename" ? undefined : current.kind === "new-file" ? "New File" : "New Folder"}
        autoFocus
        autoCapitalize="none"
        autoCorrect={false}
        selectTextOnFocus={current.kind !== "rename"}
        ref={inputRef}
        onChange={(e) =>
          editing.update((old) => (old ? { ...old, value: e.value, error: null } : old))
        }
        onSubmit={() => void submitEditing()}
      />
      <If when={current.error}>
        {(reason) => (
          <Text testID="tree-name-error" class="text-(length:--text-xs) leading-[1.3333] text-red-700 dark:text-red-300">
            {reason()}
          </Text>
        )}
      </If>
    </View>
  );

  /** The fill over the row a drag would land on; it follows the drop target by itself. */
  function DropHighlight(props: { id: string }) {
    return (
      <If when={dropTarget() === props.id}>
        <View testID="drop-target" class="absolute inset-0 rounded-sm bg-accent/40 ring-1 ring-primary" />
      </If>
    );
  }

  const renderItem = (item: TreeEntry) => {
    const current = editing();
    const id = item.id.startsWith(RENAME) ? item.id.slice(RENAME.length) : item.id;
    const isNew = current !== null && current.kind !== "rename" && item.id === NEW + current.dir;
    const renaming = current !== null && current.kind === "rename" && current.path === id;
    return (
      <View
        testID={`tree-row:${item.label}`}
        class="relative h-[26px] flex-row items-center gap-1.5 py-0 pr-2"
        style={{ paddingLeft: item.depth * 18 }}
        ref={(ref) => {
          if (ref) rows.set(id, { ref, folder: item.folder });
          else rows.delete(id);
        }}
        // The raw touch, not `onPressDown`: on a real host a row that hears
        // presses takes them from the Tree, which then never selects (and so
        // never opens) the file. A touch is only heard, never claimed.
        onTouchStart={(e) => {
          if (id.endsWith(CUT) || id.startsWith(NEW) || props.watch === false) return;
          // A press makes the tree the place the explorer keys act on.
          tree?.focus();
          setEditorFocus(scope(), false);
          setTreeHasFocus(scope(), true);
          drag = { item: { ...item, id }, start: { x: e.pageX, y: e.pageY } };
          dragging.set(false);
          dropTarget.set(null);
        }}
        onMouseMove={(e) => {
          // A press on the row can become a drag even when the row did not
          // hear the press itself: the pointer is over it with its button down.
          if (drag || e.pressedButton !== "left" || props.watch === false) return;
          if (id.endsWith(CUT) || id.startsWith(NEW)) return;
          drag = { item: { ...item, id }, start: e.pagePosition };
          dragging.set(false);
          dropTarget.set(null);
        }}
        onMouseEnter={() => {
          if (!drag || !dragging()) return;
          hoverOver(id, item.folder);
        }}
        onContextMenu={(e) => {
          tree?.focus();
          setEditorFocus(scope(), false);
          setTreeHasFocus(scope(), true);
          rowContextAt = Date.now();
          openMenu({ ...item, id }, e.pagePosition);
        }}
      >
        <View class="w-3 items-center justify-center">
          <If when={item.folder}>
            <Icon name="chevron-right" size={iconSize() * 0.75} class="group-aria-expanded:rotate-90" />
          </If>
        </View>
        <If when={!id.endsWith(CUT)}>
          <FileIcon
            testID={`icon:${item.label}`}
            name={isNew ? (current?.value || item.label) : item.label.slice(item.label.lastIndexOf("/") + 1)}
            folder={item.folder}
            open={() => item.folder && expanded().includes(id)}
          />
        </If>
        <If
          when={isNew || renaming}
          else={
            <Text testID={`name:${item.label}`} class={nameClass({ ...item, id })} style={{ flexGrow: 1, flexShrink: 1, minWidth: 0 }}>
              {item.label}
            </Text>
          }
        >
          {() => (current ? nameInput(current) : <View class="flex-1" />)}
        </If>
        <View class="flex-none flex-row items-center justify-end gap-1.5">
          <If when={!isNew && !renaming && !item.folder && (props.annotated?.has(id) ?? false)}>
            <Icon
              testID={`annotated:${item.label}`}
              name="pencil"
              size={iconSize() * 0.75}
              tone="muted"
            />
          </If>
          <If when={!isNew && !renaming && !item.folder && (props.unsaved?.has(id) ?? false) && !(props.conflict?.has(id) ?? false)}>
            <View class="w-2.5 flex-none items-center justify-center">
              <View
                testID={`unsaved:${item.label}`}
                accessibilityLabel="Unsaved changes"
                class="flex-none rounded-full bg-muted-foreground"
                style={{ width: iconSize() * 0.375, height: iconSize() * 0.375 }}
              />
            </View>
          </If>
          <If when={!isNew && !renaming && !item.folder && (props.conflict?.has(id) ?? false)}>
            <Text
              testID={`conflict:${item.label}`}
              accessibilityLabel="Conflict with the disk"
              class={`text-(length:--text-xs) leading-[1.6667] font-bold ${STATE_CLASS.conflict}`}
            >
              !
            </Text>
          </If>
          <If when={!isNew && !renaming && !item.folder && recent().has(id)}>
            <View class="w-2.5 flex-none items-center justify-center">
              <View
                testID={`recent:${item.label}`}
                accessibilityLabel="Changed in the last minute"
                class="flex-none rounded-full bg-change-modified"
                style={{ width: iconSize() * 0.375, height: iconSize() * 0.375 }}
              />
            </View>
          </If>
          <If when={!isNew && !renaming ? changeKind({ ...item, id }) : undefined}>
            {(kind) => (
              <Text
                testID={`changed:${item.label}`}
                accessibilityLabel={KIND_MARK[kind()].label}
                class={`w-2.5 text-right text-[11px] leading-[18px] font-semibold ${KIND_MARK[kind()].class}`}
              >
                {KIND_MARK[kind()].letter}
              </Text>
            )}
          </If>
          <If when={!isNew && !renaming && folderChanged({ ...item, id })}>
            <View
              testID={`folder-changed:${item.label}`}
              accessibilityLabel="Has changes"
              class="mx-0.5 h-1.5 w-1.5 flex-none rounded-full bg-change-modified"
            />
          </If>
        </View>
        <DropHighlight id={id} />
      </View>
    );
  };

  // A press in the tree can become a drag: the pointer is watched on the whole
  // tree, and a folder under it is the place the entry will land.
  let drag: { item: TreeEntry; start: { x: number; y: number } } | null = null;
  let hitTesting = false;

  /** `id` is the place the drag would land, and a folder opens after a rest on it. */
  const hoverOver = (id: string, folder: boolean) => {
    const target = folder ? id : path.dirname(id);
    dropTarget.set(target);
    clearTimeout(hoverTimer);
    if (!folder || expanded().includes(id)) return;
    hoverTimer = setTimeout(() => {
      if (untracked(dropTarget) !== target || !untracked(dragging)) return;
      expanded.update((list) => [...new Set([...list, id])]);
      void load(id);
    }, AUTO_EXPAND_MS);
  };

  /** The row under a touch while it drags: a touch keeps its target, so the rows are measured. */
  const hitTest = async (x: number, y: number) => {
    if (!drag || hitTesting) return;
    hitTesting = true;
    try {
      let found: { id: string; folder: boolean } | null = null;
      for (const [id, row] of rows) {
        const measured = await row.ref.measure();
        if (!measured) continue;
        const at = measured.pagePosition;
        const size = measured.bounds.size;
        if (x >= at.x && x <= at.x + size.width && y >= at.y && y <= at.y + size.height) {
          found = { id, folder: row.folder };
          break;
        }
      }
      if (!drag) return;
      if (found) hoverOver(found.id, found.folder);
      else {
        dropTarget.set(null);
        clearTimeout(hoverTimer);
      }
    } finally {
      hitTesting = false;
    }
  };

  const endDrag = () => {
    drag = null;
    dragging.set(false);
    dropTarget.set(null);
    clearTimeout(hoverTimer);
    hoverTimer = undefined;
  };
  const finishDrop = async () => {
    if (!drag) return;
    const source = drag.item;
    const target = dropTarget();
    const moved = dragging();
    endDrag();
    if (!moved || !target) return;
    if (source.folder && isAtOrUnder(target, source.id)) {
      tell("A folder cannot be moved into itself.");
      return;
    }
    if (path.dirname(source.id) === target) return;
    const destination = path.join(target, path.basename(source.id));
    const error = await props.onMove?.(source.id, destination);
    if (error) {
      tell(error);
      return;
    }
    expanded.update((list) => [...new Set([...list, target])]);
    selected.set(destination);
    tell(`Moved to ${path.basename(target)}`);
  };

  const drop = async (e: { button: string | null }) => {
    // The release itself reports no held button: what matters is the drag.
    if (e.button !== "left" && e.button !== null) return;
    await finishDrop();
  };

  return (
    <View
      class="flex-1"
      onFocusIn={() => {
        setEditorFocus(scope(), false);
        setTreeHasFocus(scope(), true);
      }}
      onFocusOut={() => setTreeHasFocus(scope(), false)}
      onContextMenu={(e) => {
        if (Date.now() - rowContextAt < 100) return;
        openMenu(null, e.pagePosition);
      }}
      onMouseMove={(e) => {
        if (!drag && e.pressedButton === "left" && props.watch !== false) {
          // The row's own press may not reach the app; the selected row is
          // still what a press in the tree started on.
          const item = selectedItem();
          if (item) drag = { item, start: e.pagePosition };
        }
        if (!drag) return;
        if (e.pressedButton === null) {
          endDrag();
          return;
        }
        if (!dragging()) {
          const dx = e.pagePosition.x - drag.start.x;
          const dy = e.pagePosition.y - drag.start.y;
          if (Math.hypot(dx, dy) >= DRAG_THRESHOLD) dragging.set(true);
        }
      }}
      onMouseUp={(e) => {
        tree?.focus();
        setTreeHasFocus(scope(), true);
        void drop(e);
      }}
      onTouchMove={(e) => {
        setTreeHasFocus(scope(), true);
        const touch = e.touches[0] ?? e;
        if (!drag) return;
        if (!dragging()) {
          const dx = touch.pageX - drag.start.x;
          const dy = touch.pageY - drag.start.y;
          if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
          dragging.set(true);
        }
        void hitTest(touch.pageX, touch.pageY);
      }}
      onTouchEnd={(e) => {
        const touch = e.changedTouches[0] ?? e;
        void (async () => {
          await hitTest(touch.pageX, touch.pageY);
          await finishDrop();
        })();
      }}
      onMouseLeave={() => {
        if (drag && !dragging()) endDrag();
        else if (drag) dropTarget.set(null);
      }}
      onKeyDown={(e) => {
        const menuKey = e.key === "ContextMenu" || (e.key === "F10" && e.modifiers.shift);
        if (menuKey && !editing()) openMenu(selectedItem());
      }}
    >
      <If when={!listings().has(props.root) && !failed().has(props.root)}>
        <Text testID="tree-loading" class="px-3 py-2 text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
          Reading folder…
        </Text>
      </If>
      <Tree
        ref={(ref) => (tree = ref)}
        testID="file-tree"
        accessibilityLabel="Files"
        class="flex-1"
        listClass="py-1"
        itemClass={`group mx-1.5 rounded-[5px] ${reduceMotion() ? "" : "transition-colors duration-150 ease-out"} selected:bg-accent hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset`}
        items={items()}
        expanded={expanded()}
        selected={selected()}
        renderItem={renderItem}
        onExpandedChange={(e) => expanded.set(e.expanded)}
        onExpand={(e) => void load(e.id)}
        onContextMenu={(e) => {
          // A right click on the row around the app's content: the selected
          // row is the one it is about.
          if (Date.now() - rowContextAt < 100) return;
          rowContextAt = Date.now();
          openMenu(selectedItem(), e.pagePosition);
        }}
        onSelectedChange={(e) => {
          setTreeHasFocus(scope(), true);
          selected.set(e.selected);
          if (folders.has(e.selected) || e.selected.endsWith(CUT) || e.selected.startsWith(NEW) || e.selected.startsWith(RENAME)) return;
          const opened = props.onOpen(e.selected);
          // Not opened (the file cannot be opened): the open file stays selected.
          if (opened instanceof Promise) {
            void opened.then((ok) => {
              if (!ok && selected() === e.selected) selected.set(props.current ?? null);
            });
          }
        }}
      />
      <If when={editing()?.error}>
        {(reason) => (
          <Text testID="tree-name-error" class="border-t border-border px-2 py-1 text-(length:--text-xs) leading-[1.3333] text-red-700 dark:text-red-300">
            {reason()}
          </Text>
        )}
      </If>
      <If when={notice()}>
        {(text) => (
          <Text testID="tree-notice" class="border-t border-border px-2 py-1 text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
            {text()}
          </Text>
        )}
      </If>
    </View>
  );
}

