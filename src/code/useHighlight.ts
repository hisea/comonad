// The colors of the editor's text. The text is parsed in Rust, a pause after
// it changes; until that parse is in, the last one's colors stay, moved with
// the edits. A new parse replaces them in one step, so no frame is uncolored.

import { cleanup, computed, effect, signal, untracked } from "nsh";
import { highlighter, activeThemeId } from "../app/settings";
import { themeById } from "../app/theme";
import {
  type HighlightInfo,
  type HighlightRun,
  type HighlightSession,
  type HighlightThemes,
  highlightTooLarge,
  openHighlight,
} from "./highlight";
import { shiftRuns } from "./highlightShift";
import { covers, type LineWindow, parsedLines } from "./highlightWindow";

/** How long a parse waits for the next keystroke. */
const SETTLE_MS = 80;
/** Lines asked for beyond the needed ones, so that a few lines typed need no new ask. */
const SLACK = 16;

interface Painted {
  session: HighlightSession;
  info: HighlightInfo;
  /** The lines of the text parsed: what `runs` are runs of. */
  lines: readonly string[];
  runs: HighlightRun[];
}

export interface Highlighting {
  /** The parse the colors are from; `null` before the first, or when giallo is not used. */
  info(): HighlightInfo | null;
  /** The runs of the window's lines, in the text as it is now. */
  runs(): readonly HighlightRun[];
  /** The text is left to nsh's own colors. */
  tooLarge(): boolean;
}

/**
 * Follows the colors of `file`, whose text is `value()` and lines `lines()`,
 * over `window()`; `sessions` opens a parse.
 */
export function followHighlight(
  file: string,
  value: () => string,
  lines: () => readonly string[],
  window: () => LineWindow,
  sessions: (themes: HighlightThemes) => HighlightSession = openHighlight,
): Highlighting {
  const painted = signal<Painted | null>(null);
  const tooLarge = signal(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let wanted: { value: string; lines: readonly string[]; syntax: HighlightThemes } | null = null;
  let running = false;
  let again = false;
  // Changes when the colors are dropped: a parse from before is not wanted.
  let epoch = 0;
  let slices = 0;
  // The lines last asked of a session: in hand, or on their way.
  let asked: { session: HighlightSession; range: LineWindow } | null = null;

  /** The lines to ask of a parse of `parsed` lines, for the window of the text as it is now. */
  const needed = (parsed: number) => parsedLines(untracked(window), untracked(lines).length - parsed);
  const slice = (session: HighlightSession, { from, to }: LineWindow) => {
    const range = { from: Math.max(0, from - SLACK), to: to + SLACK };
    asked = { session, range };
    return session.slice(range.from, range.to);
  };
  const drop = () => {
    epoch++;
    untracked(painted)?.session.finish();
    painted.set(null);
  };
  const parse = async () => {
    if (running) {
      again = true;
      return;
    }
    if (!wanted) return;
    running = true;
    again = false;
    const { value: text, lines: parsed, syntax } = wanted;
    const mine = epoch;
    const next = sessions(syntax);
    let kept = false;
    try {
      const info = await next.begin(file, text);
      if (mine !== epoch) return;
      if (info.skipped) {
        tooLarge.set(true);
        drop();
        return;
      }
      const part = await slice(next, needed(parsed.length));
      if (mine !== epoch) return;
      const old = untracked(painted);
      kept = true;
      tooLarge.set(false);
      painted.set({ session: next, info, lines: parsed, runs: part.runs });
      old?.session.finish();
    } catch (e) {
      console.warn("highlight", e);
    } finally {
      if (!kept) next.finish();
      running = false;
      if (again) void parse();
    }
  };

  effect(() => {
    const engine = highlighter();
    const text = value();
    const syntax = themeById(activeThemeId()).syntax;
    untracked(() => {
      const oversized = engine !== "nsh" && highlightTooLarge(text);
      if (engine === "nsh" || oversized) {
        wanted = null;
        clearTimeout(timer);
        tooLarge.set(oversized);
        drop();
        return;
      }
      wanted = { value: text, lines: lines(), syntax };
      clearTimeout(timer);
      timer = setTimeout(() => void parse(), SETTLE_MS);
    });
  });
  cleanup(() => {
    wanted = null;
    clearTimeout(timer);
    drop();
  });

  // The window moved, lines were typed or removed, or there is a new parse:
  // its runs there, unless those asked for already cover them.
  const session = computed(() => painted()?.session ?? null);
  const delta = computed(() => {
    const p = painted();
    return p ? lines().length - p.lines.length : 0;
  });
  effect(() => {
    const current = session();
    window();
    delta();
    const held = untracked(painted);
    if (!current || !held) return;
    const range = needed(held.lines.length);
    if (asked?.session === current && covers(asked.range, range)) return;
    const mine = ++slices;
    void slice(current, range)
      .then((part) => {
        const now = untracked(painted);
        if (mine === slices && now?.session === current) painted.set({ ...now, runs: part.runs });
      })
      .catch((e) => console.warn("highlight", e));
  });

  const info = computed(() => painted()?.info ?? null);
  const runs = computed(() => {
    const p = painted();
    return p ? shiftRuns(p.runs, p.lines, lines()) : [];
  });
  return { info, runs, tooLarge: () => tooLarge() };
}
