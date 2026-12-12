// One place that says whether the app's own vertical scroll bar may replace
// the platform's. The diff editors place their own line numbers from the
// editor's scroll offset, and nsh 0.9.0's custom vertical bar changes that
// offset by a row at some window sizes; while a text diff is open, its
// vertical bars stay the platform's. The horizontal bar, which does not move
// rows, stays themed.

import { signal } from "nsh";

let requests = 0;
const suppressed = signal(false);

/** Keeps the platform's vertical bar while the returned cleanup has not run. */
export function suppressCustomVerticalScrollbar(): () => void {
  requests += 1;
  suppressed.set(true);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    requests -= 1;
    if (requests === 0) suppressed.set(false);
  };
}

/** Whether a text diff is open and the platform's vertical bar is in use. */
export function customVerticalScrollbarSuppressed(): boolean {
  return suppressed();
}
