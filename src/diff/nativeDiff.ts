// The native line diff behind the app's own diff view: the hunks, counts and
// changed words come from `ext/comonad-native` (`Diffs.compute`), off the UI
// thread. A whole rewritten file has no useful word marks, so its word runs
// are left out and only the row tints show.

import { Diffs } from "comonad-native";
import type { DiffHunk, DiffSide } from "nsh/base";

/** A word changed within a changed line, in UTF-16 columns. */
export interface DiffWord {
  side: DiffSide;
  line: number;
  start: number;
  end: number;
}

/** What the native diff gives. */
export interface NativeDiff {
  hunks: DiffHunk[];
  added: number;
  deleted: number;
  words: DiffWord[];
  oldLines: number;
  newLines: number;
  diffMs: number;
}

/** Past this many paired changed lines, word marks are left out. */
export const MAX_WORD_LINES = 5_000;

/** The line changes between `oldText` and `newText`. */
export async function diffTexts(oldText: string, newText: string, wordLines = MAX_WORD_LINES): Promise<NativeDiff> {
  const result = await Diffs.compute(oldText, newText, wordLines);
  return {
    hunks: result.hunks.map((h) => ({ ...h, file: 0 })),
    added: result.added,
    deleted: result.deleted,
    words: result.words.map((w) => ({ side: w.side === 1 ? "new" : "old", line: w.line, start: w.start, end: w.end })),
    oldLines: result.oldLines,
    newLines: result.newLines,
    diffMs: result.diffMs,
  };
}
