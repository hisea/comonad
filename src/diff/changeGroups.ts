// The Changes list's groups: the files under their folder, the folder written
// once. A folder with a single file under an already listed folder joins it,
// written as `sub/name`; files at the top come last, under "Root".

import type { Change } from "./changes";

export interface ChangeEntry {
  change: Change;
  /** The file's name, with the folders between it and its group. */
  name: string;
}

export interface ChangeGroup {
  /** "" for the files at the top. */
  folder: string;
  entries: ChangeEntry[];
}

function split(path: string): [string, string] {
  const at = path.lastIndexOf("/");
  return at < 0 ? ["", path] : [path.slice(0, at), path.slice(at + 1)];
}

export function groupChanges(changes: readonly Change[]): ChangeGroup[] {
  const folders = new Map<string, ChangeEntry[]>();
  for (const change of changes) {
    const [folder, name] = split(change.path);
    const entries = folders.get(folder);
    if (entries) entries.push({ change, name });
    else folders.set(folder, [{ change, name }]);
  }
  // Deepest first, so a lone file climbs to the nearest listed folder.
  for (const folder of [...folders.keys()].sort((a, b) => b.length - a.length)) {
    const entries = folders.get(folder)!;
    if (folder === "" || entries.length !== 1) continue;
    for (let parent = split(folder)[0]; parent !== ""; parent = split(parent)[0]) {
      const into = folders.get(parent);
      if (!into) continue;
      into.push({ change: entries[0].change, name: entries[0].change.path.slice(parent.length + 1) });
      folders.delete(folder);
      break;
    }
  }
  return [...folders]
    .sort(([a], [b]) => (a === "" ? 1 : b === "" ? -1 : a < b ? -1 : 1))
    .map(([folder, entries]) => ({ folder, entries }));
}
