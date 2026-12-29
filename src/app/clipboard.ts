// The app's own clipboard writes go through here, so a copy that takes a moment
// to build (the preview's, markdown/MarkdownView.tsx) never lands on top of a
// newer one. A field's, the editor's, a native menu's or another application's
// copy does not come through here: the system's change count tells of those,
// checked and written in one go natively (ext/comonad-native/src/pasteboard.rs).
// Where the system has no count (Linux), the clipboard's text is compared
// instead: a newer copy of that very text, or of one picture over another, is
// not seen there.

import { Pasteboard } from "comonad-native";
import { Clipboard } from "nsh";

let latest = 0;

/** Puts `text` on the clipboard now, and supersedes any copy still being built. */
export function writeClipboard(text: string) {
  latest++;
  return Clipboard.writeText(text);
}

/** What the clipboard holds now, as far as a change of it can be told. */
async function state(): Promise<{ count: number; text: string }> {
  const count = await Pasteboard.changeCount();
  return { count, text: count < 0 ? await Clipboard.readText() : "" };
}

/**
 * Claims the clipboard for a copy being built. The function it gives writes the
 * copy, unless something has written or claimed the clipboard since, or
 * `wanted` no longer holds.
 */
export function claimClipboard(): (text: string, wanted: () => boolean) => Promise<void> {
  const claim = ++latest;
  const before = state();
  return async (text, wanted) => {
    const then = await before;
    if (then.count < 0 && (await Clipboard.readText()) !== then.text) return;
    if (claim !== latest || !wanted()) return;
    // The check and the write are one native call: no copy of the app's comes between them.
    if ((await Pasteboard.write(then.count, text)) === "unavailable") await writeClipboard(text);
  };
}

/** Supersedes any copy still being built. */
export function dropClaims() {
  latest++;
}
