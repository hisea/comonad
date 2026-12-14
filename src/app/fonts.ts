// The system's fonts and the font settings as the views read them: a missing
// family falls back to the platform's default, with a note in Settings, and
// every size follows the app-wide zoom on top of its setting.

import { colorScheme, signal } from "nsh";
import type { EditorStyles, TextViewStyles } from "nsh/base";
import { Fonts } from "comonad-native";
import {
  codeFeatures,
  DEFAULT_FONTS,
  fontFamilies,
  readingHeading,
  scaledCodeLine,
  scaledCodeSize,
  scaledReadingLine,
  scaledReadingSize,
  scaledReadingWidth,
  SUGGESTED_CODE_FONTS,
  SUGGESTED_READING_FONTS,
} from "./fontModel";
import { fontSettings, activeThemeId } from "./settings";
import { themeById } from "./theme";
import { NEWSREADER_FAMILY } from "./readingFonts";
import { CODE_FAMILY, UI_FAMILY } from "./uiFonts";
import { zoomLevel } from "./zoom";

/** What the system says it has; `null` until the scan is done. */
const installed = signal<{ families: readonly string[]; monospace: readonly string[] } | null>(null);

let started = false;

/** Reads the system's fonts once, in the background. */
export async function loadInstalledFonts(): Promise<void> {
  if (started) return;
  started = true;
  try {
    const list = await Fonts.list();
    installed.set({ families: list.families, monospace: list.monospace });
  } catch (e) {
    console.warn("fonts", e);
  }
}

/** Every family the system has, or `null` while it is not known. */
export function installedFonts(): { families: readonly string[]; monospace: readonly string[] } | null {
  return installed();
}

/** Font families CSS names generically, which no installed family list has. */
const GENERIC = /^(system|system-ui|ui-sans-serif|-apple-system|blinkmacsystemfont|monospace|ui-monospace|serif|ui-serif|ui-rounded|sans-serif|cursive|fantasy)$/i;

/** Whether one family is one the system has. Unknown while the scan runs: then it is trusted. */
export function familyExists(family: string): boolean {
  const name = family.trim();
  if (name.length === 0) return true;
  const list = installed();
  if (!list) return true;
  return (
    GENERIC.test(name) ||
    [NEWSREADER_FAMILY, CODE_FAMILY, UI_FAMILY].some((bundled) => bundled.toLowerCase() === name.toLowerCase()) ||
    list.families.some((known) => known.toLowerCase() === name.toLowerCase())
  );
}

/** Whether `family` is one the system has. Unknown while the scan runs: then it is trusted. */
export function fontExists(family: string): boolean {
  return fontFamilies(family).some(familyExists);
}

/** The families of a list that the system does not have. Unknown while the scan runs: then none. */
export function missingFamilies(family: string): readonly string[] {
  if (!installed()) return [];
  return fontFamilies(family).filter((part) => !familyExists(part));
}

/**
 * The code font family to use: the bundled face while the setting is the
 * default, `null` (the platform's monospaced font) for a family not there.
 */
export function codeFontFamily(): string | null {
  const family = fontSettings().code.family.trim();
  if (family.length === 0) return CODE_FAMILY;
  return fontExists(family) ? family : null;
}

/** The reading font family to use: `null` is the system font. */
export function readingFontFamily(): string | null {
  const family = fontSettings().reading.family.trim();
  if (family.length === 0 || family.toLowerCase() === "system") {
    // A theme may name the reading face it is designed around; Paper's serif.
    const preferred = themeById(activeThemeId()).readingFont;
    if (preferred === undefined) return null;
    return preferred === "Newsreader" ? NEWSREADER_FAMILY : preferred;
  }
  return fontExists(family) ? family : null;
}

/** The code font size, with the zoom on top of the setting. */
export function codeFontSize(): number {
  return scaledCodeSize(fontSettings(), zoomLevel());
}

/** The code view's row height, with the zoom on top of the setting. */
export function codeFontLine(): number {
  return scaledCodeLine(fontSettings(), zoomLevel());
}

/** The reading font size, with the zoom on top of the setting. */
export function readingFontSize(): number {
  return scaledReadingSize(fontSettings(), zoomLevel());
}

/** The reading line height, with the zoom on top of the setting. */
export function readingFontLine(): number {
  return scaledReadingLine(fontSettings(), zoomLevel());
}

/** The OpenType features code is drawn with (ligatures on or off). */
export function codeFontFeatures(): string {
  return codeFeatures(fontSettings().code.ligatures);
}

/** The style of an input that shows code. */
export function codeInputStyle(): { fontFamily?: string; fontSize: number; lineHeight: number; fontFeatureSettings: string } {
  const family = codeFontFamily();
  return {
    ...(family ? { fontFamily: family } : {}),
    fontSize: codeFontSize(),
    lineHeight: codeFontLine(),
    fontFeatureSettings: codeFontFeatures(),
  };
}

/** The code font's styles for the editor: its content and rows, with ligatures. */
export function codeEditorStyles(): { content: { fontFeatureSettings: string }; line: { fontFeatureSettings: string } } {
  const features = codeFontFeatures();
  return { content: { fontFeatureSettings: features }, line: { fontFeatureSettings: features } };
}

/** The editor's selection, caret and line-number colors, from the theme tokens. */
export function codeSelectionStyles(): Pick<EditorStyles, "selection" | "caret" | "lineNumber" | "foldMarker" | "currentSearchMatch"> {
  const colors = themeById(activeThemeId())[colorScheme() === "dark" ? "dark" : "light"];
  return {
    // The current find match is outlined as well as filled, as the mocks draw it.
    currentSearchMatch: { borderWidth: 1, borderColor: colors["find-current"].slice(0, 7) },
    selection: { backgroundColor: colors.selection },
    caret: { backgroundColor: colors.caret },
    lineNumber: { color: colors["muted-foreground"] },
    // nsh's gutter has no hover, so the chevrons stay: small and quiet.
    foldMarker: { color: `${colors["muted-foreground"].slice(0, 7)}99`, fontSize: 10 },
  };
}

/** Rendered Markdown's typography: the reading face, its heading scale, and the code font for its code. */
export function readingTextStyles(): TextViewStyles {
  const fonts = fontSettings();
  const zoom = zoomLevel();
  const readingFamily = readingFontFamily();
  const codeFamily = codeFontFamily();
  const features = codeFontFeatures();
  const reading = {
    ...(readingFamily ? { fontFamily: readingFamily } : {}),
    fontSize: readingFontSize(),
    lineHeight: readingFontLine(),
  };
  const code = {
    ...(codeFamily ? { fontFamily: codeFamily } : {}),
    fontSize: codeFontSize(),
    fontFeatureSettings: features,
  };
  return {
    root: reading,
    heading1: readingHeading(1, fonts, zoom),
    heading2: readingHeading(2, fonts, zoom),
    heading3: readingHeading(3, fonts, zoom),
    heading4: readingHeading(4, fonts, zoom),
    heading5: readingHeading(5, fonts, zoom),
    heading6: readingHeading(6, fonts, zoom),
    code,
    keyboard: code,
    codeBlockCode: { ...code, lineHeight: codeFontLine() },
  };
}

/** The width of rendered Markdown's column, in points, with the zoom on top of the setting. */
export function readingColumnWidth(): number {
  return scaledReadingWidth(fontSettings().reading.width, zoomLevel());
}

/** The code font suggestions: the system's monospaced families, else today's short list. */
export function codeFontSuggestions(): readonly string[] {
  const list = installed()?.monospace;
  return list && list.length > 0 ? list.slice(0, 8) : SUGGESTED_CODE_FONTS;
}

/** The reading font suggestions: the system, Newsreader, serif faces, and free text. */
export function readingFontSuggestions(): readonly string[] {
  return SUGGESTED_READING_FONTS;
}

/** The family a code setting asks for that the system does not have, or `null`. */
export function missingCodeFont(): string | null {
  const family = fontSettings().code.family.trim();
  return family.length > 0 && !fontExists(family) ? family : null;
}

/** The family a reading setting asks for that the system does not have, or `null`. */
export function missingReadingFont(): string | null {
  const family = fontSettings().reading.family.trim();
  if (family.length === 0 || family.toLowerCase() === "system" || family.toLowerCase() === NEWSREADER_FAMILY.toLowerCase()) {
    return null;
  }
  return !fontExists(family) ? family : null;
}

export { DEFAULT_FONTS, SUGGESTED_CODE_FONTS, SUGGESTED_READING_FONTS };
