// One place for the app's scroll bar look, and one that says whether the
// app's own vertical scroll bar may replace the platform's. The diff editors
// place their own line numbers from the editor's scroll offset, and nsh 0.9.0's
// custom vertical bar changes that offset by a row at some window sizes; while
// the pointer is over a text diff, its vertical bars stay the platform's. Every
// other scroll view passes this theme itself, so it keeps the designed bar.

import { colorScheme, reduceMotion, signal, untracked } from "nsh";
import type { ScrollbarTheme } from "nsh/base";
import { activeThemeId } from "./settings";
import { themeById } from "./theme";

let requests = 0;
const suppressed = signal(false);

/** Keeps the platform's vertical bar while the returned cleanup has not run. */
export function suppressCustomVerticalScrollbar(): () => void {
  requests += 1;
  // A view's request on its way into or out of use, not a value of its caller's run.
  untracked(() => suppressed.set(true));
  let done = false;
  return () => {
    if (done) return;
    done = true;
    requests -= 1;
    if (requests === 0) suppressed.set(false);
  };
}

/** Whether the pointer is over a text diff and the platform's vertical bar is in use. */
export function customVerticalScrollbarSuppressed(): boolean {
  return suppressed();
}

/** The app's thin, themed scroll bar, following the active theme and reduced motion. */
export function themedScrollbar(): ScrollbarTheme {
  const colors = themeById(activeThemeId())[colorScheme() === "dark" ? "dark" : "light"];
  const look = {
    class: "w-2 py-0.5 pr-0.5",
    thumbClass: "w-1 rounded-full",
    thumbStyle: { backgroundColor: colors["muted-foreground"], opacity: 0.55 },
  };
  return {
    mode: "hover",
    ...(reduceMotion() ? {} : { motion: { enter: 140, exit: 140, idle: 900 } }),
    vertical: look,
    horizontal: { ...look, class: "h-2 px-0.5 pb-0.5" },
  };
}
