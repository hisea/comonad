// Importing a font file gives the family name nsh registered it under, read
// from the file's own name table: it has to be the name the theme, the start
// screen and the font setting ask for.

import { expect } from "nsh/test";
import { open, test } from "../testing/testing";
import { SUGGESTED_READING_FONTS } from "./fontModel";
import { NEWSREADER_FAMILY, NEWSREADER_ITALIC_FAMILY } from "./readingFonts";
import { themeById } from "./theme";

test("the bundled Newsreader files register the family Comonad asks for", () => {
  expect(NEWSREADER_FAMILY).toBe("Newsreader");
  expect(NEWSREADER_ITALIC_FAMILY).toBe("Newsreader");
  expect(themeById("paper").readingFont).toBe(NEWSREADER_FAMILY);
  expect(SUGGESTED_READING_FONTS).toContain(NEWSREADER_FAMILY);
});

test("the built app's Newsreader assets register as Newsreader", async () => {
  const app = await open("./ReadingFontsProbe.tsx");
  await app.waitFor("Regular: Newsreader");
  await app.waitFor("Italic: Newsreader");
});
