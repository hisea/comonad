import { expect } from "nsh/test";
import { test } from "../testing/testing";
import { claimClipboard, writeClipboard } from "./clipboard";

test("a claim on the clipboard ends with any newer write or claim", () => {
  const first = claimClipboard();
  expect(first()).toBe(true);
  const second = claimClipboard();
  expect([first(), second()]).toEqual([false, true]);
  void writeClipboard("copied elsewhere");
  expect(second()).toBe(false);
});
