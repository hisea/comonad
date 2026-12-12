// The structure of the file each window shows: its definitions and folds,
// parsed in `comonad-native` off the UI thread and re-parsed as the text is
// edited. The code view makes one for its file and publishes it here, where
// the Outline panel, the palettes and the go-to commands read it.

import { cleanup, effect, signal, untracked } from "nsh";
import { type FoldLines, type OutlineSymbol, Structure } from "comonad-native";

// How long the parse waits for the next keystroke.
const SETTLE_MS = 15;

/** A line and a UTF-16 column, from 0. */
export interface Place {
  line: number;
  column: number;
}

export interface FileStructure {
  /** The file's absolute path. */
  readonly file: string;
  /** The native parse session's id. */
  readonly session: string;
  /** The language parsed; empty for a file without structure features. */
  language(): string;
  /** The definitions, in order, each with its depth. */
  symbols(): readonly OutlineSymbol[];
  /** Where the file folds by syntax; `null` while unknown or unsupported. */
  folds(): readonly FoldLines[] | null;
  /** Where the reader is: the caret, or the top line of a rendered view. */
  caret(): Place;
  /** Parses any pending edit now; resolves once the session has the current text. */
  flush(): Promise<void>;
}

let nextSession = 0;

function sameFolds(a: readonly FoldLines[] | null, b: readonly FoldLines[]): boolean {
  return a !== null && a.length === b.length && a.every((f, i) => f.startLine === b[i].startLine && f.endLine === b[i].endLine);
}

function sameSymbols(a: readonly OutlineSymbol[], b: readonly OutlineSymbol[]): boolean {
  return (
    a.length === b.length &&
    a.every((s, i) => {
      const t = b[i];
      return (
        s.name === t.name &&
        s.kind === t.kind &&
        s.line === t.line &&
        s.column === t.column &&
        s.startLine === t.startLine &&
        s.endLine === t.endLine &&
        s.depth === t.depth
      );
    })
  );
}

/**
 * The structure of `file`, following `text()` until the calling component
 * goes. The first parse starts once the file is drawn, later ones after a
 * short pause.
 */
export function fileStructure(file: string, text: () => string, caret: () => Place): FileStructure {
  const session = `structure-${Date.now()}-${nextSession++}`;
  const language = signal("");
  const symbols = signal<readonly OutlineSymbol[]>([]);
  const folds = signal<readonly FoldLines[] | null>(null);
  let version = 0;
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: (() => void) | null = null;
  let parsing: Promise<void> = Promise.resolve();

  const parse = async (value: string, mine: number) => {
    const info = await Structure.parse(session, file, mine, value);
    // A session closed while its parse ran must not stay behind.
    if (disposed) {
      Structure.finish(session);
      return;
    }
    if (mine !== version) return;
    language.set(info.language);
    if (!info.supported) {
      symbols.set([]);
      folds.set(null);
      return;
    }
    const [nextSymbols, nextFolds] = await Promise.all([Structure.outline(session), Structure.folds(session)]);
    if (disposed || mine !== version) return;
    // Most keystrokes change no definition: its readers are left alone.
    if (!sameSymbols(untracked(symbols), nextSymbols)) symbols.set(nextSymbols);
    if (!sameFolds(untracked(folds), nextFolds)) folds.set(nextFolds);
  };
  const run = () => {
    clearTimeout(timer);
    const start = pending;
    pending = null;
    start?.();
  };

  effect(() => {
    const value = text();
    const mine = ++version;
    clearTimeout(timer);
    pending = () => {
      parsing = parse(value, mine).catch((e) => console.warn("structure", e));
    };
    // The file is drawn first; then it is parsed.
    timer = setTimeout(run, mine === 1 ? 0 : SETTLE_MS);
  });
  cleanup(() => {
    disposed = true;
    clearTimeout(timer);
    Structure.finish(session);
  });

  return {
    file,
    session,
    language,
    symbols,
    folds,
    caret,
    async flush() {
      run();
      await parsing;
    },
  };
}

const open = signal<ReadonlyMap<string, FileStructure>>(new Map());

/** Publishes `next` as the structure of the file `scope` shows. */
export function setOpenStructure(scope: string, next: FileStructure): void {
  untracked(() => open.set(new Map(open()).set(scope, next)));
}

/** Removes `which` from `scope`, when it is still the one there. */
export function clearOpenStructure(scope: string, which: FileStructure): void {
  untracked(() => {
    if (open().get(scope) !== which) return;
    const map = new Map(open());
    map.delete(scope);
    open.set(map);
  });
}

/** The structure of the file shown in `scope` (reactive). */
export function openStructure(scope: string): FileStructure | null {
  return open().get(scope) ?? null;
}

/** The definition that holds `line`: the innermost, as an index into `symbols`; -1 for none. */
export function symbolAt(symbols: readonly OutlineSymbol[], line: number): number {
  let found = -1;
  for (let i = 0; i < symbols.length; i++) {
    const s = symbols[i];
    if (s.startLine > line) break;
    if (line <= s.endLine) found = i;
  }
  return found;
}
