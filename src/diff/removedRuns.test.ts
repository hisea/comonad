// The colors of a hunk's deleted lines while a slice is on the way.

import { signal } from "nsh";
import { expect } from "nsh/test";
import type { HighlightInfo, HighlightRun, HighlightSession } from "../code/highlight";
import { elapse, test } from "../testing/testing";
import { followRemovedRuns } from "./removedRuns";

const INFO: HighlightInfo = {
  language: "typescript",
  lines: 0,
  parseMs: 0,
  foregroundLight: "#000000",
  foregroundDark: "#ffffff",
  backgroundLight: "#ffffff",
  backgroundDark: "#000000",
  styles: [],
  skipped: false,
};

test("a slice that arrives after the parse went away leaves no colors", async () => {
  const release: (() => void)[] = [];
  const session: HighlightSession = {
    id: "held",
    begin: async () => INFO,
    slice: (from) =>
      new Promise((resolve) => {
        const runs: HighlightRun[] = [{ line: from, start: 0, end: 1, style: 0 }];
        release.push(() => resolve({ runs }));
      }),
    finish: () => {},
  };
  const current = signal<HighlightSession | null>(session);
  const info = signal<HighlightInfo | null>(INFO);
  const runs = followRemovedRuns(current, info, () => 3, () => 5);
  await elapse(0);
  expect(release.length).toBe(1);
  info.set(null);
  await elapse(0);
  release.splice(0).forEach((give) => give());
  await elapse(0);
  expect(runs()).toEqual([]);
});
