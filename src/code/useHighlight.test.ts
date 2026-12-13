// The colors of the window while its slice is on the way.

import { signal } from "nsh";
import { expect } from "nsh/test";
import { elapse, test, waitFor } from "../testing/testing";
import type { HighlightInfo, HighlightRun, HighlightSession } from "./highlight";
import type { LineWindow } from "./highlightWindow";
import { followHighlight } from "./useHighlight";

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

/** A parse of one run a line, whose slices are answered when the test says. */
function heldSessions(count: number) {
  const pending: (() => void)[] = [];
  let answer = true;
  /** How many parses were begun; a run of the nth one is n characters long. */
  let parses = 0;
  const open = (): HighlightSession => {
    let parse = 0;
    return {
    id: "held",
    begin: async () => {
      parse = ++parses;
      return INFO;
    },
    slice: (from, to) =>
      new Promise((resolve) => {
        const runs: HighlightRun[] = [];
        for (let line = from; line <= Math.min(to, count - 1); line++) runs.push({ line, start: 0, end: parse, style: 0 });
        const give = () => resolve({ runs });
        if (answer) give();
        else pending.push(give);
      }),
    finish: () => {},
    };
  };
  return {
    open,
    pending: () => pending.length,
    hold: () => (answer = false),
    release: () => pending.splice(0).forEach((give) => give()),
  };
}

for (const added of [1, 200]) {
  test(`${added} lines typed while a slice is on the way leave no line of the window uncolored`, async () => {
    const before = Array.from({ length: 2_000 }, (_, i) => `const v${i} = ${i};`);
    const lines = signal<readonly string[]>(before);
    const window = signal<LineWindow>({ from: 0, to: 160 });
    const sessions = heldSessions(before.length);
    const highlight = followHighlight("a.ts", () => lines().join("\n"), () => lines(), () => window(), sessions.open);
    /** The window's lines that have no run. */
    const uncolored = () => {
      const colored = new Set(highlight.runs().map((r) => r.line));
      const out: number[] = [];
      for (let line = window().from; line <= window().to; line++) {
        if (lines()[line] !== "" && !colored.has(line)) out.push(line);
      }
      return out;
    };
    await waitFor(() => highlight.info() !== null && uncolored().length === 0);
    // The view scrolled, and lines are typed above it before its runs are in.
    sessions.hold();
    window.set({ from: 1_000, to: 1_160 });
    lines.set([...Array.from({ length: added }, () => ""), ...before]);
    // The first answer is for the text before: it is asked again.
    sessions.release();
    await elapse(0);
    sessions.release();
    await elapse(0);
    expect(uncolored()).toEqual([]);
  });
}

test("a new parse's runs are not taken from a slice asked for older text", async () => {
  const before = Array.from({ length: 2_000 }, (_, i) => `const v${i} = ${i};`);
  const lines = signal<readonly string[]>(before);
  const sessions = heldSessions(before.length + 100);
  const highlight = followHighlight("a.ts", () => lines().join("\n"), () => lines(), () => ({ from: 0, to: 160 }), sessions.open);
  /** Which parses the runs shown are of. */
  const shown = () => [...new Set(highlight.runs().map((r) => r.end))];
  /** The window's lines with text that have no run. */
  const uncolored = () => {
    const colored = new Set(highlight.runs().map((r) => r.line));
    return lines().slice(0, 161).flatMap((text, line) => (text !== "" && !colored.has(line) ? [line] : []));
  };
  await waitFor(() => shown().length === 1);
  expect(shown()).toEqual([1]);
  sessions.hold();
  lines.set(["// a", ...before]);
  await waitFor(() => sessions.pending() === 1);
  // Lines go away above the new parse's slice while it is on the way.
  lines.set(["// a", ...before.slice(100)]);
  sessions.release();
  await elapse(0);
  expect(shown()).toEqual([1]);
  expect(uncolored()).toEqual([0]);
  sessions.release();
  await elapse(0);
  expect(shown()).toEqual([2]);
});
