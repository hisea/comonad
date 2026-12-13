// What a key costs on a 26,000-line file. The budget for a keystroke in
// normal mode is 2 ms (the mean, over many presses); the commands that hand
// the whole text to Rust have budgets of their own.

import { expectWithinBudget, test, timed } from "../testing/testing";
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

/** The mean time of a key over `rounds` presses of `keys`: one key is too short for the clock. */
async function each(vim: Vim, keys: string, rounds = 30): Promise<number> {
  const list = parseKeys(keys);
  const { ms } = await timed(async () => {
    for (let round = 0; round < rounds; round++) for (const key of list) await vim.key(key);
  });
  return ms / (rounds * list.length);
}

test("motions in the middle of a large file take under 2 ms a key", async () => {
  const vim = open();
  await vim.keys(parseKeys("13000G"));
  expectWithinBudget("vim motion keys, 26k lines", await each(vim, "jkwbe$0^}{fa;%lh+-WBE"), 2);
  expectWithinBudget("vim jumps, 26k lines", await each(vim, "ggG13000GHML", 10), 2);
});

test("edits in a large file take under 2 ms a key", async () => {
  const vim = open();
  await vim.keys(parseKeys("13000G"));
  expectWithinBudget("vim edit keys, 26k lines", await each(vim, "xpddPyypJ~>><<ciwz<Esc>"), 2);
});

test("search, substitute and sort of a large file run in Rust", async () => {
  const vim = open();
  const run = async (keys: string) => (await timed(() => vim.keys(parseKeys(keys)))).ms;
  expectWithinBudget("vim first search, 26k lines", await run("/value25999<CR>"), 100);
  expectWithinBudget("vim next match", await run("ggn"), 16);
  expectWithinBudget("vim :%s over 26k lines", await run(":%s/gamma/delta/g<CR>"), 250);
  expectWithinBudget("vim :sort of 26k lines", await run(":sort<CR>"), 250);
  expectWithinBudget("vim :g/pat/d over 26k lines", await run(":g/note/d<CR>"), 250);
});
