// Vim's keys over a focused editor. The editor reports no key events, so each
// key vim takes is a keymap binding, made after the app's own so that it is
// the one that runs. In insert mode the editor types for itself and vim binds
// only its few keys.

import { keymap, platform } from "nsh";
import { aboutOpen } from "../app/AboutView";
import { licensesOpen } from "../app/LicensesView";
import { paletteRequest } from "../app/palette";
import { settingsOpen } from "../app/settings";
import type { VimController } from "./controller";
import { COMMAND_KEYS, INSERT_KEYS } from "./keys";
import { vimFocus } from "./store";

/** Where `mod` is Control, these stay copy, close and open while typing. */
const APP_KEYS = new Set(["ctrl+c", "ctrl+w", "ctrl+o"]);

/** The vim editor whose keys should be bound in `scope` (reactive). */
export function vimActive(scope: string): VimController | null {
  if (settingsOpen() || licensesOpen() || aboutOpen() || paletteRequest() !== null) return null;
  return vimFocus(scope);
}

/** Binds vim's keys for `controller`; returns the unbind function. */
export function bindVimKeys(controller: VimController, insert: boolean): () => void {
  const mac = platform.os === "macos";
  const keys = insert ? INSERT_KEYS.filter(([stroke]) => mac || !APP_KEYS.has(stroke)) : COMMAND_KEYS;
  const unbinds: (() => void)[] = [];
  for (const [stroke, key] of keys) {
    try {
      unbinds.push(keymap.bind(stroke, () => void controller.key(key), { when: "always", overFocused: true, repeat: true }));
    } catch (e) {
      console.warn("vim", stroke, e);
    }
  }
  return () => {
    for (const unbind of unbinds) unbind();
  };
}
