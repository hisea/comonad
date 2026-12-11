// The confirmation dialogs of a real checkout. Comonad never stashes or
// discards: a dirty tree refuses, and a branch already checked out in another
// worktree offers to go there instead. Git's own errors are shown as they are.

import { AlertDialog } from "nsh/base";
import type { Change } from "../diff/changes";
import type { WorktreeInfo } from "./repository";

/** What the dirty-tree dialog chose. */
export type DirtyChoice = "changes" | "keep";

/** Refuses a checkout because the working tree is dirty, with the files that are. */
export async function refuseDirty(branch: string, changes: readonly Change[]): Promise<DirtyChoice> {
  const names = changes.map((c) => c.path);
  const shown = names.slice(0, 20).join("\n");
  const more = names.length > 20 ? `\n… and ${names.length - 20} more` : "";
  const { action } = await AlertDialog.show({
    title: `Can't check out ${branch}`,
    description: `Your working tree has uncommitted changes. Comonad does not stash or discard them.\n\n${shown}${more}`,
    actions: [
      { id: "changes", label: "Show changes" },
      { id: "keep", label: "Keep browsing", role: "cancel" },
    ],
    closeOnEscape: true,
  });
  return action === "changes" ? "changes" : "keep";
}

/** What a branch checked out elsewhere offers. */
export type RedirectChoice = "switch" | "window" | "cancel";

/** Offers to go to the worktree that has `branch`, instead of checking it out. */
export async function redirectToWorktree(branch: string, worktree: WorktreeInfo): Promise<RedirectChoice> {
  const { action } = await AlertDialog.show({
    title: `Switch to ${worktree.path}?`,
    description: `${branch} is checked out in the worktree ${worktree.path}.`,
    actions: [
      { id: "switch", label: "Switch here" },
      { id: "window", label: "Open in new window" },
      { id: "cancel", label: "Cancel", role: "cancel" },
    ],
    closeOnEscape: true,
  });
  return action === "switch" ? "switch" : action === "window" ? "window" : "cancel";
}

/** Asks before a checkout in a clean tree. */
export async function confirmCheckout(branch: string, folder: string): Promise<boolean> {
  const { action } = await AlertDialog.show({
    title: `Check out ${branch} in ${folder}?`,
    description: "The working tree changes to that branch.",
    actions: [
      { id: "cancel", label: "Cancel", role: "cancel" },
      { id: "checkout", label: "Check out" },
    ],
    closeOnEscape: true,
  });
  return action === "checkout";
}

/** Shows a git error as git wrote it. */
export async function showGitError(title: string, message: string): Promise<void> {
  await AlertDialog.show({
    title,
    description: message,
    actions: [{ id: "ok", label: "OK" }],
    closeOnEscape: true,
  });
}
