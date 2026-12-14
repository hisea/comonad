// The Backlinks panel's data: the notes that link to the open note, and the
// notes that mention its name as plain text. The vault index and its links
// live in `comonad-native`; this keeps the panel's signals in step with the
// open file and the index as files change on disk. Reading only.

import { cleanup, computed, effect, signal, untracked } from "nsh";
import fs from "fs/promises";
import type { VaultBacklink, VaultMention } from "comonad-native";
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

/**
 * The open file's backlinks. `file` and `root` are read reactively: a new file
 * asks its vault, and the index's version makes the panel follow edits on disk.
 */
export function backlinksFor(file: () => string | null, root: () => string | null): BacklinksState {
  const session = signal<VaultState | null>(null);
  effect(() => {
    const open = file();
    const folder = root();
    untracked(() => {
      const old = session();
      if (old) old.release();
      session.set(open && MARKDOWN.test(open) ? vaultFor(folder, open) : null);
    });
  });
  cleanup(() => untracked(session)?.release());

  const links = signal<readonly VaultBacklink[]>([]);
  const loading = signal(false);
  let linksGeneration = 0;
  effect(() => {
    const vault = session();
    const open = file();
    const mine = ++linksGeneration;
    if (!vault || !open) {
      links.set([]);
      loading.set(false);
      return;
    }
    // The index's version changes when a note is added, edited, renamed or removed.
    void vault.version();
    loading.set(true);
    void vault.backlinks(open).then((found) => {
      if (mine !== linksGeneration) return;
      links.set(found);
      loading.set(false);
    });
  });

  // The notes this one links to, in the order it names them.
  const outgoing = signal<readonly OutgoingLink[]>([]);
  let outgoingGeneration = 0;
  effect(() => {
    const vault = session();
    const open = file();
    const mine = ++outgoingGeneration;
    if (!vault || !open) {
      outgoing.set([]);
      return;
    }
    void vault.version();
    void fs.readFile(open, "utf8").then(
      (text) => {
        if (mine === outgoingGeneration) outgoing.set(untracked(() => linksFrom(text, open, vault)));
      },
      () => {
        if (mine === outgoingGeneration) outgoing.set([]);
      },
    );
  });

  const unlinkedOpen = signal(false);
  const mentions = signal<readonly VaultMention[]>([]);
  const mentionsLoading = signal(false);
  let mentionsGeneration = 0;
  // A new note starts with its unlinked mentions collapsed.
  let lastFile: string | null = null;
  effect(() => {
    const open = file();
    if (open !== lastFile) {
      lastFile = open;
      unlinkedOpen.set(false);
      mentions.set([]);
    }
  });
  effect(() => {
    if (!unlinkedOpen()) {
      mentions.set([]);
      mentionsLoading.set(false);
      return;
    }
    const vault = session();
    const open = file();
    const mine = ++mentionsGeneration;
    if (!vault || !open) {
      mentions.set([]);
      mentionsLoading.set(false);
      return;
    }
    void vault.version();
    mentionsLoading.set(true);
    void vault.unlinked(open).then((found) => {
      if (mine !== mentionsGeneration) return;
      mentions.set(found);
      mentionsLoading.set(false);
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

/** The most of a note read for its links, and the most links listed. */
const LINKS_READ = 200_000;
const LINKS_LISTED = 100;

/** The notes `text`, the note `file`, links to: by wikilink, embed or Markdown link, each once. */
export function linksFrom(text: string, file: string, vault: Pick<VaultState, "resolve">): OutgoingLink[] {
  const prose = text.slice(0, LINKS_READ).replace(/^(```|~~~)[\s\S]*?^\1/gm, "").replace(/`[^`\n]*`/g, "");
  const out = new Map<string, OutgoingLink>();
  const link = /\[\[([^\]|#\n]+)[^\]\n]*\]\]|\]\(([^)#\s]+\.(?:md|markdown))(?:#[^)]*)?\)/gi;
  for (let m = link.exec(prose); m && out.size < LINKS_LISTED; m = link.exec(prose)) {
    let name = (m[1] ?? m[2]).trim();
    if (m[2]) {
      if (/^[a-z][a-z0-9+.-]*:/i.test(name)) continue;
      try {
        name = decodeURIComponent(name);
      } catch {
        // As written.
      }
    }
    const path = vault.resolve(name, null, file).path;
    if (!path || path === file || !MARKDOWN.test(path) || out.has(path)) continue;
    out.set(path, { path, name: path.slice(path.lastIndexOf("/") + 1).replace(MARKDOWN, "") });
  }
  return [...out.values()];
}
