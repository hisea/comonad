// The Links view's data for a code file: where the definition at the caret is
// used, and which notes name it. Both come by name from `comonad-native`'s
// symbol index; no language server is involved. Reading only.

import { cleanup, computed, effect, linkedSignal, untracked } from "nsh";
import { type NoteMention, type OutlineSymbol, type ReferenceHit, SymbolIndex } from "comonad-native";
import type { FolderIndex } from "./folderIndex";
import { type FileStructure, symbolAt } from "./store";

/** The uses of the name in one file: the first, and how many there are. */
export interface FileUses {
  /** Relative to the folder, with "/" separators. */
  path: string;
  name: string;
  count: number;
  line: number;
  column: number;
  /** The first use's line. */
  text: string;
}

export interface CodeLinksState {
  /** The definition asked about, or `null` when the file has none. */
  name(): string | null;
  /** The files that use it, the open one left out. */
  uses(): readonly FileUses[];
  /** How many uses those are. */
  total(): number;
  mentions(): readonly NoteMention[];
}

/** How long the caret rests on a definition before it is looked up, in milliseconds. */
const LOOKUP_DELAY_MS = 150;

/** Kinds that are only parts of another definition: their holder is asked about. */
const PARTS = new Set(["field", "key", "element", "selector"]);

/** The definition to ask about with the caret on `line`: the one it is in, else the first. */
export function linkedSymbol(symbols: readonly OutlineSymbol[], line: number): OutlineSymbol | null {
  let at = symbolAt(symbols, line);
  while (at >= 0 && PARTS.has(symbols[at].kind)) {
    const depth = symbols[at].depth;
    do at--;
    while (at >= 0 && symbols[at].depth >= depth);
  }
  if (at >= 0) return symbols[at];
  return symbols.find((s) => !PARTS.has(s.kind) && s.kind !== "heading" && s.kind !== "impl") ?? null;
}

/** `hits`, at most a few hundred, one entry to a file, without those in `open`. */
export function usesByFile(hits: readonly ReferenceHit[], open: string): FileUses[] {
  const files = new Map<string, FileUses>();
  for (const hit of hits) {
    if (hit.path === open) continue;
    const known = files.get(hit.path);
    if (known) known.count++;
    else {
      const name = hit.path.slice(hit.path.lastIndexOf("/") + 1);
      files.set(hit.path, { path: hit.path, name, count: 1, line: hit.line, column: hit.column, text: hit.text.trim() });
    }
  }
  return [...files.values()];
}

/**
 * The links of the code file `structure` parses. Everything is read
 * reactively; nothing is looked up until `shown`.
 */
export function codeLinksFor(source: {
  shown(): boolean;
  structure(): FileStructure | null;
  /** The open file, relative to the folder. */
  relative(file: string): string;
  index(): FolderIndex;
}): CodeLinksState {
  const symbol = computed(() => {
    const structure = source.shown() ? source.structure() : null;
    const language = structure?.language() ?? "";
    if (!structure || language === "" || language === "markdown") return null;
    return linkedSymbol(structure.symbols(), structure.caret().line)?.name ?? null;
  });
  // What is looked up: a change of it drops the last answer.
  const asked = computed(() => {
    const name = symbol();
    const structure = name === null ? null : source.structure();
    if (name === null || !structure) return null;
    return { name, structure, file: structure.file, index: source.index() };
  });
  const uses = linkedSignal((): readonly FileUses[] => {
    asked();
    return [];
  });
  const mentions = linkedSignal((): readonly NoteMention[] => {
    asked();
    return [];
  });
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastFile: string | null = null;
  effect(() => {
    const request = asked();
    const mine = ++generation;
    clearTimeout(timer);
    if (!request) return;
    const { name, structure, file, index } = request;
    const ask = () =>
      void (async () => {
        await structure.flush();
        await index.ready;
        const open = source.relative(structure.file);
        const [found, notes] = await Promise.all([
          SymbolIndex.references(index.id, name, open, structure.session),
          SymbolIndex.mentions(index.id, name),
        ]);
        if (mine !== generation) return;
        uses.set(usesByFile(found.hits, open));
        mentions.set(notes);
      })().catch((e) => console.warn("links of", name, e));
    // A file just opened is asked at once; a caret on the move waits.
    if (file !== lastFile) {
      lastFile = file;
      untracked(ask);
    } else timer = setTimeout(ask, LOOKUP_DELAY_MS);
  });
  cleanup(() => clearTimeout(timer));
  const total = computed(() => uses().reduce((sum, file) => sum + file.count, 0));
  return { name: () => symbol(), uses: () => uses(), total: () => total(), mentions: () => mentions() };
}
