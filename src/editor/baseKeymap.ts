// The base keymap boundary: settings choose VS Code's or Vim's keys, and the
// code view follows `codeViewKeymap()`. Vim mode is a later task; until it
// lands this returns "vscode", so choosing Vim still leaves the code view on
// VS Code's keys while the setting is kept for that task to take over. App
// commands keep their own keys in either mode.

import { baseKeymap, type BaseKeymap } from "../app/settings";

/** The keymap the user chose in settings (reactive). */
export function selectedKeymap(): BaseKeymap {
  return baseKeymap();
}

/** The keymap the code view follows now (reactive): VS Code's until Vim lands. */
export function codeViewKeymap(): "vscode" {
  // The vim task changes this to `selectedKeymap()` and binds its own keys in
  // the code view; the app's commands keep the keybindings registry's keys.
  return "vscode";
}

/** Whether Vim was chosen but its mode is not here yet. */
export function vimComing(): boolean {
  return selectedKeymap() === "vim";
}
