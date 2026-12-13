// Which lines of a file have their token colors. The colors come from Rust a
// window at a time, so the window has to move before the reader reaches its
// edge: asked only once a scroll stops, a flick shows plain text.

import { signal } from "nsh";

/** Lines colored beyond each end of the view. */
export const COLOR_MARGIN = 80;
/** A new window is asked for when the view comes this close to an end of it. */
export const COLOR_GUARD = 40;
/** How far a scroll goes, in lines, before the view's range is asked again. */
const ASK_EVERY = 8;

export interface LineWindow {
  from: number;
  to: number;
}

/** The window to color for a view of lines `top` to `bottom`; `now` itself while it still has room to spare. */
export function coveringWindow(now: LineWindow, top: number, bottom: number): LineWindow {
  if (Math.max(0, top - COLOR_GUARD) >= now.from && bottom + COLOR_GUARD <= now.to) return now;
  return { from: Math.max(0, top - COLOR_MARGIN), to: bottom + COLOR_MARGIN };
}

/** Whether `outer` holds every line of `inner`. */
export function covers(outer: LineWindow, inner: LineWindow): boolean {
  return outer.from <= inner.from && outer.to >= inner.to;
}

/**
 * The lines of a parsed text that can be in `window` of a text of `delta`
 * lines more (or fewer) than it: typing moved them by no more than that.
 */
export function parsedLines({ from, to }: LineWindow, delta: number): LineWindow {
  return { from: Math.max(0, from - Math.max(0, delta)), to: to + Math.max(0, -delta) };
}

/**
 * The window of one editor. `moved` is for every scroll event, `seen` for a
 * range already at hand.
 */
export function colorWindow(range: () => Promise<{ start: { line: number }; end: { line: number } }> | undefined) {
  const lines = signal<LineWindow>({ from: 0, to: COLOR_MARGIN * 2 });
  let asked: number | null = null;
  let mine = 0;
  const seen = (top: number, bottom: number) => {
    // A range in hand is newer than any still on its way.
    mine++;
    lines.set(coveringWindow(lines(), top, bottom));
  };
  return {
    lines: () => lines(),
    seen,
    moved(offset: number, lineHeight: number) {
      if (asked !== null && Math.abs(offset - asked) < lineHeight * ASK_EVERY) return;
      asked = offset;
      const at = ++mine;
      void range()
        ?.then((r) => {
          if (at === mine) seen(r.start.line, r.end.line);
        })
        .catch(() => {});
    },
  };
}
