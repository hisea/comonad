import { expect } from "nsh/test";
import { signal } from "nsh";
import { expectWithinBudget, median, stopwatch, test, waitFor } from "../testing/testing";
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

  const edit = async (name: string) => {
    const count = structure.symbols().length;
    const elapsed = stopwatch();
    text.set(`${text()}pub fn ${name}() {}\n`);
    await waitFor(() => structure.symbols().length > count, { every: 1, what: "the outline following the edit" });
    return elapsed();
  };
  // The first edits warm up and are not counted.
  for (let i = 0; i < 2; i++) await edit(`warm_${i}`);
  const times: number[] = [];
  for (let i = 0; i < 5; i++) times.push(await edit(`added_${i}`));
  expect(structure.symbols().length).toBe(6507);
  console.log(`outline of 26,000 lines after an edit: ${times.map((t) => t.toFixed(0)).join(", ")} ms`);
  expectWithinBudget("outline of 26,000 lines after an edit (median)", median(times), 100);
});
