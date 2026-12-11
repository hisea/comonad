// Which lines of a file changed between two reads of it, for marking them in
// the code view after a reload. The diff runs in Rust (`ChangedLines`, with
// imara-diff), off the UI thread: a 26,000-line file is over the size TSX
// should loop over.

import { ChangedLines } from "comonad-native";

/**
 * Lines of the new text that changed: `from` to `to` (not included), from 0.
 * An empty range (`from === to`) marks lines deleted before line `from`.
 */
export interface LineChange {
  from: number;
  to: number;
}

/** Past this many inserted and deleted lines, the diff gives up and marks the whole changed middle. */
export const MAX_EDITS = 2000;

/**
 * The lines of `newText` that differ from `oldText`, as ranges in order: a
 * line diff after the common first and last lines are set aside.
 */
export async function changedLines(oldText: string, newText: string, maxEdits = MAX_EDITS): Promise<LineChange[]> {
  if (oldText === newText) return [];
  return ChangedLines.between(oldText, newText, maxEdits);
}
