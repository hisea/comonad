// The font settings' model: what settings.json holds, the defaults, and the
// sizes the views use. Kept apart from the live settings and from nsh so the
// values can be tested without an app. The app-wide zoom is applied on top of
// every size here.

import { scaledLine, scaledSize } from "./zoom";

/** How wide rendered Markdown's column is. */
export type ReadingWidth = "narrow" | "medium" | "wide";

/** The code font: the code view, the diff view, code in Markdown and code inputs. */
export interface CodeFont {
  /** A family name; empty is the platform's monospaced font. */
  family: string;
  /** In points, before zoom. */
  size: number;
  /** A row's height in points, before zoom. */
  lineHeight: number;
  /** Programming ligatures (`->`, `=>`), when the editor supports them. */
  ligatures: boolean;
}

/** The reading font: rendered Markdown. */
export interface ReadingFont {
  /** A family name; "System" is the platform's own. */
  family: string;
  /** In points, before zoom. */
  size: number;
  /** A line's height in points, before zoom. */
  lineHeight: number;
  width: ReadingWidth;
}

/** The font settings, as `settings.json` holds them under `fonts`. */
export interface FontSettings {
  code: CodeFont;
  reading: ReadingFont;
  /** The UI's text size in points (the tree, panels, palette), before zoom. */
  uiSize: number;
}

/** The defaults: the screen mocks use 13 pt interface and code text, code in 22 pt rows. */
export const DEFAULT_FONTS: FontSettings = {
  code: { family: "", size: 13, lineHeight: 22, ligatures: true },
  reading: { family: "System", size: 16, lineHeight: 27, width: "medium" },
  uiSize: 13,
};

/** The code font suggestions when the system's fonts cannot be listed. */
export const SUGGESTED_CODE_FONTS: readonly string[] = [
  "SF Mono",
  "Menlo",
  "JetBrains Mono",
  "Fira Code",
  "Cascadia Code",
  "Consolas",
];

/** The reading font suggestions: the system, two serif faces, or free text. */
export const SUGGESTED_READING_FONTS: readonly string[] = ["System", "Newsreader", "New York", "Georgia"];

/** The widths of rendered Markdown's column, in points. */
export const READING_WIDTHS: readonly { id: ReadingWidth; label: string; width: number }[] = [
  { id: "narrow", label: "Narrow", width: 620 },
  { id: "medium", label: "Medium", width: 760 },
  { id: "wide", label: "Wide", width: 980 },
];

/** The limits of each number setting. */
export const FONT_LIMITS = {
  codeSize: { min: 8, max: 32 },
  codeLineHeight: { min: 10, max: 64 },
  readingSize: { min: 10, max: 32 },
  readingLineHeight: { min: 12, max: 72 },
  uiSize: { min: 10, max: 24 },
} as const;

/** A number rounded to one decimal, as sizes are. */
export function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/** `n` held between `min` and `max`, or `fallback` when it is not a number. */
export function held(n: unknown, fallback: number, min: number, max: number): number {
  const value = typeof n === "string" ? Number(n) : n;
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return round1(Math.min(max, Math.max(min, value)));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(value: unknown, fallback: string): string {
  return typeof value === "string" ? value.trim() : fallback;
}

function readWidth(value: unknown, fallback: ReadingWidth): ReadingWidth {
  return value === "narrow" || value === "medium" || value === "wide" ? value : fallback;
}

/** The font settings a value in settings.json describes, each invalid part taking its default. */
export function readFonts(value: unknown): FontSettings {
  const record = isRecord(value) ? value : {};
  const code = isRecord(record.code) ? record.code : {};
  const reading = isRecord(record.reading) ? record.reading : {};
  const d = DEFAULT_FONTS;
  return {
    code: {
      family: readString(code.family, d.code.family),
      size: held(code.size, d.code.size, FONT_LIMITS.codeSize.min, FONT_LIMITS.codeSize.max),
      lineHeight: held(code.lineHeight, d.code.lineHeight, FONT_LIMITS.codeLineHeight.min, FONT_LIMITS.codeLineHeight.max),
      ligatures: typeof code.ligatures === "boolean" ? code.ligatures : d.code.ligatures,
    },
    reading: {
      family: readString(reading.family, d.reading.family) || d.reading.family,
      size: held(reading.size, d.reading.size, FONT_LIMITS.readingSize.min, FONT_LIMITS.readingSize.max),
      lineHeight: held(
        reading.lineHeight,
        d.reading.lineHeight,
        FONT_LIMITS.readingLineHeight.min,
        FONT_LIMITS.readingLineHeight.max,
      ),
      width: readWidth(reading.width, d.reading.width),
    },
    uiSize: held(record.uiSize, d.uiSize, FONT_LIMITS.uiSize.min, FONT_LIMITS.uiSize.max),
  };
}

/** Whether two font settings are the same. */
export function sameFonts(a: FontSettings, b: FontSettings): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** The families of a CSS font-family list, most preferred first, unquoted. */
export function fontFamilies(value: string): string[] {
  const out: string[] = [];
  let rest = value;
  while (rest.length > 0) {
    rest = rest.trimStart();
    if (rest.length === 0) break;
    const quote = rest[0] === '"' || rest[0] === "'" ? rest[0] : null;
    let family: string;
    if (quote) {
      const body = rest.slice(1);
      let end = body.length;
      let backslash = false;
      for (let i = 0; i < body.length; i++) {
        const c = body[i];
        if (backslash) backslash = false;
        else if (c === "\\") backslash = true;
        else if (c === quote) {
          end = i;
          break;
        }
      }
      family = unescapeFamily(body.slice(0, end)).trim();
      const after = body.slice(end < body.length ? end + 1 : end);
      const comma = after.indexOf(",");
      rest = comma >= 0 ? after.slice(comma + 1) : "";
    } else {
      const comma = rest.indexOf(",");
      family = unescapeFamily(rest.slice(0, comma >= 0 ? comma : undefined)).trim();
      rest = comma >= 0 ? rest.slice(comma + 1) : "";
    }
    if (family.length > 0) out.push(family);
  }
  return out;
}

/** Whether a family name can stand in a CSS list without quotes. */
function needsQuotes(family: string): boolean {
  return !/^[A-Za-z_-][A-Za-z0-9_-]*$/.test(family);
}

/** A family name as a CSS `font-family` list writes it: quoted when it has
 * spaces, commas or other characters a bare identifier cannot hold. */
export function quoteFontFamily(family: string): string {
  if (!needsQuotes(family)) return family;
  return `"${family.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/** A CSS `font-family` list from the primary family and its fallbacks, most
 * preferred first. Empty names are left out. */
export function fontFamilyList(families: readonly string[]): string {
  return families
    .map((family) => family.trim())
    .filter((family) => family.length > 0)
    .map(quoteFontFamily)
    .join(", ");
}

/** A family name with CSS backslash escapes decoded. */
function unescapeFamily(value: string): string {
  let out = "";
  let escaped = false;
  for (const c of value) {
    if (escaped) {
      out += c;
      escaped = false;
    } else if (c === "\\") escaped = true;
    else out += c;
  }
  if (escaped) out += "\\";
  return out;
}

/** The code font size at `zoom`. */
export function scaledCodeSize(fonts: FontSettings, zoom: number): number {
  return scaledSize(fonts.code.size, zoom);
}

/** The code view's row height at `zoom`. */
export function scaledCodeLine(fonts: FontSettings, zoom: number): number {
  return scaledLine(fonts.code.lineHeight, zoom);
}

/** The reading font size at `zoom`. */
export function scaledReadingSize(fonts: FontSettings, zoom: number): number {
  return scaledSize(fonts.reading.size, zoom);
}

/** The reading line height at `zoom`. It may be a fraction: the reading view has no rows to keep whole. */
export function scaledReadingLine(fonts: FontSettings, zoom: number): number {
  return scaledSize(fonts.reading.lineHeight, zoom);
}

/** A rendered Markdown heading's size and line height, relative to the reading font. */
export function readingHeading(
  level: 1 | 2 | 3 | 4 | 5 | 6,
  fonts: FontSettings,
  zoom: number,
): { fontSize: number; lineHeight: number } {
  // The ratios of the app's heading tokens to its 16pt body text.
  const ratio = [1.875, 1.5, 1.25, 1.0625, 0.9375, 0.875][level - 1];
  const leading = [1.2667, 1.3333, 1.4, 1.5294, 1.6, 1.5714][level - 1];
  const fontSize = scaledSize(fonts.reading.size * ratio, zoom);
  return { fontSize, lineHeight: round1(fontSize * leading) };
}

/** The width of rendered Markdown's column, in points. */
export function readingWidth(width: ReadingWidth): number {
  return READING_WIDTHS.find((w) => w.id === width)?.width ?? 760;
}

/** The reading column's width at `zoom`. */
export function scaledReadingWidth(width: ReadingWidth, zoom: number): number {
  return scaledSize(readingWidth(width), zoom);
}

/** The OpenType feature settings for code: ligatures on or off. */
export function codeFeatures(ligatures: boolean): string {
  return ligatures ? '"liga" 1, "calt" 1' : '"liga" 0, "calt" 0';
}
