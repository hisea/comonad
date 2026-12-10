// The app's settings: one JSON file in its data directory, read once at start
// and written when the user changes something. An unreadable or invalid file
// falls back to the defaults with a quiet notice; it is not overwritten until
// the user changes a setting, so a hand-edited file is never lost by opening
// the app.
//
// The older experimental highlighter setting stays on nsh's key-value storage:
// it is not part of settings.json, and T-0034 replaces it.

import { colorScheme, signal, Storage } from "nsh";
import fs from "fs/promises";
import path from "path";
import { storeDir } from "./folder";
import {
  type CodeFont,
  DEFAULT_FONTS,
  type FontSettings,
  type ReadingFont,
  readFonts,
  sameFonts,
} from "./fontModel";
import { COLOR_THEMES, themeById, type ThemeId } from "./theme";

/** How the app follows the system's appearance. */
export type Appearance = "system" | "light" | "dark";

/** What `settings.json` holds. */
export interface AppSettings {
  theme: ThemeId;
  appearance: Appearance;
  /** The code, reading and UI fonts. */
  fonts: FontSettings;
}

/** The defaults, also when no settings file exists or it cannot be read. */
export const DEFAULT_SETTINGS: AppSettings = {
  theme: "comonad",
  appearance: "system",
  fonts: DEFAULT_FONTS,
};

/** The current settings (reactive). */
const current = signal<AppSettings>({ ...DEFAULT_SETTINGS });

/** A quiet notice about the settings file, cleared when the user changes a setting. */
export const settingsNotice = signal<string | null>(null);

/** Whether the Settings view (cmd+,) is open. */
export const settingsOpen = signal(false);

/** The notice an invalid file leaves until the next change. */
export const INVALID_SETTINGS_NOTICE = "Could not read settings.json; using the defaults.";

/** The current settings (reactive). */
export function settings(): AppSettings {
  return current();
}

/** The color theme in use (reactive). */
export function activeThemeId(): ThemeId {
  return current().theme;
}

/** The appearance mode in use (reactive). */
export function appearance(): Appearance {
  return current().appearance;
}

/** The font settings in use (reactive). */
export function fontSettings(): FontSettings {
  return current().fonts;
}

/** Where the settings file is: beside nsh's storage in the app's data directory. */
export function settingsFile(): string | null {
  const dir = storeDir();
  return dir === null ? null : path.join(path.dirname(dir), "settings.json");
}

let loaded = false;
let raw: Record<string, unknown> = {};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A theme id the app has, or null when the value is not one. */
function readTheme(value: unknown): ThemeId | null {
  return typeof value === "string" && COLOR_THEMES.some((theme) => theme.id === value) ? (value as ThemeId) : null;
}

/** An appearance mode, or null when the value is not one. */
export function readAppearance(value: unknown): Appearance | null {
  return value === "system" || value === "light" || value === "dark" ? value : null;
}

/**
 * Reads settings.json once. A missing file leaves the defaults; an unreadable
 * or invalid one also leaves them, with a notice, and is not written until a
 * setting changes. The app calls this after `openLaunchFolder`, so tests'
 * stand-in data directory is known.
 */
export async function loadSettings(): Promise<void> {
  if (loaded) return;
  loaded = true;
  const file = settingsFile();
  if (file === null) return;
  let text: string;
  try {
    text = await fs.readFile(file, "utf8");
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code !== "ENOENT") settingsNotice.set(INVALID_SETTINGS_NOTICE);
    return;
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    settingsNotice.set(INVALID_SETTINGS_NOTICE);
    return;
  }
  if (!isRecord(value)) {
    settingsNotice.set(INVALID_SETTINGS_NOTICE);
    return;
  }
  const theme = value.theme === undefined ? DEFAULT_SETTINGS.theme : readTheme(value.theme);
  const mode = value.appearance === undefined ? DEFAULT_SETTINGS.appearance : readAppearance(value.appearance);
  if (theme === null || mode === null) {
    settingsNotice.set(INVALID_SETTINGS_NOTICE);
    return;
  }
  raw = value;
  current.set({ theme, appearance: mode, fonts: readFonts(value.fonts) });
}

/** The file's content, with the app's keys over what an earlier version wrote. */
function fileContent(next: AppSettings): string {
  return JSON.stringify(
    { ...raw, version: 1, theme: next.theme, appearance: next.appearance, fonts: next.fonts },
    null,
    2,
  ) + "\n";
}

let writes = 0;

/** Writes the settings now, unless an earlier write is still on its way (which then writes the latest). */
async function writeSettings(next: AppSettings): Promise<void> {
  const file = settingsFile();
  if (file === null) return;
  const mine = ++writes;
  try {
    await fs.mkdir(path.dirname(file), { recursive: true });
    if (mine !== writes) return;
    const temporary = `${file}.tmp`;
    await fs.writeFile(temporary, fileContent(next));
    await fs.rename(temporary, file);
    if (mine === writes) settingsNotice.set(null);
  } catch (e) {
    console.warn("settings", e);
  }
}

/** Sets a setting, previewing it (`persist: false`) or keeping it for the next launch (the default). */
function change(patch: Partial<AppSettings>, persist: boolean, force = false): void {
  const next = { ...current(), ...patch };
  if (
    !force &&
    next.theme === current().theme &&
    next.appearance === current().appearance &&
    sameFonts(next.fonts, current().fonts)
  ) {
    return;
  }
  current.set(next);
  if (!persist) return;
  // A valid file's unknown keys stay; an invalid one is replaced now that the user changed something.
  settingsNotice.set(null);
  void writeSettings(next);
}

/** Chooses a color theme; `persist: false` is a live preview, not a change of the file. */
export function setThemeId(id: string, options: { persist?: boolean; force?: boolean } = {}): void {
  const theme = themeById(id);
  change({ theme: theme.id }, options.persist !== false, options.force === true);
}

/** Chooses the appearance mode; `persist: false` previews it. */
export function setAppearance(mode: Appearance, options: { persist?: boolean } = {}): void {
  change({ appearance: mode }, options.persist !== false);
}

/** Switches between the light and dark appearance now shown, as an explicit choice. */
export function toggleLightDark(): void {
  // System follows the system now shown: the toggle becomes an explicit choice.
  setAppearance(colorScheme() === "dark" ? "light" : "dark");
}

/** Chooses the code font's family, size, line height or ligatures. */
export function setCodeFont(patch: Partial<CodeFont>): void {
  const fonts = current().fonts;
  change({ fonts: { ...fonts, code: { ...fonts.code, ...patch } } }, true);
}

/** Chooses the reading font's family, size, line height or column width. */
export function setReadingFont(patch: Partial<ReadingFont>): void {
  const fonts = current().fonts;
  change({ fonts: { ...fonts, reading: { ...fonts.reading, ...patch } } }, true);
}

/** Chooses the UI font size (the tree, panels and palette). */
export function setUiFontSize(size: number): void {
  const fonts = current().fonts;
  change({ fonts: { ...fonts, uiSize: size } }, true);
}

// The experimental highlighter of the highlighting spike. It stays in nsh's
// storage for now; T-0034 wires the color themes into the code view.

/** The code highlighter the experimental setting selects. */
export type Highlighter = "nsh" | "giallo" | "arborium";

/** The setting's name, as `docs/highlight-spike.md` names it. */
export const HIGHLIGHTER_KEY = "experimental.highlighter";

const highlighterSetting = signal<Highlighter>("nsh");

/** The highlighter to use (reactive): `nsh` until the setting is read. */
export function highlighter(): Highlighter {
  return highlighterSetting();
}

/** Chooses a highlighter and remembers it. */
export function setHighlighter(value: Highlighter): void {
  highlighterSetting.set(value);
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
    if (isHighlighter(value)) highlighterSetting.set(value);
  } catch (e) {
    console.warn("highlighter setting", e);
  }
}

void refreshHighlighter();
setTimeout(() => void refreshHighlighter(), 250);
