// The app's own clipboard writes go through here, so a copy that takes a moment
// to build (the preview's, markdown/MarkdownView.tsx) never lands on top of a
// newer one.

import { Clipboard } from "nsh";

let latest = 0;

/** Puts `text` on the clipboard now, and supersedes any copy still being built. */
export function writeClipboard(text: string) {
  latest++;
  return Clipboard.writeText(text);
}

/** Claims the clipboard for a copy being built: the answer says whether nothing newer has taken it since. */
export function claimClipboard(): () => boolean {
  const claim = ++latest;
  return () => claim === latest;
}
