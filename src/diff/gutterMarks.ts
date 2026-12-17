// The code view's change marks: which lines of the file's text, unsaved edits
// included, differ from the comparison base. The base's version is read from
// git and followed (a commit, a checkout); the line diff is the diff view's
// own, in Rust (`Diffs.within`, which first checks the text's size), off the UI
// thread.

import { cleanup, computed, effect, linkedSignal, untracked } from "nsh";
import { Diffs } from "comonad-native";
import { editorText } from "../files/edit";
import { type Base, baseName } from "./changes";
import { BASE_POLL_MS, baseRev, blobSpec, MAX_DIFF_BYTES, MAX_DIFF_LINES, readBlob } from "./fileDiff";
import type { Git } from "./git";

export type MarkKind = "added" | "modified" | "deleted";

/** One changed stretch of the text. */
export interface MarkHunk {
  kind: MarkKind;
  /** Its lines in the text, from 0, `to` not included; `from === to` for deleted lines, gone before line `from`. */
  from: number;
  to: number;
  /** How many lines were added, modified or deleted. */
  count: number;
  /** How many lines of the base's version it replaces. */
  oldLines: number;
  /** Where it starts in the base's version, which no edit moves: how the diff view finds it. */
  oldStart: number;
}

/** What the marks are measured against. */
export interface Compare {
  git: Git;
  /** The folder git runs in: paths are relative to it. */
  folder: string;
  /** The base; `null` when there is none (not a repository, or a branch's base not yet known). */
  base(): Base | null;
  /** How the base is named in a mark's tooltip. */
  label(): string;
  /** The text is a branch's, read from git objects: a file the base lacks is new, not untracked. */
  browsing(): boolean;
  /** A renamed file's path at the base. */
  from(relative: string): string | undefined;
}

export function markHunks(
  hunks: readonly { oldStart: number; oldLines: number; newStart: number; newLines: number }[],
): MarkHunk[] {
  return hunks.map((h) => ({
    kind: h.newLines === 0 ? "deleted" : h.oldLines === 0 ? "added" : "modified",
    from: h.newStart,
    to: h.newStart + h.newLines,
    count: h.newLines === 0 ? h.oldLines : h.newLines,
    oldLines: h.oldLines,
    oldStart: h.oldStart,
  }));
}

function sameMarks(a: readonly MarkHunk[], b: readonly MarkHunk[]): boolean {
  return (
    a.length === b.length &&
    a.every((m, i) => {
      const n = b[i];
      return m.kind === n.kind && m.from === n.from && m.to === n.to && m.count === n.count && m.oldLines === n.oldLines && m.oldStart === n.oldStart;
    })
  );
}

/** A mark's tooltip: "3 lines added · against HEAD". */
export function markLabel(mark: MarkHunk, base: string): string {
  return `${mark.count} ${mark.count === 1 ? "line" : "lines"} ${mark.kind} · against ${base}`;
}

/**
 * The base's version of `relative` as the editor would hold it: "" for a file
 * the base does not have, `null` for one with no marks (untracked, outside a
 * repository, binary, too large).
 */
export async function readBaseText(
  git: Git,
  base: Base,
  relative: string,
  options: { from?: string; browsing?: boolean; seen?: { id: string | null; text: string | null } } = {},
): Promise<{ id: string | null; text: string | null }> {
  const none = { id: null, text: null };
  const rev = await baseRev(git, base);
  if ("message" in rev) return none;
  const out = await git(["rev-parse", "--verify", "--quiet", blobSpec(rev.rev, options.from ?? relative)]);
  const id = out.code === 0 ? out.stdout.trim() : "";
  if (id) {
    if (options.seen?.id === id) return options.seen;
    const side = await readBlob(git, id);
    return { id, text: side.kind === "text" ? editorText(side.text) : null };
  }
  if (options.browsing) return { id: null, text: "" };
  // Not at the base: a tracked file is new since then, any other has no marks.
  const tracked = await git(["ls-files", "--error-unmatch", "--", relative]);
  return tracked.code === 0 ? { id: null, text: "" } : none;
}

/**
 * The marks of the file `relative`, whose text is `text`, against `compare`'s
 * base, until the owner ends. The base is asked about once a second, and at
 * once when it changes; the text is diffed as it changes, one diff at a time.
 * `extraBytes` is what the file holds beyond `text` in UTF-8 (CRLF endings, a
 * byte order mark): it counts toward the diff's size limit, as in the diff view.
 */
export function followGutterMarks(
  compare: () => Compare | null,
  relative: string,
  text: () => string,
  extraBytes: () => number,
): { marks(): MarkHunk[]; removed(mark: MarkHunk): string[] } {
  // What the base is, as one string: the reading starts over only when it changes.
  const key = computed(() => {
    const c = compare();
    const base = c?.base();
    return c && base ? JSON.stringify([c.folder, base.kind, baseName(base), c.from(relative) ?? null]) : "";
  });
  const baseText = linkedSignal((): string | null => {
    key();
    return null;
  });
  // The marks, and the base's text they were diffed against.
  const none = { list: [] as MarkHunk[], base: "" };
  const marks = linkedSignal(() => {
    key();
    return none;
  });
  // None without a base, or for a text too long to diff: a text has at least
  // as many bytes as UTF-16 units, so the longest are not handed over at all.
  const shownMarks = computed(() => (baseText() === null || text().length > MAX_DIFF_BYTES ? none : marks()));
  // Its lines, split once: only the removed ones shown in the code view ask.
  let split: { base: string; lines: string[] } | null = null;
  const baseLines = (base: string) => (split?.base === base ? split : (split = { base, lines: base.split("\n") })).lines;
  let stopped = false;
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => {
    stopped = true;
    clearTimeout(timer);
  });

  effect(() => {
    const next = key();
    const mine = ++generation;
    clearTimeout(timer);
    if (!next) return;
    let seen: { id: string | null; text: string | null } | undefined;
    const poll = async () => {
      const c = untracked(compare);
      const base = c && untracked(() => c.base());
      if (!c || !base) return;
      try {
        const read = await readBaseText(c.git, base, relative, {
          from: untracked(() => c.from(relative)),
          browsing: untracked(() => c.browsing()),
          seen,
        });
        if (stopped || mine !== generation) return;
        seen = read;
        baseText.set(read.text);
      } catch (e) {
        console.warn("change marks", e);
      }
      if (!stopped && mine === generation) timer = setTimeout(() => void poll(), BASE_POLL_MS);
    };
    void poll();
  });

  let running = false;
  let again = false;
  const diff = async () => {
    again = true;
    if (running) return;
    running = true;
    while (again && !stopped) {
      again = false;
      const before = untracked(baseText);
      const now = untracked(text);
      if (before === null || now.length > MAX_DIFF_BYTES) continue;
      try {
        // Over the limit in UTF-8 bytes (or lines), nothing is diffed.
        const maxBytes = Math.max(0, MAX_DIFF_BYTES - untracked(extraBytes));
        const result = await Diffs.within(before, now, maxBytes, MAX_DIFF_LINES);
        // A text edited meanwhile is diffed next: these marks are shown until then.
        if (!stopped && untracked(baseText) === before) {
          const next = result ? markHunks(result.hunks) : [];
          // Most keystrokes change no mark: its drawing is left alone.
          const shown = untracked(marks);
          const stale = shown.base !== before && next.some((m) => m.oldLines > 0);
          if (stale || !sameMarks(shown.list, next)) marks.set({ list: next, base: before });
        }
      } catch (e) {
        console.warn("change marks", e);
      }
    }
    running = false;
  };
  effect(() => {
    baseText();
    text();
    extraBytes();
    void diff();
  });

  return {
    marks: () => shownMarks().list,
    removed: (mark) => (mark.oldLines > 0 ? baseLines(shownMarks().base).slice(mark.oldStart, mark.oldStart + mark.oldLines) : []),
  };
}
