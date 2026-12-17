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
