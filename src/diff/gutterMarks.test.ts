// What a keystroke costs the change marks on a 26,000-line file: the diff runs
// off the UI thread (within 100 ms to the marks), and what the UI thread does
// for it, handing over the texts and reading the hunks, stays within 10 ms.

import { expect } from "nsh/test";
import { Diffs } from "comonad-native";
import { expectWithinBudget, median, stopwatch, test } from "../testing/testing";
import { MAX_DIFF_BYTES, MAX_DIFF_LINES } from "./fileDiff";
import { markHunks } from "./gutterMarks";

test("the marks of a 26,000-line file follow a keystroke within budget", async () => {
  const lines = Array.from({ length: 26_000 }, (_, i) => `  pub fn feature_${i}(value: usize) -> usize { value + ${i} }`);
  const base = lines.join("\n") + "\n";
  // Changes scattered through the file, as a review of an agent's work has them.
  const edited = lines.map((line, i) => (i % 200 === 1 ? `${line} // changed` : line));
  const ui: number[] = [];
  const total: number[] = [];
  for (let key = 0; key < 15; key++) {
    edited[13_000] = `typed ${"x".repeat(key)}`;
    const next = edited.join("\n") + "\n";
    const clock = stopwatch();
    const running = Diffs.within(base, next, MAX_DIFF_BYTES, MAX_DIFF_LINES);
    const handedOver = clock();
    const result = (await running)!;
    const received = stopwatch();
    const marks = markHunks(result.hunks);
    const read = received();
    // The typed line joins the changed one after it.
    expect(marks.length).toBe(130);
    // The first keystrokes warm up.
    if (key < 3) continue;
    ui.push(handedOver + read);
    total.push(clock());
  }
  expectWithinBudget("change marks: UI thread per keystroke, 26,000 lines", median(ui), 10);
  expectWithinBudget("change marks: from a keystroke to the marks, 26,000 lines", median(total), 100);
});
