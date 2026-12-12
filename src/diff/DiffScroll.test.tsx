import { expect, open, test } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { removeCopy, WORK } from "../testing/testing";

// The diff gutter on its real scroll path: the harness renders the actual
// DiffText, scrolls a 5,000-line diff with 200 hunks from the top to the
// bottom, and reads the work DiffText.scrolled did. Its budget is under 2 ms
// per handler call, with no row measure during the scroll. A loaded machine
// can stall one call, so the budget is checked against the better of two
// rounds, as the project's other timing tests do.

const BASE = Array.from({ length: 5_000 }, (_, i) => `fn gutter_${i}() { let value = ${i}; }`);
const NEXT = BASE.map((line, i) => (i % 25 === 7 ? line.replace("value =", "value2 =") : line));

test("a 5,000-line diff's scroll handler stays under 2 ms and measures nothing", async () => {
  const dir = path.join(WORK, `diff-scroll-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  await fs.mkdir(dir, { recursive: true });
  const oldFile = path.join(dir, "old.rs");
  const newFile = path.join(dir, "new.rs");
  await fs.writeFile(oldFile, BASE.join("\n"));
  await fs.writeFile(newFile, NEXT.join("\n"));

  const round = async () => {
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
    const before = await read();
    let steps = 0;
    for (let i = 0; i < 45; i++) {
      try {
        await app.scroll("id:diff-editor-new", 800);
        steps++;
      } catch {
        break; // at the bottom, where the editor cannot scroll further
      }
    }
    await app.wait(300);
    const after = await read();
    return { steps, calls: after.calls - before.calls, maxMs: after.maxMs, measures: after.measures - before.measures };
  };

  const runs = [await round(), await round()];
  for (const run of runs) {
    console.log(
      `diff gutter onScroll: ${run.steps} steps, ${run.calls} handler calls, worst ${run.maxMs.toFixed(3)} ms, ${run.measures} measures`,
    );
    expect(run.steps).toBeGreaterThan(20);
    expect(run.calls).toBeGreaterThan(20);
    expect(run.measures).toBe(0);
  }
  expect(Math.min(...runs.map((run) => run.maxMs))).toBeLessThan(2);
  await removeCopy(dir);
}, 180_000);
