// Whether a window's file tree is where the user is working: its explorer
// keys take mod+z, and that window's file view leaves that key to the tree's
// file-operation undo. Each window has its own focus, so one window's tree
// never makes another window's stale selection act.

import { signal, untracked } from "nsh";

const focused = signal<ReadonlySet<string>>(new Set());

/** Whether the tree of `scope` last took a press, a keyboard focus or a menu. */
export function treeHasFocus(scope: string): boolean {
  return focused().has(scope);
}

/** Says the tree of `scope` has (`true`) or lost (`false`) the workspace focus. */
export function setTreeHasFocus(scope: string, on: boolean): void {
  const current = focused();
  if (current.has(scope) === on) return;
  untracked(() => {
    const next = new Set(current);
    if (on) next.add(scope);
    else next.delete(scope);
    focused.set(next);
  });
}
