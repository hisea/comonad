// Side-by-side scrolling: moving one editor to follow the other makes it
// report that offset back, later, and after the reader has scrolled on. Every
// offset asked for and not yet reported is remembered, so a late report is not
// taken as the reader scrolling that side, which would send both back and
// forth for good.

/** How many unreported offsets a side keeps; a scroll asks for one per event. */
const KEPT = 64;

/**
 * How long the side the reader scrolls keeps the lead. The other side's
 * reports in that time are never the reader's: a late one that matches no ask
 * would otherwise pull the lead side back, whose report would move the
 * follower again, and the two would swap offsets for good.
 */
export const LEAD_HOLD_MS = 150;

export interface ScrollEchoes<Side> {
  /** `side` was asked to move to `offset`. */
  asked(side: Side, offset: number): void;
  /** Whether `side`'s report of `offset` is the echo of an ask, and not the reader. */
  echoed(side: Side, offset: number): boolean;
  /** Whether the reader's report from `side` at `now` (ms) may move the other side; it takes the lead. */
  leads(side: Side, now: number): boolean;
}

export function scrollEchoes<Side>(): ScrollEchoes<Side> {
  const waiting = new Map<Side, number[]>();
  let lead: { side: Side; at: number } | null = null;
  return {
    leads(side, now) {
      if (lead && lead.side !== side && now - lead.at < LEAD_HOLD_MS) return false;
      lead = { side, at: now };
      return true;
    },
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
