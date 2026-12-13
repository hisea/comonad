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
import type { LineWindow } from "./highlightWindow";

/** How long a parse waits for the next keystroke. */
const SETTLE_MS = 80;

interface Painted {
  session: HighlightSession;
  info: HighlightInfo;
  /** The lines of the text parsed: what `runs` are runs of. */
  lines: readonly string[];
  runs: HighlightRun[];
  /** The window `runs` are of. */
  window: LineWindow;
}

export interface Highlighting {
  /** The parse the colors are from; `null` before the first, or when giallo is not used. */
  info(): HighlightInfo | null;
  /** The runs of the window's lines, in the text as it is now. */
  runs(): readonly HighlightRun[];
  /** The text is left to nsh's own colors. */
  tooLarge(): boolean;
}

/** Follows the colors of `file`, whose text is `value()` and lines `lines()`, over `window()`. */
export function followHighlight(
  file: string,
  value: () => string,
  lines: () => readonly string[],
  window: () => LineWindow,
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

  /** The window, in the lines of a parse of `parsed` lines: lines typed or removed since moved it. */
  const slice = (session: HighlightSession, parsed: number, { from, to }: LineWindow) => {
    const delta = untracked(lines).length - parsed;
    return session.slice(Math.max(0, from - Math.max(0, delta)), to + Math.max(0, -delta));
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
    const next = openHighlight(syntax);
    let kept = false;
    try {
      const info = await next.begin(file, text);
      if (mine !== epoch) return;
      if (info.skipped) {
        tooLarge.set(true);
        drop();
        return;
      }
      const asked = untracked(window);
      const part = await slice(next, parsed.length, asked);
      if (mine !== epoch) return;
      const old = untracked(painted);
      kept = true;
      tooLarge.set(false);
      painted.set({ session: next, info, lines: parsed, runs: part.runs, window: asked });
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

  // The window moved, or there is a new parse: its runs there.
  const session = computed(() => painted()?.session ?? null);
  effect(() => {
    const current = session();
    const asked = window();
    const held = untracked(painted);
    if (!current || !held) return;
    const mine = ++slices;
    if (held.window === asked) return;
    void slice(current, held.lines.length, asked)
      .then((part) => {
        const now = untracked(painted);
        if (mine === slices && now?.session === current) painted.set({ ...now, runs: part.runs, window: asked });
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
