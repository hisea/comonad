import { cleanup, colorScheme, computed, effect, signal, Text, untracked, View } from "nsh";
import { Tree, type TreeEntry, type TreeItem } from "nsh/base";
import path from "path";
import type { ChangeKind } from "../diff/changes";
import { KIND_MARK } from "../diff/ChangesPanel";
import { FileIcon } from "./FileIcon";
import { Icon, iconSize } from "../app/Icon";
import { STATE_CLASS, STATE_DOT_CLASS } from "./fileState";
import { type Listing, listDirectory, READDIR_LIMIT, RECENT_MS, RECENT_STAT_LIMIT, refreshTree, finishTree, sameListing } from "./tree";

/** The id of the note under a directory whose list `readdir` cut. */
const CUT = "\u0000cut";

function without<V>(map: ReadonlyMap<string, V>, key: string): Map<string, V> {
  const next = new Map(map);
  next.delete(key);
  return next;
}

function sameSet(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  return a.size === b.size && [...a].every((x) => b.has(x));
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
}) {
  const listings = signal<ReadonlyMap<string, Listing>>(new Map());
  const failed = signal<ReadonlyMap<string, string>>(new Map());
  const expanded = signal<string[]>([]);
  const selected = signal<string | null>(null);
  const recent = signal<ReadonlySet<string>>(new Set());
  const folders = new Set<string>();
  const watcher = `tree-${Date.now()}-${nextWatcher++}`;
  // A file opened from elsewhere (the annotations panel) is selected here too.
  effect(() => {
    const current = props.current;
    if (current) untracked(() => selected() !== current && selected.set(current));
  });

  /** Reads `dir` (again), keeping its listing when nothing in it changed. */
  const load = async (dir: string) => {
    try {
      const listing = props.list ? await props.list(dir) : await listDirectory(dir);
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

  /** Reads the root and the expanded folders again, and which of their files changed lately. */
  const refresh = async () => {
    const open = new Set(expanded());
    const dirs = [props.root, ...[...listings().keys()].filter((d) => open.has(d))];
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
      const listing: Listing = { entries: [...d.entries], truncated: d.truncated };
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
  cleanup(() => {
    stopped = true;
    if (timer !== undefined) clearTimeout(timer);
    finishTree(watcher);
  });

  // "Reveal open file in tree": the folders above it open, and it is selected.
  let revealedN = -1;
  effect(() => {
    const r = props.reveal;
    if (!r || r.n === revealedN) return;
    revealedN = r.n;
    const root = props.root.endsWith(path.sep) ? props.root : props.root + path.sep;
    const dirs: string[] = [];
    let dir = path.dirname(r.file);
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
    selected.set(r.file);
  });

  const childrenOf = (dir: string): TreeItem[] | undefined => {
    const error = failed().get(dir);
    if (error) return [{ id: dir + CUT, label: `Cannot read this folder: ${error}`, disabled: true }];
    const listing = listings().get(dir);
    if (!listing) return undefined;
    const items: TreeItem[] = listing.entries.map((e) =>
      e.isDirectory
        ? { id: e.path, label: e.name, children: childrenOf(e.path), expandable: true }
        : { id: e.path, label: e.name },
    );
    if (listing.truncated) {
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
    const kind = changeKind(item);
    const color = folderChanged(item) ? KIND_MARK.modified.class : kind ? KIND_MARK[kind].class : "text-foreground";
    return `line-clamp-1 text-(length:--text-sm) leading-[1.4286] group-selected:text-accent-foreground ${color}`;
  };

  const renderItem = (item: TreeEntry) => (
    <View class="flex-row items-center gap-1 py-0.5" style={{ paddingLeft: 8 + item.depth * 12 }}>
      <View class="w-3 items-center justify-center">
        <If when={item.folder}>
          <Icon name="chevron-right" size={iconSize() * 0.75} class="group-aria-expanded:rotate-90" />
        </If>
      </View>
      <If when={!item.id.endsWith(CUT)}>
        <FileIcon
          testID={`icon:${item.label}`}
          name={item.label}
          folder={item.folder}
          open={() => item.folder && expanded().includes(item.id)}
        />
      </If>
      <Text testID={`name:${item.label}`} class={nameClass(item)} style={{ flexGrow: 1, flexShrink: 1, minWidth: 0 }}>
        {item.label}
      </Text>
      <View class="flex-none flex-row items-center justify-end gap-1">
        <If when={changeKind(item)}>
          {(kind) => (
            <Text
              testID={`changed:${item.label}`}
              accessibilityLabel={KIND_MARK[kind()].label}
              class={`text-(length:--text-xs) leading-[1.6667] font-medium group-selected:text-accent-foreground ${KIND_MARK[kind()].class}`}
            >
              {KIND_MARK[kind()].letter}
            </Text>
          )}
        </If>
        <If when={!item.folder && (props.annotated?.has(item.id) ?? false)}>
          <Icon testID={`annotated:${item.label}`} name="pencil" size={iconSize() * 0.75} color={colorScheme() === "dark" ? "#38bdf8" : "#0284c7"} />
        </If>
        <If when={!item.folder && (props.unsaved?.has(item.id) ?? false) && !(props.conflict?.has(item.id) ?? false)}>
          <View
            testID={`unsaved:${item.label}`}
            accessibilityLabel="Unsaved changes"
            class={`flex-none rounded-full ${STATE_DOT_CLASS.unsaved}`}
            style={{ width: iconSize() * 0.375, height: iconSize() * 0.375 }}
          />
        </If>
        <If when={!item.folder && (props.conflict?.has(item.id) ?? false)}>
          <Text
            testID={`conflict:${item.label}`}
            accessibilityLabel="Conflict with the disk"
            class={`text-(length:--text-xs) leading-[1.6667] font-bold ${STATE_CLASS.conflict}`}
          >
            !
          </Text>
        </If>
        <If when={!item.folder && recent().has(item.id)}>
          <View
            testID={`recent:${item.label}`}
            accessibilityLabel="Changed in the last minute"
            class="flex-none rounded-full bg-amber-600 dark:bg-amber-400"
            style={{ width: iconSize() * 0.375, height: iconSize() * 0.375 }}
          />
        </If>
      </View>
    </View>
  );

  return (
    <View class="flex-1">
      <Tree
        testID="file-tree"
        accessibilityLabel="Files"
        class="flex-1"
        listClass="py-1"
        itemClass="group mx-1 rounded-sm selected:bg-accent hover:bg-accent/50"
        items={items()}
        expanded={expanded()}
        selected={selected()}
        renderItem={renderItem}
        onExpandedChange={(e) => expanded.set(e.expanded)}
        onExpand={(e) => void load(e.id)}
        onSelectedChange={(e) => {
          selected.set(e.selected);
          if (folders.has(e.selected) || e.selected.endsWith(CUT)) return;
          const opened = props.onOpen(e.selected);
          // Not opened (the file cannot be opened): the open file stays selected.
          if (opened instanceof Promise) {
            void opened.then((ok) => {
              if (!ok && selected() === e.selected) selected.set(props.current ?? null);
            });
          }
        }}
      />
    </View>
  );
}
