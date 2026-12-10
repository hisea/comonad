// The app's commands: their keys, the labels the palette shows, and what they
// do. One list serves the keyboard, the command palette and the View menu.

import { platform } from "nsh";
import type { CommandItem } from "nsh/base";
import { resetZoom, zoomIn, zoomOut } from "./zoom";

/** Zoom in: Command+=. */
export const ZOOM_IN_KEY = "mod+plus";
/** Command++ (Shift and the same key). */
export const ZOOM_IN_SHIFT_KEY = "mod+shift+plus";
export const ZOOM_OUT_KEY = "mod+minus";
export const RESET_ZOOM_KEY = "mod+0";

/** Where the history goes back and forward: ctrl+- on macOS, alt+left elsewhere (ctrl+- is zoom out there). */
export const BACK_KEY = platform.os === "macos" ? "ctrl+minus" : "alt+left";
export const FORWARD_KEY = platform.os === "macos" ? "ctrl+shift+minus" : "alt+right";

/** The command palette's key. */
export const PALETTE_KEY = "mod+k";

export interface AppCommand {
  id: string;
  label: string;
  group: string;
  /** What its row shows, and what keymap binds. */
  shortcut: string;
  run: () => void;
}

export const APP_COMMANDS: readonly AppCommand[] = [
  { id: "zoom-in", label: "Zoom in", group: "View", shortcut: ZOOM_IN_KEY, run: zoomIn },
  { id: "zoom-out", label: "Zoom out", group: "View", shortcut: ZOOM_OUT_KEY, run: zoomOut },
  { id: "zoom-reset", label: "Reset zoom", group: "View", shortcut: RESET_ZOOM_KEY, run: resetZoom },
];

/** The commands as the palette takes them. */
export function paletteItems(): CommandItem[] {
  return APP_COMMANDS.map(({ id, label, group, shortcut }) => ({ id, label, group, shortcut }));
}
