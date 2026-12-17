// The colors of the deleted lines of one hunk, taken from the old text's parse.

import { computed, effect, linkedSignal } from "nsh";
import type { HighlightInfo, HighlightRun, HighlightSession } from "../code/highlight";

/**
 * The runs of lines `from`..`to` of `session`'s parse. They are dropped when
 * the session or its info goes away, and a slice still on its way then is not
 * taken.
 */
export function followRemovedRuns(
  session: () => HighlightSession | null,
  info: () => HighlightInfo | null,
  from: () => number,
  to: () => number,
): () => HighlightRun[] {
  const ready = computed(() => !!(session() && info()));
  const runs = linkedSignal((): HighlightRun[] => {
    ready();
    return [];
  });
  let slice = 0;
  effect(() => {
    const current = session();
    const parsed = info();
    const start = from();
    const end = to();
    // Whatever is on its way is for a parse that is gone.
    const mine = ++slice;
    if (!current || !parsed) return;
    void current
      .slice(start, end)
      .then((part) => {
        if (mine === slice) runs.set(part.runs);
      })
      .catch((e) => console.warn("highlight", e));
  });
  return () => runs();
}
