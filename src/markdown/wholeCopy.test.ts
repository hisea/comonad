import { expect } from "nsh/test";
import { test } from "../testing/testing";
import { selectionExtent } from "./wholeCopy";

test("a selection made backwards covers the same blocks", () => {
  const forward = selectionExtent({ index: 1, offset: 2 }, { index: 3, offset: 4 });
  expect(forward).toEqual({ first: 1, last: 3, from: 2, to: 4 });
  expect(selectionExtent({ index: 3, offset: 4 }, { index: 1, offset: 2 })).toEqual(forward);
});
