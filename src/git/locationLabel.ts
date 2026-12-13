// What the location pill says: the branch in bold and, quietly, where it is.
// A folder named after its branch says nothing the branch does not, so it is
// left out, and a linked worktree is named by its repository instead.

export interface LocationFacts {
  /** The open folder. */
  folder: string;
  /** The repository's overview; null outside a repository (or before it is read). */
  repo: { root: string; mainRoot: string; branch: string | null; short: string } | null;
  /** The branch browsed read-only, when one is. */
  browsing: { name: string; short: string; ahead: number | null } | null;
  /** An Obsidian vault. */
  vault: boolean;
}

export interface LocationLabel {
  name: string;
  /** "" shows the branch alone. */
  detail: string;
}

function baseName(folder: string): string {
  return folder.replace(/\/+$/, "").split("/").pop() || folder;
}

/** Whether `folder` only repeats the end of `branch` (`work/T-1-x` and `T-1-x`). */
export function repeatsBranch(folder: string, branch: string): boolean {
  const name = folder.toLowerCase();
  const full = branch.toLowerCase();
  return full === name || full.endsWith(`/${name}`) || full.replace(/\//g, "-") === name;
}

export function locationLabel({ folder, repo, browsing, vault }: LocationFacts): LocationLabel {
  const own = baseName(folder);
  if (browsing) {
    const ahead = browsing.ahead ? `${browsing.ahead} ahead` : browsing.short;
    return { name: browsing.name, detail: `read-only · ${ahead}` };
  }
  if (!repo) return { name: own, detail: vault ? "vault · not a repository" : "not a repository" };
  const name = repo.branch ?? `detached at ${repo.short}`;
  if (repo.root !== repo.mainRoot) return { name, detail: `${baseName(repo.mainRoot)} · worktree` };
  return { name, detail: repeatsBranch(own, name) ? "" : own };
}
