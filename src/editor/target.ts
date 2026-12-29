// The code view's editor that app commands act on, per window. One file view
// is active at a time in each window; it publishes its editor here while it
// shows code, and its focus state decides whether the editor's own keys are
// bound there. The file on disk is still the source of truth: these commands
// only edit the editor's text.

import { signal, untracked } from "nsh";
import type { EditorCommand } from "nsh/base";

/** What the active code view offers commands. */
export interface EditorTarget {
  /** It is showing code. */
  active(): boolean;
  /** Its text can be changed. */
  editable(): boolean;
  /** Runs `command` in its editor, as the command's key would. */
  run(command: EditorCommand): void;
}

const targets = signal<ReadonlyMap<string, EditorTarget>>(new Map());
const focused = signal<ReadonlySet<string>>(new Set());

/** Publishes `next` as the command target of `scope`, replacing the last one. */
export function setEditorTarget(scope: string, next: EditorTarget | null): void {
  untracked(() => {
    const current = targets();
    if (next === null) {
      if (!current.has(scope)) return;
      const map = new Map(current);
      map.delete(scope);
      targets.set(map);
      return;
    }
    if (current.get(scope) === next) return;
    const map = new Map(current);
    map.set(scope, next);
    targets.set(map);
  });
}

/** Removes `which` from the target of `scope`, when it is still the target. */
export function clearEditorTarget(scope: string, which: EditorTarget): void {
  untracked(() => {
    const current = targets();
    if (current.get(scope) !== which) return;
    const map = new Map(current);
    map.delete(scope);
    targets.set(map);
    if (focused().has(scope)) {
      const focus = new Set(focused());
      focus.delete(scope);
      focused.set(focus);
    }
  });
}

/** The editor app commands act on in `scope` (reactive). */
export function editorTarget(scope: string): EditorTarget | null {
  return targets().get(scope) ?? null;
}

/** Whether the code view of `scope` has the keyboard focus (reactive). */
export function editorHasFocus(scope: string): boolean {
  return focused().has(scope) && targets().has(scope);
}

/** Says the target editor of `scope` took (`true`) or lost (`false`) the keyboard focus. */
export function setEditorFocus(scope: string, on: boolean): void {
  untracked(() => {
    const current = focused();
    if (current.has(scope) === on) return;
    const next = new Set(current);
    if (on) next.add(scope);
    else next.delete(scope);
    focused.set(next);
  });
}

// An nsh Editor that is not the code view's (a diff's), and the Markdown
// preview, are read-only and no command target, but the Edit menu still has to
// reach their selection.

/**
 * Runs a command in the reader, as the command's key would. `copies` says
 * (reactively) whether its Copy is needed now, or the platform's item does.
 */
export type ReaderRun = ((command: "copy" | "selectAll") => void) & { copies?: () => boolean };

const readers = signal<ReadonlyMap<string, ReaderRun>>(new Map());

/** The read-only editor with the keyboard focus in `scope` (reactive). */
export function focusedReader(scope: string): ReaderRun | null {
  return readers().get(scope) ?? null;
}

/** Says `run`'s editor took (`true`) or lost (`false`) the keyboard focus. */
export function setReaderFocus(scope: string, run: ReaderRun, on: boolean): void {
  untracked(() => {
    const current = readers();
    // A blur after another editor took the focus leaves that one in place.
    if (on ? current.get(scope) === run : current.get(scope) !== run) return;
    const next = new Map(current);
    if (on) next.set(scope, run);
    else next.delete(scope);
    readers.set(next);
  });
}
