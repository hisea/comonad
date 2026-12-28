import { expect } from "nsh/test";
import { test } from "../testing/testing";
import { extentText, selectionExtent } from "./wholeCopy";

test("a selection made backwards covers the same blocks", () => {
  const forward = selectionExtent({ index: 1, offset: 2 }, { index: 3, offset: 4 });
  expect(forward).toEqual({ first: 1, last: 3, from: 2, to: 4 });
  expect(selectionExtent({ index: 3, offset: 4 }, { index: 1, offset: 2 })).toEqual(forward);
});

test("the end blocks are cut where the selection is, the blocks between are whole", () => {
  const shown = ["First 中文", "one\ntwo 😀", "Last block"];
  const whole = (i: number) => `<${shown[i]}>`;
  const text = (i: number) => shown[i];
  const extent = { first: 0, last: 2, from: 6, to: 4 };
  expect(extentText(extent, "中文\n\none\ntwo 😀\n\nLast", whole, text)).toBe("中文\n\n<one\ntwo 😀>\n\nLast");
  // An offset a few units off is moved to where the selected text is.
  expect(extentText({ ...extent, from: 8, to: 6 }, "中文\n\n…\n\nLast", whole, text)).toBe("中文\n\n<one\ntwo 😀>\n\nLast");
  expect(extentText({ first: 0, last: 2, from: 0, to: null }, "", whole, text)).toBe(shown.map((s) => `<${s}>`).join("\n\n"));
});
