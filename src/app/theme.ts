// The app's color themes: one set of UI tokens for the light appearance and
// one for the dark, plus the giallo syntax theme each names. nsh's `setTheme`
// takes the tokens; the appearance is nsh's own (`setColorScheme`), so `dark:`
// classes and the widgets follow it. Built-ins are listed here; themes the
// user installs are added from their files (`themeStore.ts`).

import { signal, type Theme } from "nsh";
import { DEFAULT_FONTS, round1 } from "./fontModel";
import { CODE_FAMILY, UI_FAMILY } from "./uiFonts";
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
  /** A filled button, switch or badge, and its label and icons; `primary` colors text and strokes. */
  "primary-fill": string;
  "primary-fill-foreground": string;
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
  /** The code view's gutter and overview ruler marks of lines that differ from the comparison base. */
  "mark-added": string;
  "mark-modified": string;
  "mark-removed": string;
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
  /** The outer surround behind the toolbar, tree, text panel and sidebar. */
  window: string;
  /** The toolbar and the file tree: one plane, a tone step from the editor's `background`. */
  chrome: string;
  /** Selected text in the code editor and rendered Markdown. */
  selection: string;
  /** The code editor's caret. */
  caret: string;
  /** The calm category palette of Comonad's file icons, each 3:1 or better on chrome. */
  "icon-code": string;
  "icon-markup": string;
  "icon-data": string;
  "icon-config": string;
  "icon-docs": string;
  "icon-media": string;
  "icon-test": string;
  "icon-build": string;
  "icon-default": string;
  "icon-folder": string;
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
  /** The reading face the theme prefers while the setting is still the system default. */
  readingFont?: string;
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
  "primary-fill": "#343434",
  "primary-fill-foreground": "#fbfbfb",
  secondary: "#f6f6f6",
  "secondary-foreground": "#343434",
  muted: "#f6f6f6",
  "muted-foreground": "#707070",
  accent: "#ededed",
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
  "mark-added": "#5ba377",
  "mark-modified": "#c2903f",
  "mark-removed": "#cf6f69",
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
  window: "#f4f4f5",
  chrome: "#f7f7f7",
  selection: "#b5b5b580",
  caret: "#343434",
  "icon-code": "#5e5e5e",
  "icon-markup": "#707070",
  "icon-data": "#5e6b5e",
  "icon-config": "#6b625e",
  "icon-docs": "#6b6b6b",
  "icon-media": "#6d5f70",
  "icon-test": "#4f6b55",
  "icon-build": "#70604a",
  "icon-default": "#707070",
  "icon-folder": "#737373",
  sidebar: "#f7f7f7",
  "sidebar-foreground": "#252525",
  "sidebar-primary": "#343434",
  "sidebar-primary-foreground": "#fbfbfb",
  "sidebar-accent": "#ededed",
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
  "primary-fill": "#eaeaea",
  "primary-fill-foreground": "#343434",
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
  "mark-added": "#4f9a70",
  "mark-modified": "#b38a45",
  "mark-removed": "#bd6b68",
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
  window: "#1c1c1c",
  chrome: "#1f1f1f",
  selection: "#8e8e8e66",
  caret: "#eaeaea",
  "icon-code": "#a3a3a3",
  "icon-markup": "#b5b5b5",
  "icon-data": "#9aa89a",
  "icon-config": "#b0a79f",
  "icon-docs": "#b5b5b5",
  "icon-media": "#b6a6b8",
  "icon-test": "#8fbf98",
  "icon-build": "#c2ad92",
  "icon-default": "#b5b5b5",
  "icon-folder": "#9a9a9a",
  sidebar: "#343434",
  "sidebar-foreground": "#fbfbfb",
  "sidebar-primary": "#eaeaea",
  "sidebar-primary-foreground": "#343434",
  "sidebar-accent": "#454545",
  "sidebar-accent-foreground": "#fbfbfb",
  "sidebar-border": "#ffffff1a",
  "sidebar-ring": "#8e8e8e",
};

/** The surfaces each theme takes from its own palette. */
type SurfaceToken = "background" | "window" | "chrome" | "sidebar";

/**
 * The Comonad tokens without their surfaces, for the themes below to start
 * from: a theme that leaves a surface out does not type-check, so none of them
 * can fall back to the Comonad greys.
 */
function withoutSurfaces({ background, window, chrome, sidebar, ...rest }: ThemeColors): Omit<ThemeColors, SurfaceToken> {
  return rest;
}

const SHARED_LIGHT = withoutSurfaces(NEUTRAL_LIGHT);
const SHARED_DARK = withoutSurfaces(NEUTRAL_DARK);

const GITHUB_LIGHT: ThemeColors = {
  ...SHARED_LIGHT,
  background: "#ffffff",
  foreground: "#1f2328",
  card: "#ffffff",
  "card-foreground": "#1f2328",
  popover: "#ffffff",
  "popover-foreground": "#1f2328",
  primary: "#0969da",
  "primary-foreground": "#ffffff",
  "primary-fill": "#0969da",
  "primary-fill-foreground": "#ffffff",
  secondary: "#f6f8fa",
  "secondary-foreground": "#1f2328",
  muted: "#eaeef2",
  "muted-foreground": "#59636e",
  accent: "#eaeef2",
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
  window: "#eaeef2",
  chrome: "#f6f8fa",
  "mark-added": "#4a9c5d",
  "mark-modified": "#bb8a2f",
  "mark-removed": "#cf5f63",
};

const GITHUB_DARK: ThemeColors = {
  ...SHARED_DARK,
  background: "#0d1117",
  foreground: "#e6edf3",
  card: "#161b22",
  "card-foreground": "#e6edf3",
  popover: "#161b22",
  "popover-foreground": "#e6edf3",
  primary: "#1f6feb",
  "primary-foreground": "#ffffff",
  "primary-fill": "#1f6feb",
  "primary-fill-foreground": "#ffffff",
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
  window: "#010409",
  chrome: "#161b22",
  "mark-added": "#3f8f52",
  "mark-modified": "#a8802f",
  "mark-removed": "#c25b58",
};

const SOLARIZED_LIGHT: ThemeColors = {
  ...SHARED_LIGHT,
  background: "#fdf6e3",
  foreground: "#073642",
  card: "#eee8d5",
  "card-foreground": "#073642",
  popover: "#eee8d5",
  "popover-foreground": "#073642",
  primary: "#1f6f9e",
  "primary-foreground": "#fdf6e3",
  "primary-fill": "#1f6f9e",
  "primary-fill-foreground": "#fdf6e3",
  secondary: "#eee8d5",
  "secondary-foreground": "#073642",
  muted: "#eee8d5",
  "muted-foreground": "#4d6269",
  accent: "#e3ddc9",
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
  window: "#e4ddc9",
  chrome: "#eee8d5",
  "mark-added": "#859900",
  "mark-modified": "#b58900",
  "mark-removed": "#cb4b16",
};

const SOLARIZED_DARK: ThemeColors = {
  ...SHARED_DARK,
  background: "#002b36",
  foreground: "#eee8d5",
  card: "#073642",
  "card-foreground": "#eee8d5",
  popover: "#073642",
  "popover-foreground": "#eee8d5",
  primary: "#5aa6d0",
  "primary-foreground": "#002b36",
  "primary-fill": "#5aa6d0",
  "primary-fill-foreground": "#002b36",
  secondary: "#073642",
  "secondary-foreground": "#eee8d5",
  muted: "#073642",
  "muted-foreground": "#93a1a1",
  accent: "#0b4a5a",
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
  window: "#00212b",
  chrome: "#073642",
  "mark-added": "#728500",
  "mark-modified": "#9e7800",
  "mark-removed": "#b85a3a",
};

const ONE_LIGHT: ThemeColors = {
  ...SHARED_LIGHT,
  background: "#fafafa",
  foreground: "#383a42",
  card: "#ffffff",
  "card-foreground": "#383a42",
  popover: "#ffffff",
  "popover-foreground": "#383a42",
  primary: "#2f65d4",
  "primary-foreground": "#ffffff",
  "primary-fill": "#2f65d4",
  "primary-fill-foreground": "#ffffff",
  secondary: "#eaeaeb",
  "secondary-foreground": "#383a42",
  muted: "#eaeaeb",
  "muted-foreground": "#5d606c",
  accent: "#dbdbdc",
  "accent-foreground": "#383a42",
  destructive: "#d13b2e",
  border: "#d7d7d8",
  input: "#d7d7d8",
  ring: "#2f65d4",
  sidebar: "#eaeaeb",
  "sidebar-foreground": "#383a42",
  "sidebar-primary": "#2f65d4",
  "sidebar-primary-foreground": "#ffffff",
  "sidebar-accent": "#dbdbdc",
  "sidebar-accent-foreground": "#383a42",
  "sidebar-border": "#d7d7d8",
  "sidebar-ring": "#2f65d4",
  window: "#dbdbdc",
  chrome: "#eaeaeb",
  "mark-added": "#5a9e59",
  "mark-modified": "#b9891f",
  "mark-removed": "#cc6560",
};

const ONE_DARK: ThemeColors = {
  ...SHARED_DARK,
  background: "#282c34",
  foreground: "#abb2bf",
  card: "#21252b",
  "card-foreground": "#abb2bf",
  popover: "#21252b",
  "popover-foreground": "#abb2bf",
  primary: "#61afef",
  "primary-foreground": "#282c34",
  "primary-fill": "#61afef",
  "primary-fill-foreground": "#282c34",
  secondary: "#3a404b",
  "secondary-foreground": "#abb2bf",
  muted: "#3a404b",
  "muted-foreground": "#b6bdc8",
  accent: "#3a404b",
  "accent-foreground": "#abb2bf",
  destructive: "#e06c75",
  border: "#3a404b",
  input: "#3a404b",
  ring: "#61afef",
  selection: "#61afef33",
  caret: "#61afef",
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
  window: "#1b1d23",
  chrome: "#21252b",
  "mark-added": "#739a5f",
  "mark-modified": "#b59a62",
  "mark-removed": "#b8666d",
};

const NORD_LIGHT: ThemeColors = {
  ...SHARED_LIGHT,
  background: "#eceff4",
  foreground: "#2e3440",
  card: "#e5e9f0",
  "card-foreground": "#2e3440",
  popover: "#e5e9f0",
  "popover-foreground": "#2e3440",
  primary: "#35608d",
  "primary-foreground": "#eceff4",
  "primary-fill": "#35608d",
  "primary-fill-foreground": "#eceff4",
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
  window: "#d8dee9",
  chrome: "#e5e9f0",
  "mark-added": "#6f9457",
  "mark-modified": "#b08830",
  "mark-removed": "#b4565f",
};

const NORD_DARK: ThemeColors = {
  ...SHARED_DARK,
  background: "#2e3440",
  foreground: "#e5e9f0",
  card: "#3b4252",
  "card-foreground": "#e5e9f0",
  popover: "#3b4252",
  "popover-foreground": "#e5e9f0",
  primary: "#88c0d0",
  "primary-foreground": "#2e3440",
  "primary-fill": "#88c0d0",
  "primary-fill-foreground": "#2e3440",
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
  window: "#272c36",
  chrome: "#3b4252",
  "mark-added": "#8aa679",
  "mark-modified": "#c2a86c",
  "mark-removed": "#b56870",
};

const PAPER_LIGHT: ThemeColors = {
  background: "#fbf8f2",
  foreground: "#2b2722",
  card: "#f4efe6",
  "card-foreground": "#2b2722",
  popover: "#fbf8f2",
  "popover-foreground": "#2b2722",
  primary: "#9a4a2b",
  "primary-foreground": "#fffaf4",
  "primary-fill": "#9a4a2b",
  "primary-fill-foreground": "#fffaf4",
  secondary: "#f2ebdf",
  "secondary-foreground": "#2b2722",
  muted: "#f0e9dd",
  "muted-foreground": "#6a5f51",
  accent: "#ece2d2",
  "accent-foreground": "#2b2722",
  destructive: "#a33a2a",
  border: "#e2d9ca",
  input: "#e2d9ca",
  ring: "#9a4a2b",
  find: "#f0c96966",
  "find-current": "#e7ad3d88",
  "diff-added": "#e6f0dd",
  "diff-removed": "#f6e4dc",
  "diff-added-strong": "#cfdfc3",
  "diff-removed-strong": "#eccfc3",
  "mark-added": "#7a9c6c",
  "mark-modified": "#bb8a45",
  "mark-removed": "#bd6a56",
  "change-added": "#3f6b45",
  "change-untracked": "#3f6b45",
  "change-modified": "#8a5a1f",
  "change-renamed": "#5b4a8a",
  "change-deleted": "#a33a2a",
  "chart-1": "#d9cbb8",
  "chart-2": "#9a8a74",
  "chart-3": "#74685a",
  "chart-4": "#5d5146",
  "chart-5": "#3f362e",
  window: "#efe9df",
  chrome: "#f4efe6",
  selection: "#9a4a2b33",
  caret: "#9a4a2b",
  "icon-code": "#6f5b4a",
  "icon-markup": "#8a5a3f",
  "icon-data": "#5d6b52",
  "icon-config": "#7a6250",
  "icon-docs": "#74685a",
  "icon-media": "#6b5a72",
  "icon-test": "#56705e",
  "icon-build": "#8a6a3f",
  "icon-default": "#74685a",
  "icon-folder": "#7f6f59",
  sidebar: "#f4efe6",
  "sidebar-foreground": "#2b2722",
  "sidebar-primary": "#9a4a2b",
  "sidebar-primary-foreground": "#fffaf4",
  "sidebar-accent": "#eae2d4",
  "sidebar-accent-foreground": "#2b2722",
  "sidebar-border": "#e2d9ca",
  "sidebar-ring": "#9a4a2b",
};

const PAPER_DARK: ThemeColors = {
  background: "#1e1a16",
  foreground: "#e8e0d4",
  card: "#241f19",
  "card-foreground": "#e8e0d4",
  popover: "#2a241d",
  "popover-foreground": "#f0e8dc",
  primary: "#d08a63",
  "primary-foreground": "#1e1a16",
  "primary-fill": "#d08a63",
  "primary-fill-foreground": "#1e1a16",
  secondary: "#2a241d",
  "secondary-foreground": "#e8e0d4",
  muted: "#2a241d",
  "muted-foreground": "#a89a88",
  accent: "#332b22",
  "accent-foreground": "#f0e8dc",
  destructive: "#e88a78",
  border: "#332c24",
  input: "#3a3229",
  ring: "#d08a63",
  find: "#d9a44155",
  "find-current": "#d9a44177",
  "diff-added": "#223326",
  "diff-removed": "#3a2520",
  "diff-added-strong": "#2c4632",
  "diff-removed-strong": "#4a2f28",
  "mark-added": "#6d9774",
  "mark-modified": "#ad8650",
  "mark-removed": "#b56c5e",
  "change-added": "#8fbf98",
  "change-untracked": "#8fbf98",
  "change-modified": "#d9a45b",
  "change-renamed": "#b9a6d1",
  "change-deleted": "#e0968a",
  "chart-1": "#4b3f33",
  "chart-2": "#8a7a67",
  "chart-3": "#a89a88",
  "chart-4": "#c8baa6",
  "chart-5": "#e8e0d4",
  window: "#13110e",
  chrome: "#1a1713",
  selection: "#d08a6344",
  caret: "#e8e0d4",
  "icon-code": "#b0a18e",
  "icon-markup": "#c69a7d",
  "icon-data": "#9daf94",
  "icon-config": "#b5a28e",
  "icon-docs": "#a89a88",
  "icon-media": "#b6a2bd",
  "icon-test": "#93b59b",
  "icon-build": "#c2a57a",
  "icon-default": "#a89a88",
  "icon-folder": "#8c7d6c",
  sidebar: "#201b16",
  "sidebar-foreground": "#e8e0d4",
  "sidebar-primary": "#d08a63",
  "sidebar-primary-foreground": "#1e1a16",
  "sidebar-accent": "#2d261f",
  "sidebar-accent-foreground": "#f0e8dc",
  "sidebar-border": "#332c24",
  "sidebar-ring": "#d08a63",
};

const INSTRUMENT_LIGHT: ThemeColors = {
  background: "#ffffff",
  foreground: "#16181d",
  card: "#ffffff",
  "card-foreground": "#16181d",
  popover: "#ffffff",
  "popover-foreground": "#16181d",
  primary: "#4f46e5",
  "primary-foreground": "#ffffff",
  "primary-fill": "#4f46e5",
  "primary-fill-foreground": "#ffffff",
  secondary: "#f4f5f8",
  "secondary-foreground": "#16181d",
  muted: "#f1f3f6",
  "muted-foreground": "#636a76",
  accent: "#eef0f4",
  "accent-foreground": "#16181d",
  destructive: "#c62828",
  border: "#e6e8ec",
  input: "#e6e8ec",
  ring: "#4f46e5",
  find: "#fde68a99",
  "find-current": "#fbbf24aa",
  "diff-added": "#ecfdf3",
  "diff-removed": "#fef2f2",
  "diff-added-strong": "#dcfce7",
  "diff-removed-strong": "#fee2e2",
  "mark-added": "#4aa56f",
  "mark-modified": "#bd8a2c",
  "mark-removed": "#d46663",
  "change-added": "#15803d",
  "change-untracked": "#15803d",
  "change-modified": "#8a5a0a",
  "change-renamed": "#6d28d9",
  "change-deleted": "#b91c1c",
  "chart-1": "#d8dce4",
  "chart-2": "#8b93a1",
  "chart-3": "#6b7280",
  "chart-4": "#545b66",
  "chart-5": "#3b414a",
  window: "#f1f2f5",
  chrome: "#f7f8fa",
  selection: "#4f46e533",
  caret: "#4f46e5",
  "icon-code": "#4f5d75",
  "icon-markup": "#6b5b8a",
  "icon-data": "#3f6a6a",
  "icon-config": "#5f6470",
  "icon-docs": "#6b7280",
  "icon-media": "#7a4f6b",
  "icon-test": "#4f6b55",
  "icon-build": "#6b5a3f",
  "icon-default": "#6b7280",
  "icon-folder": "#747a85",
  sidebar: "#f7f8fa",
  "sidebar-foreground": "#16181d",
  "sidebar-primary": "#4f46e5",
  "sidebar-primary-foreground": "#ffffff",
  "sidebar-accent": "#eef0f4",
  "sidebar-accent-foreground": "#16181d",
  "sidebar-border": "#e6e8ec",
  "sidebar-ring": "#4f46e5",
};

const INSTRUMENT_DARK: ThemeColors = {
  background: "#14171c",
  foreground: "#e6e8eb",
  card: "#181c22",
  "card-foreground": "#e6e8eb",
  popover: "#1c2027",
  "popover-foreground": "#e6e8eb",
  primary: "#818cf8",
  "primary-foreground": "#0b0d10",
  "primary-fill": "#818cf8",
  "primary-fill-foreground": "#0b0d10",
  secondary: "#1e232a",
  "secondary-foreground": "#e6e8eb",
  muted: "#1c2027",
  "muted-foreground": "#9aa3b2",
  accent: "#232831",
  "accent-foreground": "#e6e8eb",
  destructive: "#f87171",
  border: "#262b34",
  input: "#2d333d",
  ring: "#818cf8",
  find: "#fbbf2444",
  "find-current": "#fbbf2466",
  "diff-added": "#16301f",
  "diff-removed": "#331a1c",
  "diff-added-strong": "#1d4029",
  "diff-removed-strong": "#482226",
  "mark-added": "#3e9464",
  "mark-modified": "#a98232",
  "mark-removed": "#be5f62",
  "change-added": "#7ed99b",
  "change-untracked": "#7ed99b",
  "change-modified": "#e2aa5d",
  "change-renamed": "#c4b5fd",
  "change-deleted": "#f0a0a0",
  "chart-1": "#303641",
  "chart-2": "#7f8898",
  "chart-3": "#9aa3b2",
  "chart-4": "#bcc4d0",
  "chart-5": "#e6e8eb",
  window: "#0b0d10",
  chrome: "#101318",
  selection: "#818cf844",
  caret: "#e6e8eb",
  "icon-code": "#9fb1c9",
  "icon-markup": "#b6a6d4",
  "icon-data": "#8fb8b8",
  "icon-config": "#a8b0bc",
  "icon-docs": "#9aa3b2",
  "icon-media": "#c0a0b8",
  "icon-test": "#93b59b",
  "icon-build": "#c2ad92",
  "icon-default": "#9aa3b2",
  "icon-folder": "#78808c",
  sidebar: "#181c22",
  "sidebar-foreground": "#e6e8eb",
  "sidebar-primary": "#818cf8",
  "sidebar-primary-foreground": "#0b0d10",
  "sidebar-accent": "#232831",
  "sidebar-accent-foreground": "#e6e8eb",
  "sidebar-border": "#262b34",
  "sidebar-ring": "#818cf8",
};

const NIGHT_LIGHT: ThemeColors = {
  background: "#ffffff",
  foreground: "#14171c",
  card: "#ffffff",
  "card-foreground": "#14171c",
  popover: "#ffffff",
  "popover-foreground": "#14171c",
  primary: "#0f766e",
  "primary-foreground": "#ffffff",
  "primary-fill": "#0f766e",
  "primary-fill-foreground": "#ffffff",
  secondary: "#f2f5f7",
  "secondary-foreground": "#14171c",
  muted: "#eef2f5",
  "muted-foreground": "#5d6672",
  accent: "#e6eef0",
  "accent-foreground": "#14171c",
  destructive: "#b3261e",
  border: "#dce3e8",
  input: "#dce3e8",
  ring: "#0f766e",
  find: "#4cc5a444",
  "find-current": "#4cc5a477",
  "diff-added": "#e6f7f2",
  "diff-removed": "#fdeaea",
  "diff-added-strong": "#ccf0e7",
  "diff-removed-strong": "#fbd5d5",
  "mark-added": "#3f9c8a",
  "mark-modified": "#b5872f",
  "mark-removed": "#cc6b66",
  "change-added": "#15803d",
  "change-untracked": "#15803d",
  "change-modified": "#8a5a0a",
  "change-renamed": "#0f766e",
  "change-deleted": "#b3261e",
  "chart-1": "#d5dfe5",
  "chart-2": "#8b98a3",
  "chart-3": "#5d6672",
  "chart-4": "#48515c",
  "chart-5": "#323a43",
  window: "#e9edf2",
  chrome: "#f1f4f7",
  selection: "#0f766e33",
  caret: "#0f766e",
  "icon-code": "#48606b",
  "icon-markup": "#5e6f7d",
  "icon-data": "#356a68",
  "icon-config": "#5d6672",
  "icon-docs": "#5d6672",
  "icon-media": "#5f6478",
  "icon-test": "#3f6b55",
  "icon-build": "#6b6048",
  "icon-default": "#5d6672",
  "icon-folder": "#68747e",
  sidebar: "#f1f4f7",
  "sidebar-foreground": "#14171c",
  "sidebar-primary": "#0f766e",
  "sidebar-primary-foreground": "#ffffff",
  "sidebar-accent": "#e6eef0",
  "sidebar-accent-foreground": "#14171c",
  "sidebar-border": "#dce3e8",
  "sidebar-ring": "#0f766e",
};

const NIGHT_DARK: ThemeColors = {
  background: "#14171c",
  foreground: "#e6e8eb",
  card: "#181c22",
  "card-foreground": "#e6e8eb",
  popover: "#1c2027",
  "popover-foreground": "#e6e8eb",
  primary: "#4cc5a4",
  "primary-foreground": "#0b0d10",
  "primary-fill": "#235a4c",
  "primary-fill-foreground": "#e6f2ef",
  secondary: "#1e232a",
  "secondary-foreground": "#e6e8eb",
  muted: "#1c2027",
  "muted-foreground": "#8b93a1",
  accent: "#1b2b2b",
  "accent-foreground": "#e6e8eb",
  destructive: "#f87171",
  border: "#1f232a",
  input: "#232831",
  ring: "#4cc5a4",
  find: "#4cc5a422",
  "find-current": "#4cc5a44d",
  "diff-added": "#122b23",
  "diff-removed": "#2e1b1d",
  "diff-added-strong": "#1a3f33",
  "diff-removed-strong": "#422326",
  "mark-added": "#3b8f7a",
  "mark-modified": "#9c8142",
  "mark-removed": "#ad6466",
  "change-added": "#6ee7b7",
  "change-untracked": "#6ee7b7",
  "change-modified": "#fbbf24",
  "change-renamed": "#c4b5fd",
  "change-deleted": "#fca5a5",
  "chart-1": "#2b313a",
  "chart-2": "#77808e",
  "chart-3": "#8b93a1",
  "chart-4": "#b3bac5",
  "chart-5": "#e6e8eb",
  window: "#0b0d10",
  chrome: "#101318",
  selection: "#4cc5a433",
  caret: "#4cc5a4",
  "icon-code": "#9db5c4",
  "icon-markup": "#b5b3c9",
  "icon-data": "#8fbfb2",
  "icon-config": "#a3acb8",
  "icon-docs": "#8b93a1",
  "icon-media": "#b5a3bc",
  "icon-test": "#8fc9a8",
  "icon-build": "#c2ad92",
  "icon-default": "#8b93a1",
  "icon-folder": "#727b88",
  sidebar: "#1c2027",
  "sidebar-foreground": "#e6e8eb",
  "sidebar-primary": "#4cc5a4",
  "sidebar-primary-foreground": "#0b0d10",
  "sidebar-accent": "#223230",
  "sidebar-accent-foreground": "#e6e8eb",
  "sidebar-border": "#232831",
  "sidebar-ring": "#4cc5a4",
};

/** The themes the app ships, in the order the palette and Settings list them. */
export const COLOR_THEMES: readonly ColorTheme[] = [
  {
    id: "paper",
    name: "Paper",
    light: PAPER_LIGHT,
    dark: PAPER_DARK,
    syntax: { light: { name: "comonad-paper-light" }, dark: { name: "comonad-paper-dark" } },
    readingFont: "Newsreader",
    source: "builtin",
  },
  {
    id: "instrument",
    name: "Instrument",
    light: INSTRUMENT_LIGHT,
    dark: INSTRUMENT_DARK,
    syntax: { light: { name: "comonad-instrument-light" }, dark: { name: "comonad-instrument-dark" } },
    source: "builtin",
  },
  {
    id: "night",
    name: "Night",
    light: NIGHT_LIGHT,
    dark: NIGHT_DARK,
    syntax: { light: { name: "comonad-night-light" }, dark: { name: "comonad-night-dark" } },
    source: "builtin",
  },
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
export function themeFor(
  level: number,
  lightId: string,
  darkId: string,
  uiSize: number = DEFAULT_FONTS.uiSize,
): Theme {
  const light = themeById(lightId);
  const dark = themeById(darkId);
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
      theme: { radius: "0.625rem", ...text, "font-sans": UI_FAMILY, "font-mono": CODE_FAMILY },
      light: { ...light.light },
      dark: { ...dark.dark },
    },
  };
}
