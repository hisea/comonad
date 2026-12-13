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
  type HighlightStyle,
  type HighlightThemes,
  highlightTooLarge,
  openHighlight,
} from "./highlight";
import { keepRuns, shiftRuns } from "./highlightShift";
import { covers, type LineWindow, parsedLines } from "./highlightWindow";

/** How long a parse waits for the next keystroke. */
const SETTLE_MS = 80;
/** Lines asked for beyond the needed ones, so that a few lines typed need no new ask. */
const SLACK = 16;

interface Painted {
  session: HighlightSession;
  /** The parse's, with the table of styles in place of its own. */
  info: HighlightInfo;
  /** The table's index of each of the parse's styles. */
  table: readonly number[];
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
  // The styles of every parse so far, each once: a run's style is its index
  // here, so that a run a new parse gives again is equal to the old one.
  const styles: HighlightStyle[] = [];
  const styleIndex = new Map<string, number>();
  const styleOf = (style: HighlightStyle): number => {
    const key = JSON.stringify([style.light, style.dark, style.bold, style.italic, style.underline, style.strikethrough]);
    let at = styleIndex.get(key);
    if (at === undefined) {
      at = styles.push(style) - 1;
      styleIndex.set(key, at);
    }
    return at;
  };

  /** The lines to ask of a parse of `parsed` lines, for the window of the text as it is now. */
  const needed = (parsed: number) => parsedLines(untracked(window), untracked(lines).length - parsed);
  /**
   * The runs of a parse of `parsed` lines for the window, their styles the
   * table's (`table` gives each of the parse's). A slice is for the text and
   * the window it was asked for: one the text changed under, or the window
   * moved out of, is asked again, and `null` is given once it is not `wanted`.
   * The colors shown stay meanwhile.
   */
  const slice = async (
    session: HighlightSession,
    parsed: number,
    table: readonly number[],
    wanted: () => boolean,
  ): Promise<HighlightRun[] | null> => {
    while (wanted()) {
      const text = untracked(lines);
      const { from, to } = needed(parsed);
      const range = { from: Math.max(0, from - SLACK), to: to + SLACK };
      asked = { session, range };
      const part = await session.slice(range.from, range.to);
      if (!wanted()) break;
      if (untracked(lines) === text && covers(range, needed(parsed))) {
        asked = { session, range };
        return part.runs.map((run) => ({ line: run.line, start: run.start, end: run.end, style: table[run.style] }));
      }
    }
    return null;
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
      const table = info.styles.map(styleOf);
      const part = await slice(next, parsed.length, table, () => mine === epoch);
      if (!part) return;
      const old = untracked(painted);
      kept = true;
      tooLarge.set(false);
      painted.set({ session: next, info: { ...info, styles }, table, lines: parsed, runs: part });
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
    if (asked?.session === current && covers(asked.range, needed(held.lines.length))) return;
    const mine = ++slices;
    void slice(current, held.lines.length, held.table, () => mine === slices && untracked(session) === current)
      .then((part) => {
        const now = untracked(painted);
        if (part && now) painted.set({ ...now, runs: part });
      })
      .catch((e) => console.warn("highlight", e));
  });

  // The same object while a new parse says the same: its readers are left alone.
  let said: HighlightInfo | null = null;
  const info = computed(() => {
    const next = painted()?.info ?? null;
    const same =
      next !== null &&
      said !== null &&
      next.language === said.language &&
      next.foregroundLight === said.foregroundLight &&
      next.foregroundDark === said.foregroundDark;
    if (!same) said = next;
    return said;
  });
  let shown: readonly HighlightRun[] = [];
  const runs = computed(() => {
    const p = painted();
    shown = p ? keepRuns(shown, shiftRuns(p.runs, p.lines, lines())) : [];
    return shown;
  });
  return { info, runs, tooLarge: () => tooLarge() };
}
