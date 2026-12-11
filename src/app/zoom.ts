// The app's zoom: the levels, the key steps, and the one theme that scales the
// text of every view. The level is kept in the app's storage, so every window
// and every folder opens with it.

import { signal, Storage, type Theme } from "nsh";
import theme from "../../theme.json";

/** The levels zoom in and out step through. */
export const ZOOM_LEVELS = [0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2] as const;

/** Where the level is kept. */
export const ZOOM_KEY = "zoom";

/** The app-wide level: 1 is 100%. */
export const zoomLevel = signal(1);

/** The level to show for a moment, as "110%"; `null` when nothing changed lately. */
export const zoomNotice = signal<string | null>(null);

let noticeTimer: ReturnType<typeof setTimeout> | undefined;
let userChanged = false;

/** The nearest level to `n`, or 1 when it is not a number. */
export function normalizeZoom(n: number): number {
  if (!Number.isFinite(n)) return 1;
  let best: number = ZOOM_LEVELS[0];
  for (const level of ZOOM_LEVELS) if (Math.abs(level - n) < Math.abs(best - n)) best = level;
  return best;
}

/** The next level above (`1`) or below (`-1`); the same level at a limit. */
export function stepZoom(level: number, direction: 1 | -1): number {
  const at = ZOOM_LEVELS.indexOf(normalizeZoom(level) as (typeof ZOOM_LEVELS)[number]);
  const next = ZOOM_LEVELS[at + direction];
  return next ?? ZOOM_LEVELS[at];
}

/** The level as it is shown: "110%". */
export function zoomLabel(level: number): string {
  return `${Math.round(level * 100)}%`;
}

/** A point size or length at `level`. */
export function scaledSize(points: number, level: number): number {
  return Math.round(points * level * 10) / 10;
}

/** A row height at `level`: whole points, never zero. */
export function scaledLine(points: number, level: number): number {
  return Math.max(1, Math.round(points * level));
}

/** The app's theme with every length token of `theme.json` scaled to `level`. */
export function themeForZoom(level: number): Theme {
  const base = (theme as { cssVars: { theme?: Record<string, string | number> } }).cssVars.theme ?? {};
  const scaled: Record<string, string | number> = {};
  for (const [name, value] of Object.entries(base)) {
    if (typeof value === "number") {
      scaled[name] = scaledSize(value, level);
      continue;
    }
    const px = /^(-?\d+(?:\.\d+)?)px$/.exec(value);
    scaled[name] = px ? `${scaledSize(Number(px[1]), level)}px` : value;
  }
  return { cssVars: { theme: scaled } };
}

function showLevel(level: number) {
  clearTimeout(noticeTimer);
  zoomNotice.set(zoomLabel(level));
  noticeTimer = setTimeout(() => {
    noticeTimer = undefined;
    zoomNotice.set(null);
  }, 1200);
}

/** Goes to `level`, says so, and keeps it for the next launch. */
export function setZoom(level: number, options: { announce?: boolean; persist?: boolean } = {}): void {
  const next = normalizeZoom(level);
  const changed = next !== zoomLevel();
  userChanged = true;
  if (changed) {
    zoomLevel.set(next);
    if (options.announce !== false) showLevel(next);
  }
  // Persist even when the level is already `next`: a reset before the saved level has loaded must still
  // keep the 100% the user asked for, or the next launch would bring the saved level back.
  if (options.persist !== false) {
    Storage.setItem(ZOOM_KEY, String(next)).catch((e) => console.warn("zoom", e));
  }
}

/** One step in (`1`) or out (`-1`); nothing at a limit. */
export function zoomIn(): void {
  setZoom(stepZoom(zoomLevel(), 1));
}

export function zoomOut(): void {
  setZoom(stepZoom(zoomLevel(), -1));
}

/** Back to 100%. */
export function resetZoom(): void {
  setZoom(1);
}

/** Reads the level saved by an earlier launch; a change made meanwhile wins. */
export async function loadZoom(): Promise<void> {
  try {
    const saved = await Storage.getItem(ZOOM_KEY);
    if (userChanged || saved === null) return;
    const n = Number(saved);
    if (Number.isFinite(n)) zoomLevel.set(normalizeZoom(n));
  } catch (e) {
    console.warn("zoom", e);
  }
}
