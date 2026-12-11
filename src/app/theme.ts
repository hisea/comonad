// The app's color themes: one set of UI tokens for the light appearance and
// one for the dark, plus the giallo syntax theme each names. nsh's `setTheme`
// takes the tokens; the appearance is nsh's own (`setColorScheme`), so `dark:`
// classes and the widgets follow it. Built-ins are listed here; themes the
// user installs are added from their files (`themeStore.ts`).

import { signal, type Theme } from "nsh";
import { DEFAULT_FONTS, round1 } from "./fontModel";
import { themeForZoom } from "./zoom";

export type ThemeId = "comonad" | "github" | "solarized" | "one" | "nord";

/** The UI tokens every theme carries, under their class names. */
export interface ThemeColors {
  background: string;
  foreground: string;
  card: string;
  "card-foreground": string;
  popover: string;
  "popover-foreground": string;
  primary: string;
  "primary-foreground": string;
  secondary: string;
  "secondary-foreground": string;
  muted: string;
  "muted-foreground": string;
  accent: string;
  "accent-foreground": string;
  destructive: string;
  border: string;
  input: string;
  ring: string;
  /** A find match, and the current one (background tints over the theme's background). */
  find: string;
  "find-current": string;
  /** Added and removed diff rows, and the stronger tints of the words changed in them. */
  "diff-added": string;
  "diff-removed": string;
  "diff-added-strong": string;
  "diff-removed-strong": string;
  /** Changed files in the tree and the Changes panel: 3:1 or better on the sidebar and selected row. */
  "change-added": string;
  "change-untracked": string;
  "change-modified": string;
  "change-renamed": string;
  "change-deleted": string;
  "chart-1": string;
  "chart-2": string;
  "chart-3": string;
  "chart-4": string;
  "chart-5": string;
  sidebar: string;
  "sidebar-foreground": string;
  "sidebar-primary": string;
  "sidebar-primary-foreground": string;
  "sidebar-accent": string;
  "sidebar-accent-foreground": string;
  "sidebar-border": string;
  "sidebar-ring": string;
}

/** A giallo (VS Code TextMate) theme registered under `name`. */
export interface SyntaxTheme {
  name: string;
}

/** A color theme: its UI tokens and the giallo themes for its code. */
export interface ColorTheme {
  id: string;
  name: string;
  light: ThemeColors;
  dark: ThemeColors;
  /** The giallo theme names for the two appearances. */
  syntax: { light: SyntaxTheme; dark: SyntaxTheme };
  /** Built-in, or read from a theme file the user installed. */
  source: "builtin" | "imported";
  /** An imported theme's file (not set for the built-ins). */
  file?: string;
}

/** shadcn's `neutral`: the look the app had before themes, kept as "Comonad". */
export const NEUTRAL_LIGHT: ThemeColors = {
  background: "#ffffff",
  foreground: "#252525",
  card: "#ffffff",
  "card-foreground": "#252525",
  popover: "#ffffff",
  "popover-foreground": "#252525",
  primary: "#343434",
  "primary-foreground": "#fbfbfb",
  secondary: "#f6f6f6",
  "secondary-foreground": "#343434",
  muted: "#f6f6f6",
  "muted-foreground": "#707070",
  accent: "#f6f6f6",
  "accent-foreground": "#343434",
  destructive: "#e7000b",
  border: "#e5e5e5",
  input: "#e5e5e5",
  ring: "#b5b5b5",
  find: "#fcd34d99",
  "find-current": "#fbbf2499",
  "diff-added": "#22c55e1f",
  "diff-removed": "#ef44441f",
  "diff-added-strong": "#22c55e3d",
  "diff-removed-strong": "#ef44443d",
  "change-added": "#1d7a4b",
  "change-untracked": "#1d7a4b",
  "change-modified": "#a65c00",
  "change-renamed": "#6d28d9",
  "change-deleted": "#b91c1c",
  "chart-1": "#dedede",
  "chart-2": "#8e8e8e",
  "chart-3": "#707070",
  "chart-4": "#5e5e5e",
  "chart-5": "#454545",
  sidebar: "#fbfbfb",
  "sidebar-foreground": "#252525",
  "sidebar-primary": "#343434",
  "sidebar-primary-foreground": "#fbfbfb",
  "sidebar-accent": "#f6f6f6",
  "sidebar-accent-foreground": "#343434",
  "sidebar-border": "#e5e5e5",
  "sidebar-ring": "#b5b5b5",
};

export const NEUTRAL_DARK: ThemeColors = {
  background: "#252525",
  foreground: "#fbfbfb",
  card: "#343434",
  "card-foreground": "#fbfbfb",
  popover: "#343434",
  "popover-foreground": "#fbfbfb",
  primary: "#eaeaea",
  "primary-foreground": "#343434",
  secondary: "#454545",
  "secondary-foreground": "#fbfbfb",
  muted: "#454545",
  "muted-foreground": "#b5b5b5",
  accent: "#454545",
  "accent-foreground": "#fbfbfb",
  destructive: "#ff6467",
  border: "#ffffff1a",
  input: "#ffffff26",
  ring: "#8e8e8e",
  find: "#fbbf244d",
  "find-current": "#fbbf2473",
  "diff-added": "#22c55e26",
  "diff-removed": "#ef444426",
  "diff-added-strong": "#22c55e33",
  "diff-removed-strong": "#ef444433",
  "change-added": "#5fcf9a",
  "change-untracked": "#5fcf9a",
  "change-modified": "#f5a524",
  "change-renamed": "#c4b5fd",
  "change-deleted": "#fca5a5",
  "chart-1": "#dedede",
  "chart-2": "#8e8e8e",
  "chart-3": "#707070",
  "chart-4": "#5e5e5e",
  "chart-5": "#454545",
  sidebar: "#343434",
  "sidebar-foreground": "#fbfbfb",
  "sidebar-primary": "#eaeaea",
  "sidebar-primary-foreground": "#343434",
  "sidebar-accent": "#454545",
  "sidebar-accent-foreground": "#fbfbfb",
  "sidebar-border": "#ffffff1a",
  "sidebar-ring": "#8e8e8e",
};

const GITHUB_LIGHT: ThemeColors = {
  ...NEUTRAL_LIGHT,
  background: "#ffffff",
  foreground: "#1f2328",
  card: "#ffffff",
  "card-foreground": "#1f2328",
  popover: "#ffffff",
  "popover-foreground": "#1f2328",
  primary: "#0969da",
  "primary-foreground": "#ffffff",
  secondary: "#f6f8fa",
  "secondary-foreground": "#1f2328",
  muted: "#f6f8fa",
  "muted-foreground": "#656d76",
  accent: "#f6f8fa",
  "accent-foreground": "#1f2328",
  destructive: "#cf222e",
  border: "#d0d7de",
  input: "#d0d7de",
  ring: "#0969da",
  sidebar: "#f6f8fa",
  "sidebar-foreground": "#1f2328",
  "sidebar-primary": "#0969da",
  "sidebar-primary-foreground": "#ffffff",
  "sidebar-accent": "#eaeef2",
  "sidebar-accent-foreground": "#1f2328",
  "sidebar-border": "#d0d7de",
  "sidebar-ring": "#0969da",
};

const GITHUB_DARK: ThemeColors = {
  ...NEUTRAL_DARK,
  background: "#0d1117",
  foreground: "#e6edf3",
  card: "#161b22",
  "card-foreground": "#e6edf3",
  popover: "#161b22",
  "popover-foreground": "#e6edf3",
  primary: "#1f6feb",
  "primary-foreground": "#ffffff",
  secondary: "#21262d",
  "secondary-foreground": "#e6edf3",
  muted: "#21262d",
  "muted-foreground": "#8b949e",
  accent: "#21262d",
  "accent-foreground": "#e6edf3",
  destructive: "#f85149",
  border: "#30363d",
  input: "#30363d",
  ring: "#1f6feb",
  sidebar: "#161b22",
  "sidebar-foreground": "#e6edf3",
  "sidebar-primary": "#1f6feb",
  "sidebar-primary-foreground": "#ffffff",
  "sidebar-accent": "#21262d",
  "sidebar-accent-foreground": "#e6edf3",
  "sidebar-border": "#30363d",
  "sidebar-ring": "#1f6feb",
};

const SOLARIZED_LIGHT: ThemeColors = {
  ...NEUTRAL_LIGHT,
  background: "#fdf6e3",
  foreground: "#073642",
  card: "#eee8d5",
  "card-foreground": "#073642",
  popover: "#eee8d5",
  "popover-foreground": "#073642",
  primary: "#1f6f9e",
  "primary-foreground": "#fdf6e3",
  secondary: "#eee8d5",
  "secondary-foreground": "#073642",
  muted: "#eee8d5",
  "muted-foreground": "#586e75",
  accent: "#eee8d5",
  "accent-foreground": "#073642",
  destructive: "#dc322f",
  border: "#d9d2bd",
  input: "#d9d2bd",
  ring: "#1f6f9e",
  sidebar: "#eee8d5",
  "sidebar-foreground": "#073642",
  "sidebar-primary": "#1f6f9e",
  "sidebar-primary-foreground": "#fdf6e3",
  "sidebar-accent": "#e3ddc9",
  "sidebar-accent-foreground": "#073642",
  "sidebar-border": "#d9d2bd",
  "sidebar-ring": "#1f6f9e",
};

const SOLARIZED_DARK: ThemeColors = {
  ...NEUTRAL_DARK,
  background: "#002b36",
  foreground: "#eee8d5",
  card: "#073642",
  "card-foreground": "#eee8d5",
  popover: "#073642",
  "popover-foreground": "#eee8d5",
  primary: "#5aa6d0",
  "primary-foreground": "#002b36",
  secondary: "#073642",
  "secondary-foreground": "#eee8d5",
  muted: "#073642",
  "muted-foreground": "#93a1a1",
  accent: "#073642",
  "accent-foreground": "#eee8d5",
  destructive: "#dc322f",
  border: "#0b4a5a",
  input: "#0b4a5a",
  ring: "#5aa6d0",
  find: "#fbbf244d",
  "find-current": "#fbbf2466",
  sidebar: "#073642",
  "sidebar-foreground": "#eee8d5",
  "sidebar-primary": "#5aa6d0",
  "sidebar-primary-foreground": "#002b36",
  "sidebar-accent": "#0b4a5a",
  "sidebar-accent-foreground": "#eee8d5",
  "sidebar-border": "#0b4a5a",
  "sidebar-ring": "#5aa6d0",
};

const ONE_LIGHT: ThemeColors = {
  ...NEUTRAL_LIGHT,
  background: "#fafafa",
  foreground: "#383a42",
  card: "#ffffff",
  "card-foreground": "#383a42",
  popover: "#ffffff",
  "popover-foreground": "#383a42",
  primary: "#2f65d4",
  "primary-foreground": "#ffffff",
  secondary: "#eaeaeb",
  "secondary-foreground": "#383a42",
  muted: "#eaeaeb",
  "muted-foreground": "#686b77",
  accent: "#eaeaeb",
  "accent-foreground": "#383a42",
  destructive: "#d13b2e",
  border: "#d7d7d8",
  input: "#d7d7d8",
  ring: "#2f65d4",
  sidebar: "#f0f0f1",
  "sidebar-foreground": "#383a42",
  "sidebar-primary": "#2f65d4",
  "sidebar-primary-foreground": "#ffffff",
  "sidebar-accent": "#eaeaeb",
  "sidebar-accent-foreground": "#383a42",
  "sidebar-border": "#d7d7d8",
  "sidebar-ring": "#2f65d4",
};

const ONE_DARK: ThemeColors = {
  ...NEUTRAL_DARK,
  background: "#282c34",
  foreground: "#abb2bf",
  card: "#21252b",
  "card-foreground": "#abb2bf",
  popover: "#21252b",
  "popover-foreground": "#abb2bf",
  primary: "#61afef",
  "primary-foreground": "#282c34",
  secondary: "#3a404b",
  "secondary-foreground": "#abb2bf",
  muted: "#3a404b",
  "muted-foreground": "#9aa2af",
  accent: "#3a404b",
  "accent-foreground": "#abb2bf",
  destructive: "#e06c75",
  border: "#3a404b",
  input: "#3a404b",
  ring: "#61afef",
  find: "#fbbf241a",
  "find-current": "#f59e0b26",
  sidebar: "#21252b",
  "sidebar-foreground": "#abb2bf",
  "sidebar-primary": "#61afef",
  "sidebar-primary-foreground": "#282c34",
  "sidebar-accent": "#3a404b",
  "sidebar-accent-foreground": "#abb2bf",
  "sidebar-border": "#3a404b",
  "sidebar-ring": "#61afef",
};

const NORD_LIGHT: ThemeColors = {
  ...NEUTRAL_LIGHT,
  background: "#eceff4",
  foreground: "#2e3440",
  card: "#e5e9f0",
  "card-foreground": "#2e3440",
  popover: "#e5e9f0",
  "popover-foreground": "#2e3440",
  primary: "#35608d",
  "primary-foreground": "#eceff4",
  secondary: "#d8dee9",
  "secondary-foreground": "#2e3440",
  muted: "#e5e9f0",
  "muted-foreground": "#4c566a",
  accent: "#d8dee9",
  "accent-foreground": "#2e3440",
  destructive: "#bf616a",
  border: "#d8dee9",
  input: "#d8dee9",
  ring: "#35608d",
  sidebar: "#e5e9f0",
  "sidebar-foreground": "#2e3440",
  "sidebar-primary": "#35608d",
  "sidebar-primary-foreground": "#eceff4",
  "sidebar-accent": "#d8dee9",
  "sidebar-accent-foreground": "#2e3440",
  "sidebar-border": "#d8dee9",
  "sidebar-ring": "#35608d",
};

const NORD_DARK: ThemeColors = {
  ...NEUTRAL_DARK,
  background: "#2e3440",
  foreground: "#e5e9f0",
  card: "#3b4252",
  "card-foreground": "#e5e9f0",
  popover: "#3b4252",
  "popover-foreground": "#e5e9f0",
  primary: "#88c0d0",
  "primary-foreground": "#2e3440",
  secondary: "#434c5e",
  "secondary-foreground": "#eceff4",
  muted: "#434c5e",
  "muted-foreground": "#c3cad6",
  accent: "#434c5e",
  "accent-foreground": "#eceff4",
  destructive: "#bf616a",
  border: "#434c5e",
  input: "#434c5e",
  ring: "#88c0d0",
  find: "#fbbf244d",
  "find-current": "#fbbf2459",
  sidebar: "#3b4252",
  "sidebar-foreground": "#e5e9f0",
  "sidebar-primary": "#88c0d0",
  "sidebar-primary-foreground": "#2e3440",
  "sidebar-accent": "#434c5e",
  "sidebar-accent-foreground": "#eceff4",
  "sidebar-border": "#434c5e",
  "sidebar-ring": "#88c0d0",
};

/** The five themes the app ships, in the order the palette and Settings list them. */
export const COLOR_THEMES: readonly ColorTheme[] = [
  {
    id: "comonad",
    name: "Comonad",
    light: NEUTRAL_LIGHT,
    dark: NEUTRAL_DARK,
    syntax: { light: { name: "comonad-vscode-light-plus" }, dark: { name: "comonad-vscode-dark-plus" } },
    source: "builtin",
  },
  {
    id: "github",
    name: "GitHub",
    light: GITHUB_LIGHT,
    dark: GITHUB_DARK,
    syntax: { light: { name: "github-light" }, dark: { name: "github-dark" } },
    source: "builtin",
  },
  {
    id: "solarized",
    name: "Solarized",
    light: SOLARIZED_LIGHT,
    dark: SOLARIZED_DARK,
    syntax: { light: { name: "solarized-light" }, dark: { name: "solarized-dark" } },
    source: "builtin",
  },
  {
    id: "one",
    name: "One",
    light: ONE_LIGHT,
    dark: ONE_DARK,
    syntax: { light: { name: "one-light" }, dark: { name: "one-dark-pro" } },
    source: "builtin",
  },
  {
    id: "nord",
    name: "Nord",
    light: NORD_LIGHT,
    dark: NORD_DARK,
    syntax: { light: { name: "nord" }, dark: { name: "nord" } },
    source: "builtin",
  },
];

const imported = signal<readonly ColorTheme[]>([]);

/** Replaces the imported themes (theme files are read when the app starts and after an install). */
export function setImportedThemes(themes: readonly ColorTheme[]): void {
  imported.set(themes);
}

/** The imported themes (reactive), sorted by name. */
export function importedThemes(): readonly ColorTheme[] {
  return imported();
}

/** Every theme the app can show (reactive): the built-ins, then the imported ones. */
export function themes(): readonly ColorTheme[] {
  return [...COLOR_THEMES, ...imported()];
}

/** The theme with `id`, or the default when it is not one of the app's. */
export function themeById(id: string): ColorTheme {
  return themes().find((theme) => theme.id === id) ?? COLOR_THEMES[0];
}

/** The app's theme for the zoom level `level` and UI font size `uiSize`: its scaled text tokens and both appearances' colors. */
export function themeFor(level: number, id: string, uiSize: number = DEFAULT_FONTS.uiSize): Theme {
  const theme = themeById(id);
  const base = themeForZoom(level).cssVars.theme ?? {};
  const ratio = uiSize / DEFAULT_FONTS.uiSize;
  // The UI's own text tokens follow its size; the reading and code views set
  // their sizes from the font settings instead.
  const text: Record<string, string | number> = {};
  for (const [name, value] of Object.entries(base)) {
    const px = typeof value === "string" && name.startsWith("text-") ? /^(-?\d+(?:\.\d+)?)px$/.exec(value) : null;
    text[name] = px ? `${round1(Number(px[1]) * ratio)}px` : value;
  }
  return {
    cssVars: {
      theme: { radius: "0.625rem", ...text },
      light: { ...theme.light },
      dark: { ...theme.dark },
    },
  };
}
