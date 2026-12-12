import { expect } from "nsh/test";
import { setTreeHasFocus, treeHasFocus } from "./treeFocus";
import { test } from "../testing/testing";

test("each window's tree has its own explorer focus", () => {
  const first = "tree-focus-test-first";
  const second = "tree-focus-test-second";

  setTreeHasFocus(first, true);
  expect(treeHasFocus(first)).toBe(true);
  expect(treeHasFocus(second)).toBe(false);

  // Taking the second window's tree does not make the first one current again.
  setTreeHasFocus(second, true);
  setTreeHasFocus(first, false);
  expect(treeHasFocus(first)).toBe(false);
  expect(treeHasFocus(second)).toBe(true);

  // Focusing another window's tree leaves the second window's tree alone.
  setTreeHasFocus(first, true);
  expect(treeHasFocus(second)).toBe(true);
  setTreeHasFocus(second, false);
  setTreeHasFocus(first, false);
  expect(treeHasFocus(first)).toBe(false);
  expect(treeHasFocus(second)).toBe(false);
});
