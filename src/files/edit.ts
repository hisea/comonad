// Editing files: their line endings, and every file with unsaved changes while
// the folder is open. Nothing is saved without the user asking: cmd/ctrl+S, or
// "Save all" in the one prompt shown before closing the folder or quitting.
// Switching files never asks: their edits stay in memory.

import { signal, untracked } from "nsh";
import { AlertDialog } from "nsh/base";
import { focusedWindow, Window } from "nsh/desktop";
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

/** A file while it has unsaved changes. */
export interface Unsaved {
  /** Its absolute path. */
  file: string;
  /** Whether it also changed on disk since the edits began, or was deleted or renamed. */
  conflict: boolean;
  /** Whether it was deleted or renamed on disk. */
  gone: boolean;
  /** Saves it; says whether it did (it does not over a change on disk). */
  save(): Promise<boolean>;
  /** Drops the edits, showing the disk's text again. */
  discard(): void;
}

const unsaved = signal<ReadonlyMap<string, Unsaved>>(new Map());

function sameEntry(a: Unsaved, b: Unsaved): boolean {
  return a === b || (a.conflict === b.conflict && a.gone === b.gone && a.save === b.save && a.discard === b.discard);
}

/** Every file with unsaved changes, the one edited first first (reactive). */
export function unsavedFiles(): Unsaved[] {
  return [...unsaved().values()];
}

/** How many files have unsaved changes (reactive). */
export function unsavedCount(): number {
  return unsaved().size;
}

/** The file with unsaved changes at absolute path `file`, if any (reactive). */
export function unsavedAt(file: string): Unsaved | null {
  return unsaved().get(file) ?? null;
}

/** Marks `file` as having unsaved changes (`entry`), or not (`null`). */
export function setUnsaved(file: string, entry: Unsaved | null): void {
  untracked(() => {
    const current = unsaved().get(file) ?? null;
    if (!entry) {
      if (!current) return;
      const next = new Map(unsaved());
      next.delete(file);
      unsaved.set(next);
      return;
    }
    if (current && sameEntry(current, entry)) return;
    unsaved.set(new Map(unsaved()).set(file, entry));
  });
}

/** The prompt's buttons, by what `AlertDialog.show` reports. */
export const PROMPT_ACTIONS = { saveAll: "Save all", discardAll: "Discard all", cancel: "Cancel" } as const;

// The prompt that is up, if any: its answer, the window it shows in (none: on
// its own), and how to give up on it.
let asking: { answer: Promise<boolean>; window: string | null; abandon(): void } | null = null;

// The window the platform shows a prompt in: the one with the keyboard, else
// the main one while it is open.
function promptWindow(): string | null {
  return untracked(() => focusedWindow()?.id ?? (Window.get("main") ? "main" : null));
}

/**
 * The answer of the prompt that is up, or null without one. Quitting waits for
 * it even when nothing is unsaved any more: the user may still cancel.
 */
export function pendingPrompt(): Promise<boolean> | null {
  return asking?.answer ?? null;
}

/**
 * Before what would lose unsaved changes (closing the folder, the window, or
 * quitting): one prompt lists every file, with Save all, Discard all or
 * Cancel, and another follows for files changed meanwhile that it did not
 * list. Resolves `true` when nothing is unsaved, every file was saved, or the
 * user chose to discard the changes; `false` to stay (Cancel, a save that
 * failed, or a prompt given up on).
 */
export function confirmUnsaved(): Promise<boolean> {
  if (untracked(unsavedCount) === 0) return Promise.resolve(true);
  // Asked once at a time: a second ask (quitting while the prompt is up) shares the answer.
  if (asking) return asking.answer;
  let abandoned = false;
  let abandon = () => {};
  const given = new Promise<boolean>((resolve) => {
    abandon = () => {
      abandoned = true;
      resolve(false);
    };
  });
  const current = { answer: given, window: null as string | null, abandon };
  // Each prompt records the window it shows in.
  const shows = () => void (current.window = promptWindow());
  current.answer = Promise.race([ask(shows, () => abandoned), given]);
  asking = current;
  const done = () => {
    if (asking === current) asking = null;
  };
  void current.answer.then(done, done);
  return current.answer;
}

/**
 * Window `closed` is gone. A prompt shown in it went with it and may never
 * answer, so it is given up on: the next ask shows a new one, and an answer to
 * the old one does nothing. A prompt shown elsewhere stays.
 */
export function abandonPrompt(closed: string): void {
  if (asking?.window !== closed) return;
  asking.abandon();
  asking = null;
}

async function ask(shows: () => void, abandoned: () => boolean): Promise<boolean> {
  // Until nothing is unsaved: an answer covers only the files its prompt listed.
  for (;;) {
    const entries = untracked(unsavedFiles);
    if (entries.length === 0) return true;
    const names = entries.map((e) => path.basename(e.file));
    const many = entries.length > 1;
    shows();
    const { action } = await AlertDialog.show({
      title: many ? `Save the changes to ${entries.length} files?` : `Save the changes to ${names[0]}?`,
      description: `${many ? "These files have unsaved changes" : "This file has unsaved changes"}: ${names.join(", ")}. Your changes are lost if you do not save them.`,
      actions: [
        { id: "save", label: PROMPT_ACTIONS.saveAll, role: "default" },
        { id: "discard", label: PROMPT_ACTIONS.discardAll, role: "destructive" },
        { id: "cancel", label: PROMPT_ACTIONS.cancel, role: "cancel" },
      ],
      closeOnEscape: true,
    });
    if (abandoned() || (action !== "save" && action !== "discard")) return false;
    // The listed files that are unsaved still: one may have been saved meanwhile.
    const listed = new Set(entries.map((e) => e.file));
    for (const entry of untracked(unsavedFiles).filter((e) => listed.has(e.file))) {
      if (action === "save") {
        if (!(await entry.save())) return false;
      } else {
        entry.discard();
        setUnsaved(entry.file, null);
      }
    }
  }
}
