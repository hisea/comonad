// The folder's symbol index, built in `comonad-native` on first need and kept
// current there from filesystem events. A browsed branch has an index of its
// own, read from the commit's git objects.

import { type IndexStatus, SymbolIndex } from "comonad-native";
import { NUL } from "../app/nulChar";

export interface FolderIndex {
  readonly id: string;
  readonly ready: Promise<IndexStatus>;
}

export interface FolderIndexes {
  /** The index of `root` as it is on disk, or with `rev` of that commit. */
  get(root: string, rev: string): FolderIndex;
  dispose(): void;
}

let nextIndex = 0;

export function folderIndexes(): FolderIndexes {
  const built = new Map<string, FolderIndex>();
  const close = (index: FolderIndex) => void SymbolIndex.close(index.id).catch(() => {});
  return {
    get(root, rev) {
      const key = `${root}${NUL}${rev}`;
      let index = built.get(key);
      if (index) return index;
      // One commit's index at a time: the last branch browsed is not needed again.
      for (const [other, old] of built) {
        if (rev !== "" && !other.endsWith(NUL)) {
          built.delete(other);
          close(old);
        }
      }
      const id = `symbols-${Date.now()}-${nextIndex++}`;
      const ready = SymbolIndex.build(id, root, rev);
      index = { id, ready };
      built.set(key, index);
      ready.catch((e) => {
        console.warn("symbol index", e);
        if (built.get(key)?.id === id) built.delete(key);
      });
      return index;
    },
    dispose() {
      for (const index of built.values()) close(index);
      built.clear();
    },
  };
}
