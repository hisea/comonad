// The command palette and Quick Open are one UI. This is what opens it, in
// file mode or command mode, from a key or a command.

import { signal } from "nsh";

export type PaletteMode = "files" | "commands" | "themes" | "line";

/** What the palette was last asked to show; `n` counts the asks, so asking again resets it. */
export interface PaletteRequest {
  mode: PaletteMode;
  n: number;
}

const request = signal<PaletteRequest | null>(null);

/** What the palette is showing, or null while it is closed. */
export function paletteRequest(): PaletteRequest | null {
  return request();
}

/** Opens the palette in `mode`, or resets it to `mode` when it is already open. */
export function openPalette(mode: PaletteMode): void {
  request.set({ mode, n: (request()?.n ?? 0) + 1 });
}

/** Closes the palette. */
export function closePalette(): void {
  request.set(null);
}
