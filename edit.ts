// Editing the open file: its line endings, and the one file with unsaved
// changes. Nothing is saved without the user asking: cmd/ctrl+S, or "Save"
// in the prompt shown before the changes would be lost.

import { signal, untracked } from "nsh";
import { AlertDialog } from "nsh/base";
import path from "path";

export type LineEnding = "\n" | "\r\n";

/** The line ending most of `text`'s lines end with: "\r\n" when more do than end with a lone "\n". */
export function lineEnding(text: string): LineEnding {
  let crlf = 0;
  let lf = 0;
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) {
    if (i > 0 && text[i - 1] === "\r") crlf++;
    else lf++;
  }
  return crlf > lf ? "\r\n" : "\n";
}

/** `text` as the editor holds it: nsh's Editor takes "\r\n" in as "\n". */
export function editorText(text: string): string {
  return text.replace(/\r\n/g, "\n");
}

/**
 * The editor's `text` with `ending` for its line endings, as it is written to
 * disk. A missing final newline stays missing. (A file of mixed endings gets
 * its main one throughout: the editor does not keep them apart.)
 */
export function withLineEnding(text: string, ending: LineEnding): string {
  return ending === "\n" ? text : text.replace(/\r?\n/g, "\r\n");
}

/** The open file while it has unsaved changes. */
export interface Unsaved {
  /** Its absolute path. */
  file: string;
  /** Whether it also changed on disk since the edits began, or was deleted or renamed. */
  conflict: boolean;
  /** Whether it was deleted or renamed on disk. */
  gone: boolean;
  /** Saves it; says whether it did (it does not over a change on disk). */
  save(): Promise<boolean>;
}

const unsaved = signal<Unsaved | null>(null);

/** The open file with unsaved changes, if any (reactive). */
export function unsavedFile(): Unsaved | null {
  return unsaved();
}

/** Marks `file` as having unsaved changes (`entry`), or not (`null`). */
export function setUnsaved(file: string, entry: Unsaved | null): void {
  untracked(() => {
    if (entry) unsaved.set(entry);
    else if (unsaved()?.file === file) unsaved.set(null);
  });
}

/** The prompt's buttons, by what `AlertDialog.show` reports. */
export const PROMPT_ACTIONS = { save: "Save", discard: "Discard", cancel: "Cancel" } as const;

let asking: Promise<boolean> | null = null;

/**
 * Before what would lose the unsaved changes (opening another file, closing
 * the window, quitting): asks Save, Discard or Cancel. Resolves `true` when
 * nothing is unsaved, the file was saved, or the user chose to discard the
 * changes; `false` to stay (Cancel, or a save that failed).
 */
export function confirmUnsaved(): Promise<boolean> {
  if (!untracked(() => unsaved())) return Promise.resolve(true);
  // Asked once at a time: a second ask (quitting while the prompt is up) shares the answer.
  asking ??= ask().finally(() => (asking = null));
  return asking;
}

async function ask(): Promise<boolean> {
  const entry = untracked(() => unsaved());
  if (!entry) return true;
  const { action } = await AlertDialog.show({
    title: `Save the changes to ${path.basename(entry.file)}?`,
    description: "Your changes are lost if you do not save them.",
    actions: [
      { id: "save", label: PROMPT_ACTIONS.save, role: "default" },
      { id: "discard", label: PROMPT_ACTIONS.discard, role: "destructive" },
      { id: "cancel", label: PROMPT_ACTIONS.cancel, role: "cancel" },
    ],
    closeOnEscape: true,
  });
  if (action === "save") return entry.save();
  if (action === "discard") {
    setUnsaved(entry.file, null);
    return true;
  }
  return false;
}
