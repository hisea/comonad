// Where a folder's annotations belong: the repository and branch its set is
// for, or the folder itself outside a repository. The app and `comonad-mcp`
// resolve a folder the same way (in `ext/comonad-native/src/scope.rs`), so an
// agent sees only the set of the branch it works on. Worktrees and branches
// never mix: the store keeps one file per scope.

import { GitRepo } from "comonad-native";
import { decodeText } from "../files/file";

/** The folder's annotation scope, as the native resolver gives it. */
export interface Scope {
  /** `ok`, `not-repo` or `error`. */
  state: "ok" | "not-repo" | "error" | string;
  /** Why there is no repository, when there is none or it could not be read. */
  message: string;
  /** `repo` or `folder`. */
  kind: "repo" | "folder";
  /** The repository's common git directory, absolute; empty outside one. */
  repo: string;
  /** The folder asked about. */
  folder: string;
  /** The worktree root the folder is in; the folder itself outside a repo. */
  root: string;
  /** The branch checked out; `null` on a detached HEAD. */
  branch: string | null;
  detached: boolean;
  /** The commit HEAD points at; empty in an empty repository. */
  commit: string;
  short: string;
}

/** The scope of a folder outside a git repository (or one git could not read). */
export function folderScope(folder: string, message = ""): Scope {
  return {
    state: message ? "error" : "not-repo",
    message,
    kind: "folder",
    repo: "",
    folder,
    root: folder,
    branch: null,
    detached: false,
    commit: "",
    short: "",
  };
}

/** `folder` without a trailing separator. */
function clean(folder: string): string {
  return folder.length > 1 ? folder.replace(/[\\/]+$/, "") : folder;
}

/** Resolves `folder` to its scope through git, in `comonad-native`. */
export async function resolveScope(folder: string): Promise<Scope> {
  try {
    const s = await GitRepo.scope(folder);
    return {
      state: s.state,
      message: s.message,
      kind: s.kind === "repo" ? "repo" : "folder",
      repo: s.repo,
      folder: s.folder || clean(folder),
      root: s.root || clean(folder),
      branch: s.branch ?? null,
      detached: s.detached,
      commit: s.commit,
      short: s.short,
    };
  } catch (e) {
    return folderScope(clean(folder), e instanceof Error ? e.message : String(e));
  }
}

/** The scope of `branch` read from git objects, in the repository `base` names. */
export function branchScope(
  base: Scope,
  folder: string,
  branch: string,
  commit: string,
  short: string,
): Scope {
  return {
    ...base,
    kind: base.kind,
    folder,
    branch,
    detached: false,
    commit,
    short,
    state: base.state,
  };
}

/** What tells two annotation sets apart: the key names the store file. */
export function scopeKey(scope: Scope): string {
  if (scope.kind !== "repo") return scope.folder;
  return scope.branch !== null
    ? `repo:${scope.repo}#branch:${scope.branch}`
    : `repo:${scope.repo}#commit:${scope.commit}`;
}

/** The words the panel shows for `scope`: the branch, or the commit when detached. */
export function scopeLabel(scope: Scope): string {
  if (scope.kind !== "repo") {
    const end = scope.folder.replace(/[\\/]+$/, "").split(/[\\/]/).pop();
    return end || scope.folder;
  }
  return scope.branch ?? `detached at ${scope.short || scope.commit.slice(0, 8)}`;
}

/** The branch names that exist in `folder`'s repository: a deleted branch is not among them. */
export async function existingBranches(folder: string): Promise<string[]> {
  try {
    const o = await GitRepo.overview(folder);
    return o.state === "ok" ? o.branches.map((b) => b.name) : [];
  } catch {
    return [];
  }
}

/** The base64 bytes a native git object carries. */
function bytesOf(base64: string): Uint8Array {
  if (base64.length === 0) return new Uint8Array(0);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/**
 * The text of `relative` at `commit` in `folder`'s repository, for an older
 * branch's set whose files are not the worktree's; `null` when it is not text
 * there.
 */
export async function textAtCommit(folder: string, commit: string, relative: string): Promise<string | null> {
  try {
    const [object] = await GitRepo.blobs(folder, [`${commit}:${relative}`]);
    if (!object?.found) return null;
    return decodeText(bytesOf(object.data));
  } catch {
    return null;
  }
}
