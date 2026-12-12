// How the open file stands, as its status line says it: one of four states.
//
// - `inStep`: what is shown is what is on disk, and nothing is unsaved;
// - `changed`: no unsaved edits, and the disk moved on: the file was just
//   reloaded, or it was deleted or renamed (the last text read stays shown);
// - `unsaved`: the user's edits are not saved, and the disk has not changed
//   since they began;
// - `conflict`: the user's edits are not saved, and the file changed on disk
//   since they began, or was deleted or renamed. It lasts until the user
//   resolves it (keeps theirs, takes the disk's), or the disk comes back to
//   what the edits began from.
//
// A rename is not followed: nsh 0.9.0's `stat` gives no inode to tell a
// renamed file from a new one, so a renamed file counts as deleted.

import type { DiskState } from "./openFile";

export type FileState = "inStep" | "changed" | "unsaved" | "conflict";

/**
 * The state of a file that stands with the disk as `disk`, with unsaved
 * edits or not; `diskMoved`: with edits, whether the disk's text is no
 * longer the one they began from.
 */
export function fileState(disk: DiskState, unsaved: boolean, diskMoved: boolean): FileState {
  if (unsaved) return disk === "gone" || diskMoved ? "conflict" : "unsaved";
  return disk === "inStep" ? "inStep" : "changed";
}

/** What the status line says of `state`; `gone`: the file is deleted or renamed. */
export function stateText(state: FileState, gone: boolean, kind: "text" | "image" = "text"): string {
  switch (state) {
    case "inStep":
      return "In step with the disk";
    case "changed":
      return gone
        ? kind === "image"
          ? "Deleted or renamed on disk: this image is gone"
          : "Deleted or renamed on disk: showing the last text read"
        : "Changed on disk: reloaded";
    case "unsaved":
      return "Unsaved changes";
    case "conflict":
      return gone
        ? "Conflict: deleted or renamed on disk while you edited"
        : "Conflict: changed on disk while you edited";
  }
}

/** The colors of `state` in the status line and the tree: unsaved and conflict each have their own. */
export const STATE_CLASS: Record<FileState, string> = {
  inStep: "text-muted-foreground",
  changed: "text-amber-700 dark:text-amber-300",
  unsaved: "text-sky-700 dark:text-sky-300",
  conflict: "text-red-700 dark:text-red-300",
};

/** The same states as dots in the file header. */
export const STATE_DOT_CLASS: Record<FileState, string> = {
  inStep: "bg-muted-foreground/60",
  changed: "bg-amber-500",
  unsaved: "bg-sky-500",
  conflict: "bg-red-500",
};

/** The notification of a conflict in `name`. */
export function conflictNotification(file: string, name: string, gone: boolean) {
  return {
    id: `conflict:${file}`,
    title: `Conflict in ${name}`,
    body: gone
      ? `${name} was deleted or renamed on disk while you edited it.`
      : `${name} changed on disk while you edited it.`,
  };
}

/**
 * Tells of conflicts while the app is not in front: `update` with the file
 * in conflict now (or `null`) sends `notify` once for a conflict that
 * appears while `active()` is false, and not again while it lasts. A
 * conflict that appeared while the app was in front was seen, and is not
 * told later either.
 */
export function conflictNotifier(active: () => boolean, notify: (file: string, gone: boolean) => void) {
  let current: string | null = null;
  return (conflict: { file: string; gone: boolean } | null) => {
    const file = conflict?.file ?? null;
    if (file === current) return;
    current = file;
    if (conflict && !active()) notify(conflict.file, conflict.gone);
  };
}
