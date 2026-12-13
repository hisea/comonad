// The base keymap boundary: settings choose VS Code's or Vim's keys, and the
// code view follows `codeViewKeymap()`. With Vim, `src/vim/` binds its keys
// over the focused editor; app commands keep their own keys in either mode.

import { baseKeymap, type BaseKeymap } from "../app/settings";

/** The keymap the code view follows (reactive). */
export function codeViewKeymap(): BaseKeymap {
  return baseKeymap();
}
