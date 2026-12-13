import { expect } from "nsh/test";
import { test } from "../testing/testing";
import { COLOR_GUARD, COLOR_MARGIN, colorWindow, coveringWindow, type LineWindow } from "./highlightWindow";

test("the colored window moves before the view reaches its end", () => {
  let window: LineWindow = { from: 0, to: 160 };
  let changes = 0;
  // A flick of 3 lines an event through 26,000 lines, 45 of them on screen.
  for (let top = 0; top < 26_000; top += 3) {
    const bottom = top + 45;
    const next = coveringWindow(window, top, bottom);
    if (next !== window) changes++;
    window = next;
    // Every line on screen, and the guard beyond it, stays colored.
    expect(window.from <= Math.max(0, top - COLOR_GUARD) && window.to >= bottom + COLOR_GUARD).toBe(true);
  }
  // Asked for once every few dozen lines, not at every event.
  expect(changes).toBeLessThan(26_000 / (COLOR_MARGIN - COLOR_GUARD - 3) + 1);
});

test("a scroll asks for the view's range as it goes, and a late answer is dropped", async () => {
  const answers: ((top: number) => void)[] = [];
  const range = () =>
    new Promise<{ start: { line: number }; end: { line: number } }>((resolve) =>
      answers.push((top) => resolve({ start: { line: top }, end: { line: top + 45 } })),
    );
  const colors = colorWindow(range);
  colors.moved(0, 20);
  colors.moved(40, 20); // two lines on: not asked again
  expect(answers.length).toBe(1);
  colors.moved(4_000, 20);
  colors.moved(8_000, 20);
  expect(answers.length).toBe(3);
  answers[2](400);
  answers[1](200);
  await Promise.resolve();
  await Promise.resolve();
  expect(colors.lines()).toEqual({ from: 400 - COLOR_MARGIN, to: 445 + COLOR_MARGIN });
});
