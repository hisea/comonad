// Side-by-side scrolling: moving one editor to follow the other makes it
// report that offset back, later, and after the reader has scrolled on. Every
// offset asked for and not yet reported is remembered, so a late report is not
// taken as the reader scrolling that side, which would send both back and
// forth for good.

/** How many unreported offsets a side keeps; a scroll asks for one per event. */
const KEPT = 64;

export interface ScrollEchoes<Side> {
  /** `side` was asked to move to `offset`. */
  asked(side: Side, offset: number): void;
  /** Whether `side`'s report of `offset` is the echo of an ask, and not the reader. */
  echoed(side: Side, offset: number): boolean;
}

export function scrollEchoes<Side>(): ScrollEchoes<Side> {
  const waiting = new Map<Side, number[]>();
  return {
    asked(side, offset) {
      const list = waiting.get(side) ?? [];
      list.push(offset);
      if (list.length > KEPT) list.shift();
      waiting.set(side, list);
    },
    echoed(side, offset) {
      const list = waiting.get(side);
      if (!list) return false;
      const at = list.findIndex((y) => Math.abs(offset - y) <= 1);
      // The reader moved this side: what was asked of it before no longer counts.
      if (at < 0) waiting.delete(side);
      // Earlier asks that were never reported were passed over.
      else list.splice(0, at + 1);
      return at >= 0;
    },
  };
}
