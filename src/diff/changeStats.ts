// The lines each changed file gained and lost, the totals, and how far HEAD is
// ahead of a base branch. git counts tracked files (`--numstat`) and the Rust
// module parses that and counts untracked files, both off the UI thread.

import { GitParse, type LineStat } from "comonad-native";
import { type Base, baseCommit, type Change } from "./changes";
import type { Git } from "./git";

export interface ChangeStats {
  /** By the file's path in the folder; a binary file has -1. */
  lines: Map<string, { added: number; removed: number }>;
  added: number;
  removed: number;
  /** The commit a branch or commit base resolves to; null against HEAD. */
  commit: string | null;
  /** Commits HEAD has that the base branch lacks. */
  ahead: number | null;
}

export function statsOf(stats: readonly LineStat[], commit: string | null, ahead: number | null): ChangeStats {
  const lines = new Map<string, { added: number; removed: number }>();
  let added = 0;
  let removed = 0;
  for (const s of stats) {
    lines.set(s.path, { added: s.added, removed: s.removed });
    if (s.added > 0) added += s.added;
    if (s.removed > 0) removed += s.removed;
  }
  return { lines, added, removed, commit, ahead };
}

/** The open folder's stats against `base`; null when git cannot say. */
export async function readStats(git: Git, folder: string, base: Base, changes: readonly Change[]): Promise<ChangeStats | null> {
  try {
    let commit: string | null = null;
    if (base.kind !== "head") {
      const found = await baseCommit(git, base);
      if ("message" in found) return null;
      commit = found.hash;
    }
    const [prefix, numstat] = await Promise.all([
      git(["rev-parse", "--show-prefix"]),
      git(["diff", "--numstat", "-z", "-M", commit ?? "HEAD", "--", "."]),
    ]);
    if (prefix.code !== 0) return null;
    const tracked = numstat.code === 0 ? await GitParse.numstat(numstat.stdout, prefix.stdout.replace(/\n$/, "")) : [];
    const counted = new Set(tracked.map((s) => s.path));
    const rest = changes.filter((c) => (c.kind === "untracked" || c.kind === "added") && !counted.has(c.path)).map((c) => c.path);
    const untracked = rest.length > 0 ? await GitParse.countLines(folder, rest) : [];
    let ahead: number | null = null;
    if (base.kind === "branch" && commit) {
      const count = await git(["rev-list", "--count", `${commit}..HEAD`]);
      if (count.code === 0) ahead = Number(count.stdout.trim());
    }
    return statsOf([...tracked, ...untracked], commit, ahead);
  } catch {
    return null;
  }
}
