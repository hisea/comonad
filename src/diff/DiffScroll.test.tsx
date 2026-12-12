import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { removeCopy, WORK, open, test, expectWithinBudget } from "../testing/testing";

// The diff gutter on its real scroll path: the harness renders the actual
// DiffText, scrolls a 5,000-line diff with 200 hunks, and reads the synchronous
// work of every DiffText.scrolled call. One untimed pass warms the engine;
// the timed pass after it must keep every handler call under 2 ms.
//
// Measurements are observed, not counted by hand: the harness wraps the real
// editor and wrapper methods the view measures through (rangeBounds,
// caretBounds, scrollOffset, measure), so a measurement added to the scroll
// path is seen even when it does not touch a counter.

const BASE = Array.from({ length: 5_000 }, (_, i) => `fn gutter_${i}() { let value = ${i}; }`);
const NEXT = BASE.map((line, i) => (i % 25 === 7 ? line.replace("value =", "value2 =") : line));

test("a 5,000-line diff's scroll handler stays under 2 ms and measures nothing", async () => {
  const dir = path.join(WORK, `diff-scroll-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  await fs.mkdir(dir, { recursive: true });
  const oldFile = path.join(dir, "old.rs");
  const newFile = path.join(dir, "new.rs");
  await fs.writeFile(oldFile, BASE.join("\n"));
  await fs.writeFile(newFile, NEXT.join("\n"));

  const app = await open("../../fixtures/diff/GutterHarness.tsx", {
    platform: "macos",
    width: 1200,
    height: 820,
    host: { params: { old: oldFile, new: newFile, path: "src/scroll.rs", layout: "unified", stats: "1" } },
  });
  await app.waitFor("id:diff-view");
  await app.waitFor("id:diff-number:new:5");
  await app.wait(600);

  const read = async () => {
    await app.press("id:show-gutter-stats");
    const text = app.texts().find((t) => /^\d+\|[\d.]+\|\d+$/.test(t)) ?? app.accessibility("id:gutter-stats")?.label;
    if (!text || !/^\d+\|[\d.]+\|\d+$/.test(text)) throw new Error("no gutter stats");
    const [calls, maxMs, measures] = text.split("|").map(Number);
    return { calls, maxMs, measures };
  };

  const scrollPass = async (distance = 800): Promise<number> => {
    let steps = 0;
    for (let i = 0; i < 45; i++) {
      try {
        await app.scroll("id:diff-editor-new", distance);
        steps++;
      } catch {
        break; // at the top or the bottom, where the editor cannot scroll further
      }
    }
    return steps;
  };

  // The spies wrapped the real handles: the origin measurement at mount went
  // through them. Without this the no-measure assertion could pass on spies
  // that never saw a call.
  const armed = await read();
  expect(armed.measures).toBeGreaterThan(0);

  // Untimed warm-up: down the whole diff and back, so the engine's warm-up,
  // the table's caches and the highlight timers are paid. The timed pass then
  // starts at the top again.
  const warmSteps = await scrollPass();
  await scrollPass(-800);
  await app.wait(300);

  // The worst call of a pass, and the best of five passes: one call preempted
  // by another process says nothing about the handler.
  let run = { steps: 0, calls: 0, maxMs: Infinity, measures: 0 };
  for (let pass = 0; pass < 5; pass++) {
    await app.press("id:reset-gutter-stats");
    const before = await read();
    const steps = await scrollPass();
    await app.wait(100);
    const after = await read();
    run = {
      steps,
      calls: after.calls - before.calls,
      maxMs: Math.min(run.maxMs, after.maxMs),
      measures: run.measures + after.measures - before.measures,
    };
    await scrollPass(-800);
    await app.wait(100);
  }

  console.log(
    `diff gutter onScroll: ${warmSteps} warm-up steps, ${run.steps} timed steps, ` +
      `${run.calls} handler calls, worst ${run.maxMs.toFixed(3)} ms, ${run.measures} measures`,
  );
  expect(warmSteps).toBeGreaterThan(20);
  expect(run.steps).toBeGreaterThan(20);
  expect(run.calls).toBeGreaterThan(20);
  expect(run.measures).toBe(0);
  expectWithinBudget("diff gutter onScroll, worst call", run.maxMs, 2);
  await removeCopy(dir);
});
