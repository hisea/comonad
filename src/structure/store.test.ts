import { expect } from "nsh/test";
import { signal } from "nsh";
import { bestOf, expectWithinBudget, test, waitFor } from "../testing/testing";
import { fileStructure } from "./store";

test("the outline follows an edit of a 26,000-line file within 100 ms", async () => {
  const body = Array.from({ length: 6500 }, (_, i) => `pub fn item_${i}(value: u32) -> u32 {\n    let next = value + ${i};\n    next\n}\n`).join("");
  const text = signal(body);
  const structure = fileStructure(
    "/big.rs",
    () => text(),
    () => ({ line: 0, column: 0 }),
  );
  await waitFor(() => structure.symbols().length >= 6500, { what: "the first outline" });

  let edits = 0;
  const edit = async () => {
    const count = structure.symbols().length;
    text.set(`${text()}pub fn added_${edits++}() {}\n`);
    await waitFor(() => structure.symbols().length > count, { every: 1, what: "the outline following the edit" });
  };
  // Each edit's time is mostly waits for a thread to run, which a busy machine
  // stretches many times: the fastest one shows the code's own cost.
  const followed = await bestOf(edit, { warmup: 2, runs: 9, within: 100 });
  expect(structure.symbols().length).toBe(6500 + edits);
  expectWithinBudget("outline of 26,000 lines after an edit", followed.ms, 100);
});
