// The two sides of a changed file's diff: the file as it was at the base,
// read from git, and the file as it is on disk. Both are followed: the file
// through `openFile`'s polls, the base by asking git about once a second
// which blob it is, and reading it again only when that changes.

import { cleanup, computed, signal } from "nsh";
import type { DiffHunk } from "nsh/base";
import path from "path";
import { type Base, type Change, baseCommit } from "./changes";
import type { Git } from "./git";
import { openFile } from "../files/openFile";
import { NUL } from "../app/nulChar";

/** Past this many bytes, or lines, on either side, the diff shows a note instead. */
export const MAX_DIFF_BYTES = 5 * 1024 * 1024;
export const MAX_DIFF_LINES = 100_000;

/**
 * One side of the diff. `absent`: there is no file on that side (added, or
 * deleted). `bom`: the file starts with a UTF-8 byte order mark, which `text`
 * leaves out.
 */
export type Side =
  | { kind: "text"; text: string; bom?: true }
  | { kind: "absent" }
  | { kind: "binary" }
  | { kind: "huge" }
  | { kind: "error"; message: string };

/** What a diff shows: both texts, or why it cannot. */
export type DiffContent =
  /** `bom`: a byte order mark was added or removed (with the file, too). */
  | { kind: "texts"; oldText: string; newText: string; bom?: "added" | "removed" }
  | { kind: "binary" }
  | { kind: "huge" }
  | { kind: "error"; message: string };

function lineCount(text: string): number {
  let n = 1;
  for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1)) n++;
  return n;
}

/** The length of `text` in UTF-8 bytes (a lone surrogate counts as U+FFFD's 3, as an encoder writes it). */
export function utf8Length(text: string): number {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length && (text.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {
      n += 4;
      i++;
    } else n += 3;
  }
  return n;
}

/**
 * `text` as a side, or `huge` when it is too large to diff: over
 * `MAX_DIFF_BYTES` in UTF-8, the byte order mark `text` left out counted (3
 * bytes), or over `MAX_DIFF_LINES`.
 */
export function textSide(text: string, bom = false): Side {
  const limit = MAX_DIFF_BYTES - (bom ? 3 : 0);
  // Each UTF-16 unit is at most 3 bytes: a text short enough is not counted byte by byte.
  const tooLarge = text.length > limit || (text.length * 3 > limit && utf8Length(text) > limit);
  if (tooLarge || lineCount(text) > MAX_DIFF_LINES) return { kind: "huge" };
  return bom ? { kind: "text", text, bom: true } : { kind: "text", text };
}

/** What the diff of two sides shows; `null` while one is still being read. */
export function diffContent(oldSide: Side | null, newSide: Side | null): DiffContent | null {
  if (!oldSide || !newSide) return null;
  for (const s of [oldSide, newSide]) if (s.kind === "error") return s;
  if (oldSide.kind === "binary" || newSide.kind === "binary") return { kind: "binary" };
  if (oldSide.kind === "huge" || newSide.kind === "huge") return { kind: "huge" };
  const text = (s: Side) => (s.kind === "text" ? s.text : "");
  const texts = { kind: "texts" as const, oldText: text(oldSide), newText: text(newSide) };
  // An absent side has no mark: a file added with one adds it, a file deleted with one removes it.
  const hasBom = (s: Side) => s.kind === "text" && s.bom === true;
  if (hasBom(oldSide) === hasBom(newSide)) return texts;
  return { ...texts, bom: hasBom(newSide) ? "added" : "removed" };
}

/** git's `<rev>:<path>` for a path relative to the open folder (git runs with `-C` there). */
export function blobSpec(rev: string, relative: string): string {
  return `${rev}:${relative.startsWith("../") ? relative : `./${relative}`}`;
}

/** The blob of `relative` at `rev`: its id, or `null` when that revision has no such file. */
export async function revBlob(git: Git, rev: string, relative: string): Promise<{ id: string | null } | { message: string }> {
  const out = await git(["rev-parse", "--verify", "--quiet", blobSpec(rev, relative)]);
  if (out.code === 0) return { id: out.stdout.trim() || null };
  return { id: null };
}

/** The commit `base` names now, or why it names none. */
export async function baseRev(git: Git, base: Base): Promise<{ rev: string } | { message: string }> {
  if (base.kind === "head") return { rev: "HEAD" };
  const c = await baseCommit(git, base);
  return "hash" in c ? { rev: c.hash } : c;
}

/**
 * The blob of `change`'s file at `base`: its id, or `null` when the base has
 * no such file (or there is no commit yet).
 */
export async function baseBlob(git: Git, base: Base, change: Change): Promise<{ id: string | null } | { message: string }> {
  if (change.kind === "added" || change.kind === "untracked") return { id: null };
  const r = await baseRev(git, base);
  if ("message" in r) return r;
  const out = await git(["rev-parse", "--verify", "--quiet", blobSpec(r.rev, change.from ?? change.path)]);
  return { id: out.code === 0 ? out.stdout.trim() || null : null };
}

/** The id git gives a blob of `text`, in a repository hashing with `algorithm`. */
function blobId(text: string, algorithm: "sha1" | "sha256"): string {
  return crypto.createHash(algorithm).update(`blob ${utf8Length(text)}${NUL}`).update(text).digest("hex");
}

/**
 * Reads blob `id` as a side: its size first, so a huge one is never read.
 *
 * git's output comes decoded as UTF-8, invalid bytes replaced with U+FFFD,
 * so bytes that are not UTF-8 show as text of another length than the blob's,
 * or, when the replacement is as long as the bytes it replaced, as a U+FFFD
 * that is itself valid text. The first makes the blob binary. For the second,
 * a text holding U+FFFD is binary unless its blob id is the blob's, as it is
 * for a text that really holds U+FFFD. A NUL byte is binary too, as the
 * working file is when it does not decode (`readFileContent`).
 */
export async function readBlob(git: Git, id: string): Promise<Side> {
  const size = await git(["cat-file", "-s", id]);
  if (size.code !== 0) return { kind: "error", message: size.stderr.trim() || `Cannot read ${id}` };
  const bytes = Number(size.stdout.trim());
  if (bytes > MAX_DIFF_BYTES) return { kind: "huge" };
  const blob = await git(["cat-file", "blob", id]);
  if (blob.code !== 0) return { kind: "error", message: blob.stderr.trim() || `Cannot read ${id}` };
  const text = blob.stdout;
  if (text.includes(NUL) || utf8Length(text) !== bytes) return { kind: "binary" };
  if (text.includes("\uFFFD") && blobId(text, id.length === 64 ? "sha256" : "sha1") !== id) return { kind: "binary" };
  // A byte order mark is left out, as the working file's reader leaves it out.
  return text.startsWith("\uFEFF") ? textSide(text.slice(1), true) : textSide(text);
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
export function followFileDiff(
  git: Git,
  folder: string,
  change: Change,
  base: Base,
  pollMs = BASE_POLL_MS,
  newRev?: string,
  /** The file's unsaved text, shown as the new side in place of the disk's while there is one. */
  unsaved?: () => string | null,
): FileDiff {
  const oldSide = signal<Side | null>(null);
  const revSide = signal<Side | null>(null);

  // The new side: a branch's file from git objects, or the file on disk.
  let newSide: () => Side | null;
  if (newRev) {
    newSide = () => revSide();
  } else if (change.kind === "deleted") {
    newSide = () => ({ kind: "absent" });
  } else {
    const file = openFile(path.join(folder, ...change.path.split("/")));
    cleanup(() => file.close());
    newSide = computed((): Side | null => {
      const c = file.content();
      if (!c) return null;
      if (c.kind === "text") return textSide(c.text, c.bom === true);
      if (c.kind === "binary") return { kind: "binary" };
      if (c.kind === "image") return { kind: "binary" };
      if (c.kind === "tooLarge") return { kind: "huge" };
      return { kind: "error", message: `Cannot read the file: ${c.message}` };
    });
  }

  // The old side: read again only when the base's blob changes.
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let seen: string | null | undefined;
  let seenNew: string | null | undefined;
  const poll = async () => {
    try {
      if (newRev) {
        const next = change.kind === "deleted" ? { id: null } : await revBlob(git, newRev, change.path);
        if ("message" in next) {
          seenNew = undefined;
          revSide.set({ kind: "error", message: next.message });
        } else if (next.id !== seenNew) {
          const side: Side = next.id === null ? { kind: "absent" } : await readBlob(git, next.id);
          if (stopped) return;
          seenNew = next.id;
          revSide.set(side);
        }
      }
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

  const content = computed(() => {
    const edited = unsaved?.() ?? null;
    return diffContent(oldSide(), edited === null ? newSide() : textSide(edited));
  });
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
