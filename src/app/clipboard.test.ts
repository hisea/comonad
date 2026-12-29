import { expect } from "nsh/test";
import { test } from "../testing/testing";
import { claimClipboard, dropClaims, writeClipboard } from "./clipboard";

test("a claimed copy is not written after a newer write or claim", async () => {
  // Each refused copy ends before the clipboard is asked for anything.
  let asked = 0;
  const wanted = () => {
    asked++;
    return false;
  };
  const first = claimClipboard();
  const second = claimClipboard();
  await first("first", wanted);
  expect(asked).toBe(0);
  await second("second", wanted);
  expect(asked).toBe(1);
  const third = claimClipboard();
  void writeClipboard("copied elsewhere");
  await third("third", wanted);
  const fourth = claimClipboard();
  dropClaims();
  await fourth("fourth", wanted);
  expect(asked).toBe(1);
});
