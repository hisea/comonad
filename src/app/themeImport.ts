// The UI side of an imported theme: its file's colors, as VS Code writes them
// in `colors` or Zed writes them in `style`, become Comonad's T-0028 tokens.
// The code colors are giallo's business; this module only translates the UI
// palette, and fills whatever the theme leaves out from the built-in base for
// its appearance.

import type { ThemeColors } from "./theme";

/** One color as a theme file wrote it. */
export interface ThemeColor {
  key: string;
  value: string;
}

/** The keys each Comonad token takes, most specific first. VS Code and Zed
 * spellings are both here; a theme only has one family. */
const TOKEN_KEYS: Record<keyof ThemeColors, readonly string[]> = {
  background: ["editor.background", "background"],
  foreground: ["foreground", "editor.foreground", "text"],
  card: ["sideBar.background", "editorWidget.background", "panel.background", "surface.background", "elevated_surface.background"],
  "card-foreground": ["foreground", "editor.foreground", "text"],
  popover: ["editorWidget.background", "popover.background", "elevated_surface.background", "surface.background", "menu.background"],
  "popover-foreground": ["foreground", "editor.foreground", "text"],
  primary: ["button.background", "focusBorder", "textLink.foreground", "link_text", "accent"],
  "primary-foreground": ["button.foreground"],
  // Both follow the primary pair, below.
  "primary-fill": [],
  "primary-fill-foreground": [],
  secondary: ["button.secondaryBackground", "input.background", "element.background", "editorWidget.background"],
  "secondary-foreground": ["foreground", "editor.foreground", "text"],
  muted: ["input.background", "element.background", "editorWidget.background", "surface.background"],
  "muted-foreground": ["descriptionForeground", "editorLineNumber.foreground", "tab.inactiveForeground", "text.muted", "text.placeholder"],
  accent: ["list.hoverBackground", "list.activeSelectionBackground", "element.hover", "element.selected", "button.hoverBackground"],
  "accent-foreground": ["foreground", "editor.foreground", "text"],
  destructive: ["errorForeground", "gitDecoration.deletedResourceForeground", "error"],
  border: ["panel.border", "editorGroup.border", "contrastBorder", "border", "border.variant"],
  input: ["input.background", "editorWidget.background", "element.background"],
  ring: ["focusBorder", "button.background", "link_text"],
  find: ["editor.findMatchBackground", "editor.findMatchHighlightBackground"],
  "find-current": ["editor.findMatchBorder", "editor.findMatchBackground"],
  "diff-added": ["diffEditor.insertedLineBackground", "diffEditor.insertedTextBackground"],
  "diff-removed": ["diffEditor.removedLineBackground", "diffEditor.removedTextBackground"],
  "diff-added-strong": ["diffEditor.insertedTextBackground", "diffEditor.insertedLineBackground"],
  "diff-removed-strong": ["diffEditor.removedTextBackground", "diffEditor.removedLineBackground"],
  "mark-added": ["editorGutter.addedBackground", "gitDecoration.addedResourceForeground", "charts.green", "created"],
  "mark-modified": ["editorGutter.modifiedBackground", "gitDecoration.modifiedResourceForeground", "charts.orange", "modified"],
  "mark-removed": ["editorGutter.deletedBackground", "gitDecoration.deletedResourceForeground", "errorForeground", "deleted"],
  "change-added": ["gitDecoration.addedResourceForeground", "diffEditor.insertedTextBackground", "charts.green"],
  "change-untracked": ["gitDecoration.untrackedResourceForeground", "gitDecoration.addedResourceForeground", "charts.green"],
  "change-modified": ["gitDecoration.modifiedResourceForeground", "list.warningForeground", "editorWarning.foreground", "charts.orange"],
  "change-renamed": ["gitDecoration.renamedResourceForeground", "charts.purple"],
  "change-deleted": ["gitDecoration.deletedResourceForeground", "errorForeground", "charts.red", "error"],
  "chart-1": ["charts.foreground"],
  "chart-2": ["charts.blue", "charts.purple"],
  "chart-3": ["charts.green", "charts.orange"],
  "chart-4": ["charts.yellow", "charts.red"],
  "chart-5": ["charts.red", "charts.orange"],
  window: ["window.background", "editor.background", "background"],
  chrome: ["titleBar.activeBackground", "activityBar.background", "sideBar.background"],
  selection: ["editor.selectionBackground", "selection.background"],
  caret: ["editorCursor.foreground", "text"],
  "icon-code": ["charts.blue", "foreground"],
  "icon-markup": ["charts.purple", "foreground"],
  "icon-data": ["charts.green", "foreground"],
  "icon-config": ["charts.yellow", "foreground"],
  "icon-docs": ["descriptionForeground", "foreground"],
  "icon-media": ["charts.purple", "foreground"],
  "icon-test": ["charts.green", "foreground"],
  "icon-build": ["charts.orange", "foreground"],
  "icon-default": ["descriptionForeground", "foreground"],
  "icon-folder": ["editorLineNumber.foreground", "descriptionForeground", "foreground"],
  sidebar: ["sideBar.background", "panel.background", "title_bar.background", "tab_bar.background"],
  "sidebar-foreground": ["sideBar.foreground", "foreground", "text"],
  "sidebar-primary": ["button.background", "focusBorder", "link_text"],
  "sidebar-primary-foreground": ["button.foreground"],
  "sidebar-accent": ["list.hoverBackground", "list.activeSelectionBackground", "element.hover", "tab.activeBackground"],
  "sidebar-accent-foreground": ["foreground", "text"],
  "sidebar-border": ["sideBar.border", "border", "panel.border"],
  "sidebar-ring": ["focusBorder", "button.background"],
};

/** Normalizes a color to `#rrggbb` or `#rrggbbaa`, or `null` when it is not
 * a hex color (a named color or `transparent` cannot be blended). */
function hex(color: string | null): string | null {
  if (!color) return null;
  const value = color.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(value)) return value;
  if (/^#[0-9a-f]{8}$/.test(value)) return value;
  if (/^#[0-9a-f]{3}$/.test(value)) {
    const [, r, g, b] = value;
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return null;
}

function rgb(color: string): [number, number, number] {
  const value = hex(color) ?? "#000000";
  return [1, 3, 5].map((at) => parseInt(value.slice(at, at + 2), 16)) as [number, number, number];
}

function alpha(color: string): number {
  const value = hex(color);
  return value && value.length === 9 ? parseInt(value.slice(7, 9), 16) / 255 : 1;
}

/** WCAG relative luminance. */
function luminance(color: string): number {
  const channel = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const [r, g, b] = rgb(color);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** Black or white, whichever reads better on `background`. */
function readableOn(background: string): string {
  return luminance(background) > 0.45 ? "#000000" : "#ffffff";
}

/** `color` mixed over `background` at `amount` (0..1): a translucent tint of
 * a solid theme color, so a find match does not hide its text. */
function blend(color: string, background: string, amount: number): string {
  const [r1, g1, b1] = rgb(color);
  const [r2, g2, b2] = rgb(background);
  const channels = [r1, g1, b1].map((c, i) => Math.round(c * amount + [r2, g2, b2][i] * (1 - amount)));
  return "#" + channels.map((c) => c.toString(16).padStart(2, "0")).join("");
}

/** A color made translucent when the theme gave it solid, for the find
 * backgrounds (T-0028's tokens are tints over the theme's background). */
function tint(color: string, background: string, amount: number): string {
  const value = hex(color);
  if (!value) return color;
  const a = alpha(value);
  if (a < 0.95) return value;
  return blend(value, background, amount);
}

/** The theme's colors mapped onto `base`, a built-in token set for the
 * appearance whose colors fill whatever the theme leaves out. */
export function importThemeColors(colors: readonly ThemeColor[], base: ThemeColors): ThemeColors {
  const raw = new Map(colors.map((color) => [color.key, color.value]));
  const background = hex(raw.get("editor.background") ?? raw.get("background") ?? null) ?? base.background;
  const foreground = hex(raw.get("foreground") ?? raw.get("editor.foreground") ?? raw.get("text") ?? null) ?? base.foreground;
  const out: ThemeColors = { ...base };
  for (const token of Object.keys(TOKEN_KEYS) as (keyof ThemeColors)[]) {
    const keys = TOKEN_KEYS[token];
    const value = keys.map((key) => hex(raw.get(key) ?? null)).find((color): color is string => color !== null);
    if (!value) continue;
    if (token === "find" || token === "find-current") {
      out[token] = tint(value, background, token === "find" ? 0.35 : 0.55);
      continue;
    }
    if (token === "primary-foreground" || token === "sidebar-primary-foreground") {
      out[token] = readableOn(value);
      continue;
    }
    out[token] = value;
  }
  // A foreground a theme does not state is the editor's; keep the pair together.
  if (!raw.has("foreground") && raw.has("text")) out.foreground = foreground;
  if (!raw.has("card-foreground")) out["card-foreground"] = out.foreground;
  if (!raw.has("popover-foreground")) out["popover-foreground"] = out.foreground;
  if (!raw.has("secondary-foreground")) out["secondary-foreground"] = out.foreground;
  if (!raw.has("accent-foreground")) out["accent-foreground"] = out.foreground;
  if (!raw.has("sidebar-foreground")) out["sidebar-foreground"] = out.foreground;
  if (!raw.has("sidebar-accent-foreground")) out["sidebar-accent-foreground"] = out.foreground;
  if (!raw.has("sidebar-primary")) out["sidebar-primary"] = out.primary;
  if (!raw.has("sidebar-ring")) out["sidebar-ring"] = out.ring;
  if (!raw.has("sidebar-border")) out["sidebar-border"] = out.border;
  if (!raw.has("sidebar-accent")) out["sidebar-accent"] = out.accent;
  if (!raw.has("input")) out.input = out.border;
  if (!raw.has("border")) out.border = out.input;
  // A theme with its own editor color but none for these surfaces gets them a
  // small step from that color, not the base's greys.
  if (TOKEN_KEYS.background.some((key) => raw.has(key))) {
    const step = blend(out.foreground, out.background, 0.04);
    for (const token of ["chrome", "sidebar"] as const) {
      if (!TOKEN_KEYS[token].some((key) => raw.has(key))) out[token] = step;
    }
  }
  // An imported theme has one primary color: it fills buttons too.
  if (TOKEN_KEYS.primary.some((key) => raw.has(key))) {
    out["primary-fill"] = out.primary;
    out["primary-fill-foreground"] = out["primary-foreground"];
  }
  // The find tokens were folded into `out` above when the theme had them.
  // A theme without any: a readable yellow tint, as the built-ins use.
  if (out.find === base.find) out.find = tint(base.find, background, 0.35);
  if (out["find-current"] === base["find-current"]) out["find-current"] = tint(base["find-current"], background, 0.55);
  return out;
}
