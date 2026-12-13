// The window's title bar. macOS draws its own in the system's grey, which no
// theme reaches, so there the app hides it and the toolbar takes its row, the
// traffic lights centred in it. Elsewhere the system's title bar stays.

import os from "os";
import type { TitleBarOptions } from "nsh/desktop";

/** The toolbar's height in points, its `h-9`. */
export const TOOLBAR_HEIGHT = 36;

/** Every window's `titleBar`. */
export const TITLE_BAR: TitleBarOptions =
  os.platform() === "darwin" ? { style: "hidden", height: TOOLBAR_HEIGHT } : { style: "default" };
