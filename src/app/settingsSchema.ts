// The Settings page's parts and rows: every key settings.json holds appears
// once, in the part that owns it, with its default, its reset and the words
// search matches. The page draws the controls; this file says what each row
// is, so the every-key-shown test can check the list without an app.

import { DEFAULT_FONTS, FONT_LIMITS, READING_WIDTHS, type ReadingWidth } from "./fontModel";
import {
  activeThemeId,
  appearance,
  autoClose,
  setVimClipboard,
  vimClipboard,
  autoIndent,
  stickyHeader,
  setStickyHeader,
  baseKeymap,
  DEFAULT_SETTINGS,
  fileIconTheme,
  fontSettings,
  highlighter,
  setAppearance,
  setAutoClose,
  setAutoIndent,
  setBaseKeymap,
  setCodeFont,
  setConfirmDelete,
  confirmDelete,
  setDarkThemeId,
  setFileIconTheme,
  setHighlighter,
  setLightThemeId,
  setReadingFont,
  setThemeId,
  setUiFontSize,
  themeDarkId,
  themeLightId,
  type Appearance,
  type BaseKeymap,
  type FileIconTheme,
  type Highlighter,
} from "./settings";
import { hasKeybindingChanges, resetAllKeybindings } from "../keybindings/store";
import { themeById } from "./theme";
import type { IconName } from "./iconNames";
import { resetZoom, zoomLevel } from "./zoom";
import { RECENT_LIMIT } from "./recent";

/** The parts of Settings, in the order the list shows them. */
export type SettingsPart = "general" | "appearance" | "fonts" | "code" | "keybindings" | "about";

export interface SettingsPartDef {
  id: SettingsPart;
  title: string;
  /** The Lucide icon before the name. */
  icon: IconName;
}

/** The parts, in order. */
export const SETTINGS_PARTS: readonly SettingsPartDef[] = [
  { id: "general", title: "General", icon: "settings" },
  { id: "appearance", title: "Appearance", icon: "sun-moon" },
  { id: "fonts", title: "Fonts", icon: "type" },
  { id: "code", title: "Code", icon: "code" },
  { id: "keybindings", title: "Keyboard Shortcuts", icon: "keyboard" },
  { id: "about", title: "About", icon: "info" },
];

/** How a row's value is edited. */
export type SettingsControl =
  | "switch"
  | "choice"
  | "number"
  | "font"
  | "themeLight"
  | "themeDark"
  | "iconTheme"
  | "width"
  | "zoom"
  | "action"
  | "shortcuts"
  | "info";

/** One row of Settings: a setting, an action or a line about the app. */
export interface SettingRow {
  /** The settings.json key; actions and information have a name of their own. */
  key: string;
  part: SettingsPart;
  title: string;
  description: string;
  control: SettingsControl;
  /** More words search matches. */
  keywords?: readonly string[];
  /** The default as a person reads it; absent when the row holds no value. */
  defaultText?: () => string;
  /** Whether the value differs from the default. */
  changed?: () => boolean;
  /** Puts the default back. */
  reset?: () => void;
}

const codeFont = () => fontSettings().code;
const readingFont = () => fontSettings().reading;

/** A theme's default name, as the row shows it. */
function defaultThemeName(id: string): string {
  return themeById(id)?.name ?? "Paper";
}

/**
 * Every row of the page, in part order. A settings key appears once; rows
 * that are not settings (actions and information) are here too.
 */
export const SETTING_ROWS: readonly SettingRow[] = [
  // General: what is not appearance or code.
  {
    key: "general.recent",
    part: "general",
    title: "Recent files",
    description: "Files you opened lately, remembered for each folder and across launches.",
    control: "info",
    keywords: ["history", "recently", "limit"],
  },
  {
    key: "confirmDelete",
    part: "general",
    title: "Confirm before deleting",
    description: "Ask before a file or folder goes to the system trash; a file with unsaved changes always asks.",
    control: "switch",
    keywords: ["delete", "trash", "confirm", "ask", "don't ask again"],
    defaultText: () => (DEFAULT_SETTINGS.confirmDelete ? "On" : "Off"),
    changed: () => confirmDelete() !== DEFAULT_SETTINGS.confirmDelete,
    reset: () => setConfirmDelete(DEFAULT_SETTINGS.confirmDelete),
  },
  {
    key: "general.cli",
    part: "general",
    title: "Command-line tool",
    description: "Install the comonad and como commands so a terminal can open a path, line and column.",
    control: "action",
    keywords: ["terminal", "shell", "command", "install"],
  },
  {
    key: "general.defaultApp",
    part: "general",
    title: "Default app",
    description: "Open files from Finder and the terminal in Comonad.",
    control: "info",
    keywords: ["finder", "open with", "system", "default"],
  },

  // Appearance.
  {
    key: "appearance",
    part: "appearance",
    title: "Appearance",
    description: "Follow the system, or stay light or dark.",
    control: "choice",
    keywords: ["theme", "dark", "light", "system"],
    defaultText: () => "System",
    changed: () => appearance() !== DEFAULT_SETTINGS.appearance,
    reset: () => setAppearance(DEFAULT_SETTINGS.appearance),
  },
  {
    key: "themeLight",
    part: "appearance",
    title: "Theme for light",
    description: "The colors of the code and the interface in the light appearance.",
    control: "themeLight",
    keywords: ["colors", "palette", "themes", "light", "import"],
    defaultText: () => defaultThemeName(DEFAULT_SETTINGS.themeLight),
    changed: () => themeLightId() !== DEFAULT_SETTINGS.themeLight,
    reset: () => setLightThemeId(DEFAULT_SETTINGS.themeLight),
  },
  {
    key: "themeDark",
    part: "appearance",
    title: "Theme for dark",
    description: "The colors of the code and the interface in the dark appearance.",
    control: "themeDark",
    keywords: ["colors", "palette", "themes", "dark", "import"],
    defaultText: () => defaultThemeName(DEFAULT_SETTINGS.themeDark),
    changed: () => themeDarkId() !== DEFAULT_SETTINGS.themeDark,
    reset: () => setDarkThemeId(DEFAULT_SETTINGS.themeDark),
  },
  {
    key: "appearance.themeFiles",
    part: "appearance",
    title: "Theme files",
    description: "Add a VS Code or Zed theme to both lists.",
    control: "action",
    keywords: ["install", "import", "folder", "custom", "themes"],
  },
  {
    key: "fileIcons",
    part: "appearance",
    title: "File icons",
    description: "The icons in the tree, Changes and Quick Open.",
    control: "iconTheme",
    keywords: ["icons", "files", "folders", "material", "none"],
    defaultText: () => "Comonad",
    changed: () => fileIconTheme() !== DEFAULT_SETTINGS.fileIcons,
    reset: () => setFileIconTheme(DEFAULT_SETTINGS.fileIcons),
  },

  // Fonts.
  {
    key: "fonts.code.family",
    part: "fonts",
    title: "Code font",
    description: "The code view, the diff view, code in Markdown, and the find and search fields.",
    control: "font",
    keywords: ["family", "typeface", "monospace", "fallback", "fallbacks"],
    defaultText: () => "JetBrains Mono",
    changed: () => codeFont().family.trim().length > 0,
    reset: () => setCodeFont({ family: DEFAULT_FONTS.code.family }),
  },
  {
    key: "fonts.code.size",
    part: "fonts",
    title: "Code font size",
    description: "The size of code, in points, before zoom.",
    control: "number",
    keywords: ["text size"],
    defaultText: () => String(DEFAULT_FONTS.code.size),
    changed: () => codeFont().size !== DEFAULT_FONTS.code.size,
    reset: () => setCodeFont({ size: DEFAULT_FONTS.code.size }),
  },
  {
    key: "fonts.code.lineHeight",
    part: "fonts",
    title: "Code line height",
    description: "The height of a code row, in points, before zoom.",
    control: "number",
    keywords: ["leading", "spacing"],
    defaultText: () => String(DEFAULT_FONTS.code.lineHeight),
    changed: () => codeFont().lineHeight !== DEFAULT_FONTS.code.lineHeight,
    reset: () => setCodeFont({ lineHeight: DEFAULT_FONTS.code.lineHeight }),
  },
  {
    key: "fonts.code.ligatures",
    part: "fonts",
    title: "Ligatures",
    description: "Draw programming ligatures such as -> and => when the font has them.",
    control: "switch",
    keywords: ["liga", "calt", "symbols"],
    defaultText: () => (DEFAULT_FONTS.code.ligatures ? "On" : "Off"),
    changed: () => codeFont().ligatures !== DEFAULT_FONTS.code.ligatures,
    reset: () => setCodeFont({ ligatures: DEFAULT_FONTS.code.ligatures }),
  },
  {
    key: "fonts.reading.family",
    part: "fonts",
    title: "Reading font",
    description: "Rendered Markdown's prose, its headings and its quotes.",
    control: "font",
    keywords: ["family", "typeface", "serif", "fallback", "fallbacks"],
    defaultText: () => DEFAULT_FONTS.reading.family,
    changed: () => readingFont().family !== DEFAULT_FONTS.reading.family,
    reset: () => setReadingFont({ family: DEFAULT_FONTS.reading.family }),
  },
  {
    key: "fonts.reading.size",
    part: "fonts",
    title: "Reading font size",
    description: "The size of rendered Markdown's prose, in points, before zoom.",
    control: "number",
    keywords: ["text size"],
    defaultText: () => String(DEFAULT_FONTS.reading.size),
    changed: () => readingFont().size !== DEFAULT_FONTS.reading.size,
    reset: () => setReadingFont({ size: DEFAULT_FONTS.reading.size }),
  },
  {
    key: "fonts.reading.lineHeight",
    part: "fonts",
    title: "Reading line height",
    description: "The height of a line of prose, in points, before zoom.",
    control: "number",
    keywords: ["leading", "spacing"],
    defaultText: () => String(DEFAULT_FONTS.reading.lineHeight),
    changed: () => readingFont().lineHeight !== DEFAULT_FONTS.reading.lineHeight,
    reset: () => setReadingFont({ lineHeight: DEFAULT_FONTS.reading.lineHeight }),
  },
  {
    key: "fonts.reading.width",
    part: "fonts",
    title: "Reading width",
    description: "How wide rendered Markdown's column is.",
    control: "width",
    keywords: ["column", "measure", "narrow", "wide"],
    defaultText: () => READING_WIDTHS.find((w) => w.id === DEFAULT_FONTS.reading.width)?.label ?? "Medium",
    changed: () => readingFont().width !== DEFAULT_FONTS.reading.width,
    reset: () => setReadingFont({ width: DEFAULT_FONTS.reading.width }),
  },
  {
    key: "fonts.uiSize",
    part: "fonts",
    title: "Interface font size",
    description: "The tree, panels and palette, in points, before zoom.",
    control: "number",
    keywords: ["ui", "text size"],
    defaultText: () => String(DEFAULT_FONTS.uiSize),
    changed: () => fontSettings().uiSize !== DEFAULT_FONTS.uiSize,
    reset: () => setUiFontSize(DEFAULT_FONTS.uiSize),
  },
  {
    key: "ui.zoom",
    part: "fonts",
    title: "Zoom",
    description: "Scales every size in the app on top of the settings above.",
    control: "zoom",
    keywords: ["scale", "level", "100%", "reset"],
    defaultText: () => "100%",
    changed: () => zoomLevel() !== 1,
    reset: resetZoom,
  },

  // Code.
  {
    key: "highlighter",
    part: "code",
    title: "Highlighter",
    description: "Giallo uses the theme's VS Code colors; nsh draws its built-in palette.",
    control: "choice",
    keywords: ["giallo", "nsh", "syntax", "colors", "highlighting"],
    defaultText: () => "Giallo",
    changed: () => highlighter() !== DEFAULT_SETTINGS.highlighter,
    reset: () => setHighlighter(DEFAULT_SETTINGS.highlighter),
  },
  {
    key: "autoIndent",
    part: "code",
    title: "Auto-indent",
    description: "A new line keeps the indentation, and indents after an opening bracket.",
    control: "switch",
    keywords: ["indent", "newline", "enter", "format"],
    defaultText: () => (DEFAULT_SETTINGS.autoIndent ? "On" : "Off"),
    changed: () => autoIndent() !== DEFAULT_SETTINGS.autoIndent,
    reset: () => setAutoIndent(DEFAULT_SETTINGS.autoIndent),
  },
  {
    key: "stickyHeader",
    part: "code",
    title: "Sticky header",
    description: "Pin the first lines of the enclosing function, class or heading at the top of the code view.",
    control: "switch",
    keywords: ["scope", "breadcrumb", "pin", "structure", "outline"],
    defaultText: () => (DEFAULT_SETTINGS.stickyHeader ? "On" : "Off"),
    changed: () => stickyHeader() !== DEFAULT_SETTINGS.stickyHeader,
    reset: () => setStickyHeader(DEFAULT_SETTINGS.stickyHeader),
  },
  {
    key: "autoClose",
    part: "code",
    title: "Auto-close brackets and quotes",
    description: "Typing an opening bracket or quote closes it.",
    control: "switch",
    keywords: ["bracket", "quote", "pair", "syntax"],
    defaultText: () => (DEFAULT_SETTINGS.autoClose ? "On" : "Off"),
    changed: () => autoClose() !== DEFAULT_SETTINGS.autoClose,
    reset: () => setAutoClose(DEFAULT_SETTINGS.autoClose),
  },
  {
    key: "keymap",
    part: "code",
    title: "Base keymap",
    description: "The keys the code view starts from: VS Code's, or Vim's modal keys.",
    control: "choice",
    keywords: ["vim", "vscode", "mode", "editor", "keyboard"],
    defaultText: () => "VS Code",
    changed: () => baseKeymap() !== DEFAULT_SETTINGS.keymap,
    reset: () => setBaseKeymap(DEFAULT_SETTINGS.keymap),
  },
  {
    key: "vimClipboard",
    part: "code",
    title: "Vim uses the system clipboard",
    description: "Yanks and deletes without a named register go to the clipboard, and p pastes from it.",
    control: "switch",
    keywords: ["vim", "clipboard", "register", "yank", "paste"],
    defaultText: () => (DEFAULT_SETTINGS.vimClipboard ? "On" : "Off"),
    changed: () => vimClipboard() !== DEFAULT_SETTINGS.vimClipboard,
    reset: () => setVimClipboard(DEFAULT_SETTINGS.vimClipboard),
  },

  // Keyboard shortcuts: one part, one list of every command and its keys.
  {
    key: "keybindings.list",
    part: "keybindings",
    title: "Keyboard shortcuts",
    description: "Every command, its key, and the file that changes them.",
    control: "shortcuts",
    keywords: ["keys", "shortcut", "binding", "keybindings.json", "conflict", "record"],
    defaultText: () => "Default keys",
    changed: hasKeybindingChanges,
    reset: resetAllKeybindings,
  },

  // About: the app, its licenses and its settings file.
  {
    key: "about.info",
    part: "about",
    title: "Comonad",
    description: "A reading-first code browser for the age of AI coding agents.",
    control: "info",
    keywords: ["version", "build", "name", "app"],
  },
  {
    key: "about.file",
    part: "about",
    title: "Settings file",
    description: "Where settings.json lives.",
    control: "action",
    keywords: ["path", "json", "reveal", "folder"],
  },
  {
    key: "about.licenses",
    part: "about",
    title: "Third-party licenses",
    description: "Every crate, grammar, theme and asset the app ships.",
    control: "action",
    keywords: ["notices", "credits", "giallo", "epl"],
  },
];

/** The rows of one part, in order. */
export function rowsInPart(part: SettingsPart): SettingRow[] {
  return SETTING_ROWS.filter((row) => row.part === part);
}

/** Whether `row` matches `query`, by its name and description (case ignored). */
export function rowMatches(row: SettingRow, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (q.length === 0) return true;
  const part = SETTINGS_PARTS.find((p) => p.id === row.part)?.title ?? "";
  const words = [row.title, row.description, ...(row.keywords ?? []), part, row.key].join(" ").toLowerCase();
  return q.split(/\s+/).every((word) => words.includes(word));
}

/** The limits of the numeric rows, by key. */
export const NUMBER_LIMITS: Record<string, { min: number; max: number }> = {
  "fonts.code.size": FONT_LIMITS.codeSize,
  "fonts.code.lineHeight": FONT_LIMITS.codeLineHeight,
  "fonts.reading.size": FONT_LIMITS.readingSize,
  "fonts.reading.lineHeight": FONT_LIMITS.readingLineHeight,
  "fonts.uiSize": FONT_LIMITS.uiSize,
};

/** The reading widths, for the width row. */
export const READING_WIDTH_OPTIONS: readonly { id: ReadingWidth; label: string }[] = READING_WIDTHS;

/** The file icon choices. */
export const FILE_ICON_OPTIONS: readonly { id: FileIconTheme; label: string; detail: string }[] = [
  { id: "comonad", label: "Comonad", detail: "Comonad's own set" },
  { id: "material", label: "Material", detail: "Material Icon Theme" },
  { id: "none", label: "None", detail: "No file icons" },
];

/** The appearance choices. */
export const APPEARANCE_OPTIONS: readonly { id: Appearance; label: string; detail: string }[] = [
  { id: "system", label: "System", detail: "Follow the system" },
  { id: "light", label: "Light", detail: "Always light" },
  { id: "dark", label: "Dark", detail: "Always dark" },
];

/** The highlighter choices. */
export const HIGHLIGHTER_OPTIONS: readonly { id: Highlighter; label: string; detail: string }[] = [
  { id: "giallo", label: "Giallo", detail: "The theme's VS Code colors" },
  { id: "nsh", label: "nsh", detail: "nsh's built-in palette" },
];

/** The base keymap choices. */
export const KEYMAP_OPTIONS: readonly { id: BaseKeymap; label: string; detail: string }[] = [
  { id: "vscode", label: "VS Code", detail: "VS Code's keys" },
  { id: "vim", label: "Vim", detail: "Modes, motions, operators and the : line" },
];

/** The recent-files line's value. */
export const RECENT_FILES_VALUE = `${RECENT_LIMIT} per folder`;
