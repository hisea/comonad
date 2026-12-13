// Vim's keys over a focused editor. The editor reports no key events, so each
// key vim takes is a keymap binding, made after the app's own so that it is
// the one that runs. In insert mode the editor types for itself and vim binds
// only its few keys.

import { keymap, platform } from "nsh";
import { aboutOpen } from "../app/AboutView";
import { licensesOpen } from "../app/LicensesView";
import { paletteRequest } from "../app/palette";
import { settingsOpen } from "../app/settings";
import { keybindings } from "../keybindings/store";
import type { VimController } from "./controller";
import { COMMAND_KEYS, INSERT_KEYS, vimKeyOf } from "./keys";
import { vimMappings } from "./mappings";
import { vimFocus } from "./store";

/** Where `mod` is Control, these stay copy, close and open while typing. */
const APP_KEYS = new Set(["ctrl+c", "ctrl+w", "ctrl+o"]);

/** The vim editor whose keys should be bound in `scope` (reactive). */
export function vimActive(scope: string): VimController | null {
  if (settingsOpen() || licensesOpen() || aboutOpen() || paletteRequest() !== null) return null;
  return vimFocus(scope);
}

/** Binds vim's keys for `controller`, and the user's mappings; returns the unbind function. */
export function bindVimKeys(controller: VimController, insert: boolean): () => void {
  const mac = platform.os === "macos";
  const mappings = vimMappings(keybindings());
  controller.mappings = mappings;
  const keys = new Map<string, string | null>(
    insert ? INSERT_KEYS.filter(([stroke]) => mac || !APP_KEYS.has(stroke)) : COMMAND_KEYS,
  );
  // A mapping's keys are heard too: in insert mode they still type.
  for (const mapping of mappings) {
    for (const stroke of mapping.strokes) if (!keys.has(stroke)) keys.set(stroke, vimKeyOf(stroke));
  }
  const unbinds: (() => void)[] = [];
  for (const [stroke, key] of keys) {
    try {
      unbinds.push(keymap.bind(stroke, () => controller.press(stroke, key), { when: "always", overFocused: true, repeat: true }));
    } catch (e) {
      console.warn("vim", stroke, e);
    }
  }
  return () => {
    for (const unbind of unbinds) unbind();
  };
}
