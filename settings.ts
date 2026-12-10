// The app's experimental settings. They are kept in nsh's key-value storage
// under their dotted names, so the default (`nsh`) is today's behavior and a
// test or a curious user can choose another value without a new screen.

import { signal, Storage } from "nsh";

/** The code highlighter the experimental setting selects. */
export type Highlighter = "nsh" | "giallo" | "arborium";

/** The setting's name, as `docs/highlight-spike.md` names it. */
export const HIGHLIGHTER_KEY = "experimental.highlighter";

const current = signal<Highlighter>("nsh");

/** The highlighter to use (reactive): `nsh` until the setting is read. */
export function highlighter(): Highlighter {
  return current();
}

/** Chooses a highlighter and remembers it. */
export function setHighlighter(value: Highlighter): void {
  current.set(value);
  void Storage.setItem(HIGHLIGHTER_KEY, value).catch((e) => console.warn("highlighter setting", e));
}

function isHighlighter(value: string | null): value is Highlighter {
  return value === "nsh" || value === "giallo" || value === "arborium";
}

/**
 * Reads the setting again. Module code can run before the host has seeded
 * storage (`open`'s `storage` in a test), so the app reads it once at start
 * and once after the first frames.
 */
export async function refreshHighlighter(): Promise<void> {
  try {
    const value = await Storage.getItem(HIGHLIGHTER_KEY);
    if (isHighlighter(value)) current.set(value);
  } catch (e) {
    console.warn("highlighter setting", e);
  }
}

void refreshHighlighter();
setTimeout(() => void refreshHighlighter(), 250);
