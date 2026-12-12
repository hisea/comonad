// The command palette and Quick Open are one UI. This is what opens it, in
// file mode or command mode, from a key or a command.

import { signal } from "nsh";

export type PaletteMode = "files" | "commands" | "themes" | "line" | "symbols" | "folderSymbols" | "locations";

/** The modes the structure palette draws: symbols, and lists of places. */
export function isStructureMode(mode: PaletteMode): boolean {
  return mode === "symbols" || mode === "folderSymbols" || mode === "locations";
}

/** What the palette was last asked to show; `n` counts the asks, so asking again resets it. */
export interface PaletteRequest {
  mode: PaletteMode;
  n: number;
  /** The window it belongs to: only that window draws it. */
  windowId: string;
}

const request = signal<PaletteRequest | null>(null);

/** What the palette is showing in `windowId`, or null while it is closed there. */
export function paletteRequest(windowId = "main"): PaletteRequest | null {
  const current = request();
  return current?.windowId === windowId ? current : null;
}

/** Opens the palette in `mode` in `windowId`, or resets it to `mode` when it is already open there. */
export function openPalette(mode: PaletteMode, windowId = "main"): void {
  request.set({ mode, windowId, n: (request()?.n ?? 0) + 1 });
}

/** Closes the palette. */
export function closePalette(): void {
  request.set(null);
}
