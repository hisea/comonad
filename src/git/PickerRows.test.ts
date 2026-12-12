import { expect } from "nsh/test";
import { Picker } from "comonad-native";
import { test } from "../testing/testing";

// Rows must never wait for a `git status`: the popover's rows come back at
// once with the counts already read, and the ones still being read reach it
// later. The fixture's repository reads a count in 500 ms, so a query that
// waited for them would show it.

/** The budget for a query's rows: a frame. */
const ROWS_BUDGET_MS = 16;
/** How long the fixture's dirty count takes, and how long the test waits. */
const DIRTY_MS = 500;

test("picker rows come back at once, and the dirty counts arrive later", async () => {
  const id = `rows-${Date.now()}`;
  // Two ordinary worktrees and two agent worktrees: expanding the group is
  // the case the owner reported.
  Picker.fixtureSlow(id, 2, 2, DIRTY_MS);
  try {
    // The call reaches the native picker on a blocking thread and comes back,
    // so a machine shared with other work inflates a single sample: the
    // fastest of five is the one that shows the query's own cost. A query
    // that waited for the count read would take it in every sample.
    const samples = async (query: string) => {
      const times: number[] = [];
      let rows: Awaited<ReturnType<typeof Picker.query>> = [];
      for (let round = 0; round < 5; round++) {
        const started = performance.now();
        rows = await Picker.query(id, query, true, 50);
        times.push(performance.now() - started);
      }
      return { rows, best: Math.min(...times), times };
    };

    const expanded = await samples("");
    console.log(
      `expanded group rows: ${expanded.best.toFixed(2)} ms (best of 5: ${expanded.times.map((t) => t.toFixed(1)).join("/")})`,
    );
    expect(expanded.best).toBeLessThan(ROWS_BUDGET_MS);
    const worktrees = expanded.rows.filter((row) => row.kind === "worktree");
    expect(worktrees.length).toBeGreaterThan(0);
    // Nothing was counted yet, so no row claims a count.
    expect(worktrees.every((row) => row.dirty === 0)).toBe(true);

    // A changed query answers just as quickly while the reads are running.
    const typed = await samples("agent");
    console.log(
      `rows for a query: ${typed.best.toFixed(2)} ms (best of 5: ${typed.times.map((t) => t.toFixed(1)).join("/")})`,
    );
    expect(typed.best).toBeLessThan(ROWS_BUDGET_MS);
    expect(typed.rows.length).toBeGreaterThan(0);
    // Still nothing, and no second read was started for the same worktree.
    expect(Picker.dirty(id).length).toBe(0);

    // The counts come when they are done: two worktrees at a time, so four
    // counts take two reads.
    await new Promise((resolve) => setTimeout(resolve, DIRTY_MS * 2 + 400));
    const updates = Picker.dirty(id);
    console.log(`dirty counts that arrived: ${updates.length}`);
    expect(updates.length).toBeGreaterThan(0);
    expect(updates.some((update) => update.dirty > 0)).toBe(true);
    // Taken once.
    expect(Picker.dirty(id).length).toBe(0);

    // The rows drawn now carry them.
    const after = await Picker.query(id, "", true, 50);
    expect(
      after.filter((row) => row.kind === "worktree").some((row) => row.dirty > 0),
    ).toBe(true);
  } finally {
    Picker.finish(id);
  }
}, 60_000);
