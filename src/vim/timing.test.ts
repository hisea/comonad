// What a key costs on a 26,000-line file. The budget for a keystroke in
// normal mode is 2 ms (the mean, over many presses); the commands that hand
// the whole text to Rust have budgets of their own.

import { bestOf, expectWithinBudget, test, tick } from "../testing/testing";
import type { LineChange } from "./buffer";
import { Vim } from "./engine";
import { parseKeys } from "./keys";
import { Registers } from "./registers";
import { TestHost } from "./testHost";

const TEXT =
  Array.from({ length: 26_000 }, (_, i) =>
    i % 20 === 0 ? "" : `  const value${i} = compute(alpha, "beta ${i % 7}", [gamma, ${i}]); // note`,
  ).join("\n") + "\n";

/** The editor applies edits natively: only vim's own work is timed. */
class Quiet extends TestHost {
  override edit(_change: LineChange): void {}
}

function open(): Vim {
  const clipboard = { read: async () => "", write: async () => {} };
  return new Vim(new Quiet(TEXT), new Registers(clipboard, () => false), TEXT);
}

/**
 * Holds `keys` to `budget` ms a key: one key is too short for the clock, so a
 * sample is 10 presses of them, and the fastest sample counts. Each gets a
 * fresh editor in the middle of the file, so that edits don't pile up, and
 * starts from a tick: key presses alone never yield, and one call into JS may
 * only run so long.
 */
async function expectKeysWithin(label: string, keys: string, budget: number): Promise<void> {
  const list = parseKeys(keys);
  const presses = 10 * list.length;
  let vim: Vim;
  const { ms } = await bestOf(
    async () => {
      for (let round = 0; round < 10; round++) for (const key of list) await vim.key(key);
    },
    {
      within: budget * presses,
      reset: async () => {
        await tick();
        vim = open();
        await vim.keys(parseKeys("13000G"));
      },
    },
  );
  expectWithinBudget(label, ms / presses, budget);
}

test("motions in the middle of a large file take under 2 ms a key", async () => {
  await expectKeysWithin("vim motion keys, 26k lines", "jkwbe$0^}{fa;%lh+-WBE", 2);
  await expectKeysWithin("vim jumps, 26k lines", "ggG13000GHML", 2);
});

test("edits in a large file take under 2 ms a key", async () => {
  await expectKeysWithin("vim edit keys, 26k lines", "xpddPyypJ~>><<ciwz<Esc>", 2);
});

test("search, substitute and sort of a large file run in Rust", async () => {
  // The commands run one after the other: each sample starts from a fresh vim
  // that has run the ones before.
  const before: string[] = [];
  const measure = async (label: string, keys: string, budget: number) => {
    let vim!: Vim;
    const { ms } = await bestOf(() => vim.keys(parseKeys(keys)), {
      runs: 1,
      warmup: 0,
      within: budget,
      reset: async () => {
        vim = open();
        for (const earlier of before) await vim.keys(parseKeys(earlier));
      },
    });
    expectWithinBudget(label, ms, budget);
    before.push(keys);
  };
  await measure("vim first search, 26k lines", "/value25999<CR>", 100);
  await measure("vim next match", "ggn", 16);
  await measure("vim :%s over 26k lines", ":%s/gamma/delta/g<CR>", 250);
  await measure("vim :sort of 26k lines", ":sort<CR>", 250);
  await measure("vim :g/pat/d over 26k lines", ":g/note/d<CR>", 250);
});
