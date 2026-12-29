import { expect } from "nsh/test";
import { test } from "../testing/testing";
import { claimClipboard, dropClaims, writeClipboard } from "./clipboard";

test("a claim on the clipboard ends with any newer write or claim", async () => {
  const first = claimClipboard();
  expect(await first()).toBe(true);
  const second = claimClipboard();
  expect([await first(), await second()]).toEqual([false, true]);
  void writeClipboard("copied elsewhere");
  expect(await second()).toBe(false);
  const third = claimClipboard();
  dropClaims();
  expect(await third()).toBe(false);
});
