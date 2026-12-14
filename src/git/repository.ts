// The repository the open folder is in: its worktrees, local branches and
// remote branches, and the commit each points at. Git runs and parses in
// `ext/comonad-native` (`GitRepo.overview`), off the UI thread: a repository
// with thousands of branches or worktrees never loops in QuickJS.

import { GitRepo } from "comonad-native";
import path from "path";
import type { Git, GitOutput } from "../diff/git";
import { NUL } from "../app/nulChar";

/** The last commit of a branch or worktree, as the picker shows it. */
export interface CommitInfo {
  subject: string;
  author: string;
  /** Relative to now, as git writes it ("2 days ago"). */
  date: string;
  sha: string;
  short: string;
}

/** A local or remote branch. */
export interface BranchInfo {
  name: string;
  remote: boolean;
  current: boolean;
  commit: CommitInfo;
}

/** A worktree of the repository. */
export interface WorktreeInfo {
  path: string;
  branch: string | null;
  detached: boolean;
  bare: boolean;
  head: string;
  short: string;
  /** Its folder is gone: a pruned worktree, or one deleted on disk. */
  missing: boolean;
  /** Why git calls it prunable, when it does. */
  prunable: string;
  /** Uncommitted files (staged, unstaged and untracked together). */
  dirty: number;
}

/** What the repository is, as the picker and the location pill see it. */
export interface RepositoryOverview {
  /** The worktree root the folder is in. */
  root: string;
  /** The primary checkout's root (`root` itself when the folder is in it). */
  mainRoot: string;
  head: string;
  short: string;
  /** The branch HEAD is on; `null` when detached. */
  branch: string | null;
  detached: boolean;
  worktrees: WorktreeInfo[];
  branches: BranchInfo[];
  remotes: BranchInfo[];
}

export interface RepositoryResult {
  overview: RepositoryOverview | null;
  /** Why there is no repository to show, when there is none. */
  message: string;
  /** The folder is not in a git repository at all. */
  notRepo: boolean;
}

function commitOf(c: { subject: string; author: string; date: string; sha: string; short: string }): CommitInfo {
  return { subject: c.subject, author: c.author, date: c.date, sha: c.sha, short: c.short };
}

/** Reads the worktrees and branches of `folder` through the native module. */
export async function readRepository(folder: string): Promise<RepositoryResult> {
  try {
    const o = await GitRepo.overview(folder);
    if (o.state !== "ok") {
      return { overview: null, message: o.message, notRepo: o.state === "not-repo" };
    }
    return {
      overview: {
        root: o.root,
        mainRoot: o.mainRoot,
        head: o.head,
        short: o.short,
        branch: o.branch ?? null,
        detached: o.detached,
        worktrees: o.worktrees.map((w) => ({
          path: w.path,
          branch: w.branch ?? null,
          detached: w.detached,
          bare: w.bare,
          head: w.head,
          short: w.short,
          missing: w.missing,
          prunable: w.prunable,
          dirty: w.dirty,
        })),
        branches: o.branches.map((b) => ({ name: b.name, remote: b.remote, current: b.current, commit: commitOf(b.commit) })),
        remotes: o.remotes.map((b) => ({ name: b.name, remote: b.remote, current: b.current, commit: commitOf(b.commit) })),
      },
      message: "",
      notRepo: false,
    };
  } catch (e) {
    const err = e as { message?: string; code?: string };
    return { overview: null, message: err.message ?? err.code ?? String(e), notRepo: false };
  }
}

/** A worktree's folder name, for the location pill and the picker. */
export function worktreeName(folder: string): string {
  return path.basename(folder.replace(/\/+$/, "")) || folder;
}

/** Whether a worktree is one an agent tool made, in its own folder. */
export function isAgentWorktree(folder: string): boolean {
  return ["operad-worktrees", "claude/worktrees", "codex/worktrees", "cursor/worktrees"].some((tool) => folder.includes(`/.${tool}/`));
}

/** A branch as git names it, checked to be a ref and not an option. */
export function safeBranch(name: string): string | null {
  if (name.length === 0 || name.startsWith("-") || name.includes(NUL)) return null;
  return name;
}

/** The worktree, other than `current`, that has `branch` checked out; `null` when none does. */
export function otherWorktreeFor(
  overview: RepositoryOverview | null,
  branch: string,
  current: string | null,
): WorktreeInfo | null {
  if (!overview) return null;
  return overview.worktrees.find((w) => w.branch === branch && w.path !== current) ?? null;
}

/** The first line of git's error, as the user should see it. */
export function gitError(out: GitOutput, fallback: string): string {
  const line = out.stderr.split("\n").find((l) => l.trim() !== "");
  return (line ?? fallback).replace(/^(fatal|error): /, "");
}

/** Checks `branch` out in `folder`; says what happened, with git's own words when it refused. */
export async function checkoutBranch(git: Git, branch: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const name = safeBranch(branch);
  if (!name) return { ok: false, message: `Not a branch: ${branch}` };
  try {
    const out = await git(["checkout", name]);
    if (out.code === 0) return { ok: true };
    return { ok: false, message: gitError(out, `Cannot check out ${name}`) };
  } catch (e) {
    const err = e as { code?: string; message?: string };
    return { ok: false, message: err.code === "ENOENT" ? "git is not installed or not on the PATH" : err.message ?? String(e) };
  }
}

/** A place chosen lately, remembered in memory so the picker offers it first. */
interface RecentPlace {
  kind: "worktree" | "branch" | "remote";
  key: string;
  at: number;
}

const recentPlaces: RecentPlace[] = [];
const RECENT_LIMIT = 12;

/** Remembers `kind`/`key` as chosen just now. */
export function rememberPlace(kind: RecentPlace["kind"], key: string): void {
  const at = Date.now();
  const kept = recentPlaces.filter((p) => p.kind !== kind || p.key !== key);
  kept.unshift({ kind, key, at });
  recentPlaces.splice(0, recentPlaces.length, ...kept.slice(0, RECENT_LIMIT));
}

/** How recently `kind`/`key` was chosen: larger is more recent, 0 when never. */
export function placeRecency(kind: RecentPlace["kind"], key: string): number {
  return recentPlaces.find((p) => p.kind === kind && p.key === key)?.at ?? 0;
}

/** The keys of `kind` chosen lately, most recent first, for the native picker's order. */
export function recentPlacesOf(kind: RecentPlace["kind"]): string[] {
  return recentPlaces.filter((p) => p.kind === kind).map((p) => p.key);
}
