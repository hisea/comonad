// The Backlinks panel's data: the notes that link to the open note, and the
// notes that mention its name as plain text. The vault index and its links
// live in `comonad-native`; this keeps the panel's signals in step with the
// open file and the index as files change on disk. Reading only.

import { batch, cleanup, computed, effect, linkedSignal, signal, untracked } from "nsh";
import path from "path";
import { Vault, type VaultBacklink, type VaultMention } from "comonad-native";
import { vaultFor, type VaultState } from "../markdown/vault";

/** The links of one note, in line order. */
export interface BacklinkGroup {
  rel: string;
  file: string;
  name: string;
  links: readonly VaultBacklink[];
}

/** The mentions of one note, in line order. */
export interface MentionGroup {
  rel: string;
  file: string;
  name: string;
  mentions: readonly VaultMention[];
}

export interface BacklinksState {
  /** The notes the open one links to. */
  outgoing(): readonly OutgoingLink[];
  /** The notes that link to the open note. */
  groups: () => readonly BacklinkGroup[];
  /** How many links point at the open note. */
  count: () => number;
  loading: () => boolean;
  /** The open note's unlinked mentions, once the section is opened. */
  mentions: () => readonly MentionGroup[];
  /** How many plain-text mentions there are. */
  mentionCount: () => number;
  mentionsLoading: () => boolean;
  /** Whether the unlinked section is open (it computes only then). */
  unlinkedOpen: () => boolean;
  /** Looks at the vault now, after a file operation. */
  refresh: () => void;
  setUnlinkedOpen: (open: boolean) => void;
  toggleUnlinked: () => void;
}

const MARKDOWN = /\.(md|markdown)$/i;

function grouped<T extends { rel: string; path: string; name: string }>(items: readonly T[]) {
  const groups = new Map<string, { rel: string; file: string; name: string; items: T[] }>();
  for (const item of items) {
    let group = groups.get(item.rel);
    if (!group) {
      group = { rel: item.rel, file: item.path, name: item.name, items: [] };
      groups.set(item.rel, group);
    }
    group.items.push(item);
  }
  return [...groups.values()];
}

/** The files of the branch being browsed. */
export interface NoteBranch {
  readonly tree: { root: string };
  has(relative: string): boolean;
  /** Whether the notes' names and aliases have been read (reactive); the first call reads them. */
  notesRead(): boolean;
  /** The first Markdown file of that name (lower case, no suffix), relative to the root. */
  noteNamed(name: string): string | null;
  /** The note with the alias `name` (any case), the one in `folder` first, relative to the root. */
  aliasNamed(name: string, folder: string): string | null;
}

/** The note as the window shows it, which need not be what the disk has. */
export interface ShownNote {
  /** Its text, unsaved edits included (reactive). */
  text(): string;
  /** The branch it is read from, or `null` for the working tree (reactive). */
  branch(): NoteBranch | null;
}

/** How long edits pause before the outgoing links are read again, in milliseconds. */
const LINKS_DELAY_MS = 200;

/**
 * The open file's backlinks. `file` and `root` are read reactively: a new file
 * asks its vault, and the index's version makes the panel follow edits on disk.
 * The outgoing links follow `shown`.
 */
export function backlinksFor(
  file: () => string | null,
  root: () => string | null,
  shown: ShownNote,
): BacklinksState {
  const session = computed(() => {
    const open = file();
    const folder = root();
    const vault = open && MARKDOWN.test(open) ? untracked(() => vaultFor(folder, open)) : null;
    cleanup(() => vault?.release());
    return vault;
  });
  /** The open note, once it has a vault. */
  const note = computed(() => (session() ? file() : null));

  // What the backlinks are asked about: the index's version changes when a
  // note is added, edited, renamed or removed.
  const asked = computed(() => {
    const vault = session();
    const open = note();
    return vault && open ? { vault, open, version: vault.version() } : null;
  });
  const answered = signal<object | null>(null);
  const hasNote = computed(() => note() !== null);
  // They stay while asked again, and go when no note has a vault.
  const links = linkedSignal((): readonly VaultBacklink[] => {
    hasNote();
    return [];
  });
  const loading = computed(() => asked() !== null && answered() !== asked());
  effect(() => {
    const request = asked();
    if (!request) return;
    void request.vault.backlinks(request.open).then((found) => {
      if (untracked(asked) !== request) return;
      batch(() => {
        links.set(found);
        answered.set(request);
      });
    });
  });

  // The notes this one links to, in the order it names them. The last note's
  // links are not this one's while it is read.
  const outgoing = linkedSignal((): readonly OutgoingLink[] => {
    note();
    return [];
  });
  let outgoingTimer: ReturnType<typeof setTimeout> | undefined;
  let outgoingFile: string | null = null;
  let outgoingGeneration = 0;
  effect(() => {
    const vault = session();
    const open = note();
    const mine = ++outgoingGeneration;
    clearTimeout(outgoingTimer);
    if (!vault || !open) {
      outgoingFile = null;
      return;
    }
    void vault.version();
    const text = shown.text();
    const branch = shown.branch();
    // Read again once the branch's notes are indexed.
    branch?.notesRead();
    const read = async () => {
      const current = () => mine === outgoingGeneration;
      const found = branch
        ? await branchLinks(text, open, branch, vault, current)
        : (await vault.outgoing(open, text)).map(linkTo);
      if (current()) outgoing.set(found);
    };
    // A new note is read at once; typing waits for a pause.
    if (open !== outgoingFile) {
      outgoingFile = open;
      void read();
    } else outgoingTimer = setTimeout(() => void read(), LINKS_DELAY_MS);
  });
  cleanup(() => {
    clearTimeout(outgoingTimer);
    outgoingGeneration++;
  });

  // A new note starts with its unlinked mentions collapsed.
  const unlinkedOpen = linkedSignal(() => {
    file();
    return false;
  });
  const mentions = linkedSignal((): readonly VaultMention[] => {
    file();
    unlinkedOpen();
    return [];
  });
  const mentionsAsked = computed(() => {
    const vault = unlinkedOpen() ? session() : null;
    const open = note();
    return vault && open ? { vault, open, version: vault.version() } : null;
  });
  const mentionsAnswered = signal<object | null>(null);
  const mentionsLoading = computed(() => mentionsAsked() !== null && mentionsAnswered() !== mentionsAsked());
  effect(() => {
    const request = mentionsAsked();
    if (!request) return;
    void request.vault.unlinked(request.open).then((found) => {
      if (untracked(mentionsAsked) !== request) return;
      batch(() => {
        mentions.set(found);
        mentionsAnswered.set(request);
      });
    });
  });

  const groups = computed(() =>
    grouped(links()).map((group) => ({
      rel: group.rel,
      file: group.file,
      name: group.name,
      links: group.items,
    })),
  );
  const count = computed(() => links().length);
  const mentionGroups = computed(() =>
    grouped(mentions()).map((group) => ({
      rel: group.rel,
      file: group.file,
      name: group.name,
      mentions: group.items,
    })),
  );
  const mentionCount = computed(() => mentions().length);

  return {
    outgoing: () => outgoing(),
    groups: () => groups(),
    count: () => count(),
    loading: () => loading(),
    mentions: () => mentionGroups(),
    mentionCount: () => mentionCount(),
    mentionsLoading: () => mentionsLoading(),
    unlinkedOpen: () => unlinkedOpen(),
    refresh: () => untracked(session)?.refresh(),
    setUnlinkedOpen: (open) => unlinkedOpen.set(open),
    toggleUnlinked: () => unlinkedOpen.update((open) => !open),
  };
}

/** A note the open one links to. */
export interface OutgoingLink {
  path: string;
  name: string;
}

/** How many links of a branch's note are resolved before the UI thread has a turn. */
const RESOLVED_AT_ONCE = 200;

function linkTo(file: string): OutgoingLink {
  return { path: file, name: file.slice(file.lastIndexOf("/") + 1).replace(MARKDOWN, "") };
}

/** Resolves links among the files of `branch`, which the vault's index of the disk need not have. */
export function inBranch(vault: Pick<VaultState, "resolve">, branch: NoteBranch): Pick<VaultState, "resolve"> {
  const root = branch.tree.root.replace(/\/+$/, "");
  const relative = (file: string) => (file.startsWith(`${root}/`) ? file.slice(root.length + 1) : null);
  const stem = (file: string) => file.slice(file.lastIndexOf("/") + 1).replace(MARKDOWN, "").toLowerCase();
  const find = (name: string, from: string): string | null => {
    // A name without a suffix is a note's, of either kind.
    const wanted = MARKDOWN.test(name) ? [name] : [`${name}.md`, `${name}.markdown`];
    const folder = path.dirname(relative(from) ?? "");
    for (const base of [folder, ""]) {
      for (const file of wanted) {
        const candidate = path.join(base, file);
        if (branch.has(candidate)) return candidate;
      }
    }
    // The disk's index, for a name only: an alias it knows the branch may not have.
    const indexed = vault.resolve(name, null, from).path;
    const known = indexed ? relative(indexed) : null;
    // A name written with its suffix is not the other kind of note's.
    const same = (other: string) =>
      stem(other) === stem(name) && (!MARKDOWN.test(name) || path.extname(other).toLowerCase() === path.extname(name).toLowerCase());
    if (known && branch.has(known) && same(known)) return known;
    const named = name.includes("/") ? null : branch.noteNamed(stem(name));
    if (named && same(named)) return named;
    const within = folder === "." ? "" : folder;
    return branch.aliasNamed(name, within) ?? branch.aliasNamed(name.replace(MARKDOWN, ""), within);
  };
  return {
    resolve: (name, anchor, from) => {
      const found = find(name, from);
      return { path: found === null ? null : `${root}/${found}`, anchor, name, note: true };
    },
  };
}

/**
 * The notes `text`, the note `file` of `branch`, links to, each once. The text
 * is parsed off the UI thread; its names are resolved here a slice at a time,
 * for as long as `wanted` says the answer is.
 */
export async function branchLinks(
  text: string,
  file: string,
  branch: NoteBranch,
  disk: Pick<VaultState, "resolve">,
  wanted: () => boolean = () => true,
): Promise<OutgoingLink[]> {
  const root = branch.tree.root.replace(/\/+$/, "");
  const vault = inBranch(disk, branch);
  const written = await Vault.writtenLinks(root, file, text);
  const out = new Map<string, OutgoingLink>();
  for (let i = 0; i < written.length && wanted(); i++) {
    if (i > 0 && i % RESOLVED_AT_ONCE === 0) await new Promise<void>((resolve) => setTimeout(resolve, 0));
    const { name, markdown } = written[i];
    // A Markdown link names a file; only a wikilink's name is looked for.
    const found = markdown ? (branch.has(name) ? `${root}/${name}` : null) : vault.resolve(name, null, file).path;
    if (found && found !== file && MARKDOWN.test(found) && !out.has(found)) out.set(found, linkTo(found));
  }
  return [...out.values()];
}
