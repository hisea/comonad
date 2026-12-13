import { expect } from "nsh/test";
import { signal } from "nsh";
import { fileStructure } from "./store";
import { expectWithinBudget, test } from "../testing/testing";

async function until(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 5000 && !condition(); i++) await new Promise((resolve) => setTimeout(resolve, 1));
  expect(condition()).toBe(true);
}

test("the outline follows an edit of a 26,000-line file within 100 ms", async () => {
  const body = Array.from({ length: 6500 }, (_, i) => `pub fn item_${i}(value: u32) -> u32 {\n    let next = value + ${i};\n    next\n}\n`).join("");
  const text = signal(body);
  const structure = fileStructure(
    "/big.rs",
    () => text(),
    () => ({ line: 0, column: 0 }),
  );
  await until(() => structure.symbols().length >= 6500);

  const times: number[] = [];
  for (let i = 0; i < 5; i++) {
    const count = structure.symbols().length;
    const start = Date.now();
    text.set(`${text()}pub fn added_${i}() {}\n`);
    await until(() => structure.symbols().length > count);
    times.push(Date.now() - start);
  }
  times.sort((a, b) => a - b);
  console.log(`outline of 26,000 lines after an edit: ${times.join(", ")} ms`);
  expectWithinBudget("outline of 26,000 lines after an edit, median", times[2], 100);
});
