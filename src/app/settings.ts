// The app's settings: one JSON file in its data directory, read once at start
// and written when the user changes something. An unreadable or invalid file
// falls back to the defaults with a quiet notice; it is not overwritten until
// the user changes a setting, so a hand-edited file is never lost by opening
// the app.

import { colorScheme, effect, signal } from "nsh";
import fs from "fs/promises";
import path from "path";
import { storeDir } from "./folder";
import { openFile } from "../files/openFile";
import { createSettingsWriter } from "./settingsWriter";
import {
  type CodeFont,
  DEFAULT_FONTS,
  type FontSettings,
  type ReadingFont,
  readFonts,
  sameFonts,
} from "./fontModel";
import { themeById, themes } from "./theme";
import { refreshThemes } from "./themeStore";

/** How the app follows the system's appearance. */
export type Appearance = "system" | "light" | "dark";

/** Which file icon set the tree, Change List and Quick Open draw. */
export type FileIconTheme = "comonad" | "material" | "none";

/** What `settings.json` holds. */
export interface AppSettings {
  /** The theme for the light appearance: a built-in id or an imported theme's (`imported:<file name>`). */
  themeLight: string;
  /** The theme for the dark appearance. */
  themeDark: string;
  appearance: Appearance;
  /** The file icon set. */
  fileIcons: FileIconTheme;
  /** The code highlighter. */
  highlighter: Highlighter;
  /** The code, reading and UI fonts. */
  fonts: FontSettings;
  /** Ask before deleting a file or folder in the tree. */
  confirmDelete: boolean;
  /** A new line keeps the indentation, and indents after an opening bracket. */
  autoIndent: boolean;
  /** The code view pins the enclosing scopes' first lines at its top. */
  stickyHeader: boolean;
  /** Brackets and quotes close as they are typed. */
  autoClose: boolean;
  /** The base keymap: VS Code's (the default) or Vim. */
  keymap: BaseKeymap;
  /** Vim's unnamed register is the system clipboard. */
  vimClipboard: boolean;
}

/** The code highlighter: giallo (the default) or nsh's built-in palette. */
export type Highlighter = "giallo" | "nsh";

/** The base keymap setting: whose keys the code view follows. */
export type BaseKeymap = "vscode" | "vim";

/** The defaults, also when no settings file exists or it cannot be read. */
export const DEFAULT_SETTINGS: AppSettings = {
  themeLight: "paper",
  themeDark: "night",
  appearance: "system",
  fileIcons: "comonad",
  highlighter: "giallo",
  fonts: DEFAULT_FONTS,
  confirmDelete: true,
  autoIndent: true,
  stickyHeader: true,
  autoClose: true,
  keymap: "vscode",
  vimClipboard: true,
};

/** The leaf keys a settings object holds, as `fonts.code.size`; arrays stay leaves. */
export function settingKeys(value: unknown = DEFAULT_SETTINGS, prefix = ""): string[] {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return prefix === "" ? [] : [prefix];
  return Object.entries(value as Record<string, unknown>)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .flatMap(([key, child]) => settingKeys(child, prefix === "" ? key : `${prefix}.${key}`));
}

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

/** The color theme in use for the light appearance (reactive). */
export function themeLightId(): string {
  return current().themeLight;
}

/** The color theme in use for the dark appearance (reactive). */
export function themeDarkId(): string {
  return current().themeDark;
}

/** The color theme in use for the appearance now shown (reactive). */
export function activeThemeId(): string {
  return colorScheme() === "dark" ? themeDarkId() : themeLightId();
}

/** The file icon set in use (reactive). */
export function fileIconTheme(): FileIconTheme {
  return current().fileIcons;
}

/** The code highlighter in use (reactive). */
export function highlighter(): Highlighter {
  return current().highlighter;
}

/** The appearance mode in use (reactive). */
export function appearance(): Appearance {
  return current().appearance;
}

/** Whether the code view pins the enclosing scopes (reactive). */
export function stickyHeader(): boolean {
  return current().stickyHeader;
}

export function setStickyHeader(on: boolean): void {
  change({ stickyHeader: on }, true);
}

/** Whether a new line keeps the indentation (reactive). */
export function autoIndent(): boolean {
  return current().autoIndent;
}

/** Whether brackets and quotes close as they are typed (reactive). */
export function autoClose(): boolean {
  return current().autoClose;
}

/** The base keymap setting (reactive). */
export function baseKeymap(): BaseKeymap {
  return current().keymap;
}

/** Whether vim's yanks and deletes go to the system clipboard (reactive). */
export function vimClipboard(): boolean {
  return current().vimClipboard;
}

/** The font settings in use (reactive). */
export function fontSettings(): FontSettings {
  return current().fonts;
}

/** Whether deleting asks first (reactive). */
export function confirmDelete(): boolean {
  return current().confirmDelete;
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
function readTheme(value: unknown): string | null {
  return typeof value === "string" && themes().some((theme) => theme.id === value) ? value : null;
}

/** A highlighter the app has, or null when the value is not one. */function readHighlighter(value: unknown): Highlighter | null {
  return value === "giallo" || value === "nsh" ? value : null;
}

/** An appearance mode, or null when the value is not one. */
export function readAppearance(value: unknown): Appearance | null {
  return value === "system" || value === "light" || value === "dark" ? value : null;
}

/** A base keymap, or null when the value is not one. */
export function readBaseKeymap(value: unknown): BaseKeymap | null {
  return value === "vscode" || value === "vim" ? value : null;
}

/** A boolean setting, or null when the value is not one. */
function readBoolean(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

/** A file icon set the app has, or null when the value is not one. */
export function readFileIconTheme(value: unknown): FileIconTheme | null {
  return value === "comonad" || value === "material" || value === "none" ? value : null;
}

/** The settings a valid file describes, or `null` when it is not one. */
function parseSettings(text: string): { settings: AppSettings; raw: Record<string, unknown> } | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(value)) return null;
  // An older file named one theme for both appearances. It still loads, and
  // the next change writes the two preferences in its place.
  const legacy = value.theme === undefined ? null : readTheme(value.theme);
  if (value.theme !== undefined && legacy === null) return null;
  const light = value.themeLight === undefined ? (legacy ?? DEFAULT_SETTINGS.themeLight) : readTheme(value.themeLight);
  const dark = value.themeDark === undefined ? (legacy ?? DEFAULT_SETTINGS.themeDark) : readTheme(value.themeDark);
  const mode = value.appearance === undefined ? DEFAULT_SETTINGS.appearance : readAppearance(value.appearance);
  const icons = value.fileIcons === undefined ? DEFAULT_SETTINGS.fileIcons : readFileIconTheme(value.fileIcons);
  const code = value.highlighter === undefined ? DEFAULT_SETTINGS.highlighter : readHighlighter(value.highlighter);
  const confirm =
    value.confirmDelete === undefined
      ? DEFAULT_SETTINGS.confirmDelete
      : typeof value.confirmDelete === "boolean"
        ? value.confirmDelete
        : null;
  const map = value.keymap === undefined ? DEFAULT_SETTINGS.keymap : readBaseKeymap(value.keymap);
  const indent = value.autoIndent === undefined ? DEFAULT_SETTINGS.autoIndent : readBoolean(value.autoIndent);
  const close = value.autoClose === undefined ? DEFAULT_SETTINGS.autoClose : readBoolean(value.autoClose);
  const clipboard = value.vimClipboard === undefined ? DEFAULT_SETTINGS.vimClipboard : readBoolean(value.vimClipboard);
  const sticky = value.stickyHeader === undefined ? DEFAULT_SETTINGS.stickyHeader : readBoolean(value.stickyHeader);
  if (light === null || dark === null || mode === null || icons === null || code === null || confirm === null || map === null || indent === null || close === null || sticky === null || clipboard === null) {
    return null;
  }
  return {
    settings: {
      themeLight: light,
      themeDark: dark,
      appearance: mode,
      fileIcons: icons,
      highlighter: code,
      fonts: readFonts(value.fonts),
      confirmDelete: confirm,
      autoIndent: indent,
      autoClose: close,
      stickyHeader: sticky,
      keymap: map,
      vimClipboard: clipboard,
    },
    raw: value,
  };
}

/** Shows `text` as the settings; an invalid file takes the defaults with a notice. */
function applySettingsText(text: string): void {
  const parsed = parseSettings(text);
  if (parsed === null) {
    raw = {};
    current.set({ ...DEFAULT_SETTINGS, fonts: { ...DEFAULT_FONTS } });
    settingsNotice.set(INVALID_SETTINGS_NOTICE);
    return;
  }
  raw = parsed.raw;
  current.set(parsed.settings);
  settingsNotice.set(null);
}

/** The file's text as the settings last read or written; a reload does nothing for it. */
let appliedText: string | null = null;

/**
 * Reads settings.json once. A missing file leaves the defaults; an unreadable
 * or invalid one also leaves them, with a notice, and is not written until a
 * setting changes. The app calls this after `openLaunchFolder`, so tests'
 * stand-in data directory is known.
 */
export async function loadSettings(): Promise<void> {
  if (loaded) return;
  loaded = true;
  // Theme files must be known before a theme id in the file is checked.
  await refreshThemes().catch((e) => console.warn("themes", e));
  const file = settingsFile();
  if (file === null) return;
  watchSettingsFile();
  let text: string;
  try {
    text = await fs.readFile(file, "utf8");
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code !== "ENOENT") settingsNotice.set(INVALID_SETTINGS_NOTICE);
    return;
  }
  appliedText = text;
  applySettingsText(text);
}

let watching = false;
let watchTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * Follows settings.json while the app runs, so a file edited by hand (in the
 * app's code view or elsewhere) reloads the page: its values when it parses,
 * the invalid-file notice and the defaults when it does not. A write of the
 * app's own is left to the writer, which says when it landed.
 */
export function watchSettingsFile(): void {
  if (watching) return;
  const file = settingsFile();
  if (file === null) return;
  watching = true;
  const watched = openFile(file);
  effect(() => {
    const text = watched.text();
    if (text === null || text === appliedText) return;
    clearTimeout(watchTimer);
    const apply = async () => {
      watchTimer = undefined;
      // The poll's text may lag behind the disk; read it again before applying,
      // and leave the newest snapshot to the writer.
      if (settingsWriter.busy(file)) {
        watchTimer = setTimeout(apply, 120);
        return;
      }
      let now: string;
      try {
        now = await fs.readFile(file, "utf8");
      } catch {
        return;
      }
      if (now === appliedText) return;
      if (settingsWriter.busy(file)) {
        watchTimer = setTimeout(apply, 120);
        return;
      }
      appliedText = now;
      void refreshThemes()
        .catch((e) => console.warn("themes", e))
        .then(() => applySettingsText(now));
    };
    watchTimer = setTimeout(apply, 120);
  });
}

/** The file's content, with the app's keys over what an earlier version wrote. */
function fileContent(next: AppSettings): string {
  const { theme: _legacyTheme, ...rest } = raw;
  return JSON.stringify(
    {
      ...rest,
      version: 1,
      themeLight: next.themeLight,
      themeDark: next.themeDark,
      appearance: next.appearance,
      fileIcons: next.fileIcons,
      highlighter: next.highlighter,
      fonts: next.fonts,
      confirmDelete: next.confirmDelete,
      autoIndent: next.autoIndent,
      autoClose: next.autoClose,
      vimClipboard: next.vimClipboard,
      stickyHeader: next.stickyHeader,
      keymap: next.keymap,
    },
    null,
    2,
  ) + "\n";
}

const settingsWriter = createSettingsWriter({
  fs,
  temporary: (file) => `${file}.${crypto.randomUUID()}.tmp`,
  onSaved: (text) => {
    appliedText = text;
    settingsNotice.set(null);
  },
  onError: (e) => console.warn("settings", e),
});

/** Queues `next` as the newest settings to write; a burst ends with the newest. */
function writeSettings(next: AppSettings): void {
  const file = settingsFile();
  if (file === null) return;
  settingsWriter.write(file, fileContent(next));
}

/** Sets a setting, previewing it (`persist: false`) or keeping it for the next launch (the default). */
function change(patch: Partial<AppSettings>, persist: boolean, force = false): void {
  const next = { ...current(), ...patch };
  if (
    !force &&
    next.themeLight === current().themeLight &&
    next.themeDark === current().themeDark &&
    next.appearance === current().appearance &&
    next.fileIcons === current().fileIcons &&
    next.highlighter === current().highlighter &&
    next.confirmDelete === current().confirmDelete &&
    next.autoIndent === current().autoIndent &&
    next.autoClose === current().autoClose &&
    next.vimClipboard === current().vimClipboard &&
    next.stickyHeader === current().stickyHeader &&
    next.keymap === current().keymap &&
    sameFonts(next.fonts, current().fonts)
  ) {
    return;
  }
  current.set(next);
  if (!persist) return;
  // A valid file's unknown keys stay; an invalid one is replaced now that the user changed something.
  settingsNotice.set(null);
  writeSettings(next);
}

/** Chooses the color theme for the appearance now shown; `persist: false` is a live preview. */
export function setThemeId(id: string, options: { persist?: boolean; force?: boolean } = {}): void {
  const theme = themeById(id);
  const patch = colorScheme() === "dark" ? { themeDark: theme.id } : { themeLight: theme.id };
  change(patch, options.persist !== false, options.force === true);
}

/** Chooses the color theme for the light appearance. */
export function setLightThemeId(id: string): void {
  change({ themeLight: themeById(id).id }, true);
}

/** Chooses the color theme for the dark appearance. */
export function setDarkThemeId(id: string): void {
  change({ themeDark: themeById(id).id }, true);
}

/** Chooses the file icon set. */
export function setFileIconTheme(value: FileIconTheme): void {
  change({ fileIcons: value }, true);
}

/** Chooses the code highlighter; the code view reparses with it. */
export function setHighlighter(value: Highlighter): void {
  change({ highlighter: value }, true);
}

/** Turns auto-indent on or off. */
export function setAutoIndent(on: boolean): void {
  change({ autoIndent: on }, true);
}

/** Turns auto-closing brackets and quotes on or off. */
export function setAutoClose(on: boolean): void {
  change({ autoClose: on }, true);
}

/** Sets whether vim's unnamed register is the system clipboard. */
export function setVimClipboard(on: boolean): void {
  change({ vimClipboard: on }, true);
}

/** Chooses the base keymap (the vim mode itself is a later task). */
export function setBaseKeymap(value: BaseKeymap): void {
  change({ keymap: value }, true);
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

/** Asks before deleting in the tree, or not. */
export function setConfirmDelete(on: boolean): void {
  change({ confirmDelete: on }, true);
}
