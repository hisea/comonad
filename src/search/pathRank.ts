// Quick Open's path ranking, in Rust (`QuickOpen`, with nucleo): the file
// list is kept there between keystrokes, and only the best matches come back
// to draw. TSX never loops over 100,000 paths while the user types.

import { QuickOpen as NativeQuickOpen } from "comonad-native";
import type { RankedPath } from "./fuzzy";

let next = 0;

/** A file list kept in Rust, ready to rank queries against. */
export interface PathRanker {
  /** The best `limit` paths for `query`, best first. */
  rank(query: string, limit: number): Promise<RankedPath[]>;
  /** Forgets the list. */
  dispose(): void;
}

/** Keeps `paths` in Rust for ranking; resolves once they are there. */
export async function openPathRanker(paths: readonly string[]): Promise<PathRanker> {
  const id = `paths-${Date.now()}-${next++}`;
  await NativeQuickOpen.begin(id, [...paths]);
  let done = false;
  return {
    rank: (query, limit) => NativeQuickOpen.rank(id, query, limit),
    dispose() {
      if (done) return;
      done = true;
      NativeQuickOpen.finish(id);
    },
  };
}
