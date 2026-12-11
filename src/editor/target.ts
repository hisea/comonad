// The code view's editor that app commands act on. One file view is active
// at a time; it publishes its editor here while it shows code, and its focus
// state decides whether the editor's own keys are bound. The file on disk is
// still the source of truth: these commands only edit the editor's text.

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

const target = signal<EditorTarget | null>(null);
const focused = signal(false);

/** Publishes `next` as the command target, replacing the last one. */
export function setEditorTarget(next: EditorTarget | null): void {
  untracked(() => {
    if (target() !== next) target.set(next);
  });
}

/** Removes `which` from the target, when it is still the target. */
export function clearEditorTarget(which: EditorTarget): void {
  untracked(() => {
    if (target() === which) {
      focused.set(false);
      target.set(null);
    }
  });
}

/** The editor app commands act on (reactive). */
export function editorTarget(): EditorTarget | null {
  return target();
}

/** Whether the code view has the keyboard focus (reactive). */
export function editorHasFocus(): boolean {
  return focused() && target() !== null;
}

/** Says the target editor took (`true`) or lost (`false`) the keyboard focus. */
export function setEditorFocus(on: boolean): void {
  if (focused() !== on) focused.set(on);
}
