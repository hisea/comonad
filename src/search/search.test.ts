import { expect, test } from "nsh/test";
import { findLines } from "./SearchPanel";

test("findLines gives the matching lines, from 0, case-insensitively and trimmed", () => {
  const text = "one\n  Needle here  \nthree\nneedle again\n";
  expect(findLines(text, "needle")).toEqual([
    { line: 1, text: "Needle here" },
    { line: 3, text: "needle again" },
  ]);
  expect(findLines(text, "NEEDLE", 1)).toEqual([{ line: 1, text: "Needle here" }]);
  expect(findLines(text, "")).toEqual([]);
});
