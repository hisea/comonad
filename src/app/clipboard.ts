// The app's own clipboard writes go through here, so a copy that takes a moment
// to build (the preview's, markdown/MarkdownView.tsx) never lands on top of a
// newer one. A field's, the editor's, a native menu's or another application's
// copy does not come through here: the system's change count tells of those.

import { Pasteboard } from "comonad-native";
import { Clipboard } from "nsh";

let latest = 0;

/** Puts `text` on the clipboard now, and supersedes any copy still being built. */
export function writeClipboard(text: string) {
  latest++;
  return Clipboard.writeText(text);
}

/** Claims the clipboard for a copy being built: the answer says whether nothing newer has taken it since. */
export function claimClipboard(): () => Promise<boolean> {
  const claim = ++latest;
  const before = Pasteboard.changeCount();
  return async () => {
    const [then, now] = await Promise.all([before, Pasteboard.changeCount()]);
    return claim === latest && then === now;
  };
}

/** Supersedes any copy still being built. */
export function dropClaims() {
  latest++;
}
