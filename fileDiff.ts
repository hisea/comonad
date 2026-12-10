// The two sides of a changed file's diff: the file as it was at the base,
// read from git, and the file as it is on disk. Both are followed: the file
// through `openFile`'s polls, the base by asking git about once a second
// which blob it is, and reading it again only when that changes.

import { cleanup, computed, signal } from "nsh";
import type { DiffHunk } from "nsh/base";
import path from "path";
import { type Base, type Change, baseCommit } from "./changes";
import type { Git } from "./git";
import { openFile } from "./openFile";

/** Past this many bytes, or lines, on either side, the diff shows a note instead. */
export const MAX_DIFF_BYTES = 5 * 1024 * 1024;
export const MAX_DIFF_LINES = 100_000;

/** One side of the diff. `absent`: there is no file on that side (added, or deleted). */
export type Side =
  | { kind: "text"; text: string }
  | { kind: "absent" }
  | { kind: "binary" }
  | { kind: "huge" }
  | { kind: "error"; message: string };

/** What a diff shows: both texts, or why it cannot. */
export type DiffContent =
  | { kind: "texts"; oldText: string; newText: string }
  | { kind: "binary" }
  | { kind: "huge" }
  | { kind: "error"; message: string };

function lineCount(text: string): number {
  let n = 1;
  for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1)) n++;
  return n;
}

/** `text` as a side, or `huge` when it is too large to diff. */
export function textSide(text: string): Side {
  if (text.length > MAX_DIFF_BYTES || lineCount(text) > MAX_DIFF_LINES) return { kind: "huge" };
  return { kind: "text", text };
}

/** What the diff of two sides shows; `null` while one is still being read. */
export function diffContent(oldSide: Side | null, newSide: Side | null): DiffContent | null {
  if (!oldSide || !newSide) return null;
  for (const s of [oldSide, newSide]) if (s.kind === "error") return s;
  if (oldSide.kind === "binary" || newSide.kind === "binary") return { kind: "binary" };
  if (oldSide.kind === "huge" || newSide.kind === "huge") return { kind: "huge" };
  const text = (s: Side) => (s.kind === "text" ? s.text : "");
  return { kind: "texts", oldText: text(oldSide), newText: text(newSide) };
}

/** git's `<rev>:<path>` for a path relative to the open folder (git runs with `-C` there). */
export function blobSpec(rev: string, relative: string): string {
  return `${rev}:${relative.startsWith("../") ? relative : `./${relative}`}`;
}

/** The commit `base` names now, or why it names none. */
async function baseRev(git: Git, base: Base): Promise<{ rev: string } | { message: string }> {
  if (base.kind === "head") return { rev: "HEAD" };
  const c = await baseCommit(git, base);
  return "hash" in c ? { rev: c.hash } : c;
}

/**
 * The blob of `change`'s file at `base`: its id, or `null` when the base has
 * no such file (or there is no commit yet).
 */
export async function baseBlob(git: Git, base: Base, change: Change): Promise<{ id: string | null } | { message: string }> {
  if (change.kind === "added") return { id: null };
  const r = await baseRev(git, base);
  if ("message" in r) return r;
  const out = await git(["rev-parse", "--verify", "--quiet", blobSpec(r.rev, change.from ?? change.path)]);
  return { id: out.code === 0 ? out.stdout.trim() || null : null };
}

/** Reads blob `id` as a side: its size first, so a huge one is never read. */
export async function readBlob(git: Git, id: string): Promise<Side> {
  const size = await git(["cat-file", "-s", id]);
  if (size.code !== 0) return { kind: "error", message: size.stderr.trim() || `Cannot read ${id}` };
  if (Number(size.stdout.trim()) > MAX_DIFF_BYTES) return { kind: "huge" };
  const blob = await git(["cat-file", "blob", id]);
  if (blob.code !== 0) return { kind: "error", message: blob.stderr.trim() || `Cannot read ${id}` };
  if (blob.stdout.includes("\0")) return { kind: "binary" };
  return textSide(blob.stdout);
}

/** How often the base is asked about, in milliseconds. */
export const BASE_POLL_MS = 1000;

export interface FileDiff {
  /** What the diff shows now, `null` until both sides are read (reactive). */
  content(): DiffContent | null;
}

/**
 * Follows the diff of `change` (in `folder`) against `base` until the owner
 * ends: the file on disk, and the base's version of it.
 */
export function followFileDiff(git: Git, folder: string, change: Change, base: Base, pollMs = BASE_POLL_MS): FileDiff {
  const oldSide = signal<Side | null>(null);

  // The new side: the file on disk, unless it was deleted.
  let newSide: () => Side | null;
  if (change.kind === "deleted") {
    newSide = () => ({ kind: "absent" });
  } else {
    const file = openFile(path.join(folder, ...change.path.split("/")));
    cleanup(() => file.close());
    newSide = computed((): Side | null => {
      const c = file.content();
      if (!c) return null;
      if (c.kind === "text") return textSide(c.text);
      if (c.kind === "binary") return { kind: "binary" };
      if (c.kind === "tooLarge") return { kind: "huge" };
      return { kind: "error", message: `Cannot read the file: ${c.message}` };
    });
  }

  // The old side: read again only when the base's blob changes.
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let seen: string | null | undefined;
  const poll = async () => {
    try {
      const blob = await baseBlob(git, base, change);
      if (stopped) return;
      if ("message" in blob) {
        seen = undefined;
        oldSide.set({ kind: "error", message: blob.message });
      } else if (blob.id !== seen) {
        const side: Side = blob.id === null ? { kind: "absent" } : await readBlob(git, blob.id);
        if (stopped) return;
        seen = blob.id;
        oldSide.set(side);
      }
    } catch (e) {
      const err = e as { code?: string; message?: string };
      if (!stopped && oldSide() === null) oldSide.set({ kind: "error", message: `Cannot run git: ${err.code ?? err.message ?? String(e)}` });
    } finally {
      if (!stopped) timer = setTimeout(() => void poll(), pollMs);
    }
  };
  void poll();
  cleanup(() => {
    stopped = true;
    clearTimeout(timer);
  });

  const content = computed(() => diffContent(oldSide(), newSide()));
  return { content };
}

/**
 * Of a diff's changes (`hunks`, read again after a refresh), the one that
 * best matches `anchor`, a change of the diff before: by where they start in
 * the text that stayed the same (the old one when `oldKept`).
 */
export function nearestHunk(hunks: readonly DiffHunk[], anchor: DiffHunk, oldKept: boolean): number | null {
  if (hunks.length === 0) return null;
  const at = (h: DiffHunk) => (oldKept ? h.oldStart : h.newStart);
  let best = 0;
  for (let i = 1; i < hunks.length; i++) {
    if (Math.abs(at(hunks[i]) - at(anchor)) < Math.abs(at(hunks[best]) - at(anchor))) best = i;
  }
  return best;
}
