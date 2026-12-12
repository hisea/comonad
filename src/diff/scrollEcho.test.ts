import { expect, test } from "nsh/test";
import { scrollEchoes } from "./scrollEcho";

test("late reports of earlier asks are echoes, so the two sides never ping-pong", () => {
  const echoes = scrollEchoes<"new">();
  // The reader scrolls the old side in steps; the new side reports after all of them.
  for (const y of [10, 20, 30, 40]) echoes.asked("new", y);
  for (const y of [10, 20, 30, 40]) expect(echoes.echoed("new", y)).toBe(true);
});

test("a report that was never asked for is the reader", () => {
  const echoes = scrollEchoes<"old" | "new">();
  expect(echoes.echoed("new", 20)).toBe(false);
  echoes.asked("new", 20);
  expect(echoes.echoed("old", 20)).toBe(false);
  expect(echoes.echoed("new", 300)).toBe(false);
  // What was asked before the reader moved no longer counts.
  expect(echoes.echoed("new", 20)).toBe(false);
});

test("reports the editor merged into one pass over the earlier asks", () => {
  const echoes = scrollEchoes<"new">();
  for (const y of [10, 20, 30]) echoes.asked("new", y);
  expect(echoes.echoed("new", 30)).toBe(true);
  expect(echoes.echoed("new", 10)).toBe(false);
});
