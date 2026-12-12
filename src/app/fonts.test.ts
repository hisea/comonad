import { expect } from "nsh/test";
import {
  codeFeatures,
  DEFAULT_FONTS,
  fontFamilies,
  fontFamilyList,
  held,
  quoteFontFamily,
  readFonts,
  readingHeading,
  readingWidth,
  sameFonts,
  scaledCodeLine,
  scaledCodeSize,
  scaledReadingLine,
  scaledReadingSize,
  scaledReadingWidth,
} from "./fontModel";
import { test } from "../testing/testing";

test("an empty or partial font setting takes the defaults", () => {
  expect(readFonts(undefined)).toEqual(DEFAULT_FONTS);
  expect(readFonts({ code: { size: 18 }, reading: { family: "Georgia" }, uiSize: 15 })).toEqual({
    code: { ...DEFAULT_FONTS.code, size: 18 },
    reading: { ...DEFAULT_FONTS.reading, family: "Georgia" },
    uiSize: 15,
  });
});

test("font numbers are held to their limits and bad values fall back", () => {
  expect(held("16", 13, 8, 32)).toBe(16);
  expect(held(99, 13, 8, 32)).toBe(32);
  expect(held(-2, 13, 8, 32)).toBe(8);
  expect(held("wide", 13, 8, 32)).toBe(13);
  const fonts = readFonts({
    code: { family: " Menlo ", size: 1, lineHeight: 999, ligatures: false },
    reading: { family: "", size: "bad", lineHeight: 20, width: "wide" },
    uiSize: 100,
  });
  expect(fonts.code).toEqual({ family: "Menlo", size: 8, lineHeight: 64, ligatures: false });
  expect(fonts.reading).toEqual({ family: "System", size: 16, lineHeight: 20, width: "wide" });
  expect(fonts.uiSize).toBe(24);
});

test("the zoom multiplies the code and reading sizes", () => {
  const fonts = readFonts({
    code: { size: 15, lineHeight: 22 },
    reading: { size: 18, lineHeight: 30 },
    uiSize: 14,
  });
  expect(scaledCodeSize(fonts, 1)).toBe(15);
  expect(scaledCodeSize(fonts, 1.1)).toBe(16.5);
  expect(scaledCodeLine(fonts, 1.1)).toBe(24);
  expect(scaledReadingSize(fonts, 0.8)).toBe(14.4);
  expect(scaledReadingLine(fonts, 0.8)).toBe(24);
  expect(scaledReadingWidth("narrow", 1.1)).toBe(682);
  expect(scaledReadingWidth("wide", 0.8)).toBe(784);
});

test("reading headings keep their scale above the reading size", () => {
  expect(readingHeading(1, DEFAULT_FONTS, 1)).toEqual({ fontSize: 30, lineHeight: 38 });
  expect(readingHeading(3, DEFAULT_FONTS, 1)).toEqual({ fontSize: 20, lineHeight: 28 });
  expect(readingHeading(1, readFonts({ reading: { size: 18 } }), 1)).toEqual({ fontSize: 33.8, lineHeight: 42.8 });
});

test("the reading width is one of three measures", () => {
  expect(readingWidth("narrow")).toBe(620);
  expect(readingWidth("medium")).toBe(760);
  expect(readingWidth("wide")).toBe(980);
});

test("font-family lists name their families, quoted names and commas included", () => {
  expect(fontFamilies(' Inter , "Noto Sans SC",\'Brand Mono\', ui-monospace, sans-serif,')).toEqual([
    "Inter",
    "Noto Sans SC",
    "Brand Mono",
    "ui-monospace",
    "sans-serif",
  ]);
  expect(fontFamilies("'ACME, Inc', serif")).toEqual(["ACME, Inc", "serif"]);
  expect(fontFamilies('"A\\"B", monospace')).toEqual(['A"B', "monospace"]);
  expect(fontFamilies(" , ")).toEqual([]);
});

test("a font-family list is written back with names that need quotes quoted", () => {
  expect(quoteFontFamily("Menlo")).toBe("Menlo");
  expect(quoteFontFamily("SF Mono")).toBe('"SF Mono"');
  expect(quoteFontFamily('ACME, Inc')).toBe('"ACME, Inc"');
  expect(quoteFontFamily('A"B')).toBe('"A\\"B"');
  expect(fontFamilyList(["SF Mono", "Menlo", "", " Noto Sans SC "])).toBe('"SF Mono", Menlo, "Noto Sans SC"');
  expect(fontFamilies(fontFamilyList(["SF Mono", "Menlo", "ACME, Inc"]))).toEqual([
    "SF Mono",
    "Menlo",
    "ACME, Inc",
  ]);
});

test("ligatures are on or off, and font settings compare by value", () => {
  expect(codeFeatures(true)).toContain('"liga" 1');
  expect(codeFeatures(false)).toContain('"liga" 0');
  expect(sameFonts(DEFAULT_FONTS, readFonts({}))).toBe(true);
  expect(sameFonts(DEFAULT_FONTS, readFonts({ uiSize: 15 }))).toBe(false);
});
