// Text the editor has that vim did not write (typed, undone): what vim reads
// from it, the final newline included, follows the text as it is now.

import { expect } from "nsh/test";
import { test } from "../testing/testing";
import { parseKeys } from "./keys";
import { marked, setup } from "./testHost";

test("a final newline the editor gained or lost is read again", async () => {
  for (const [before, typed, keys, after] of [
    ["|one\ntwo", "one\ntwo\n", "Gdd", "|one\n"],
    ["|one\ntwo\n", "one\ntwo", "Gdd", "|one"],
    ["|one\ntwo", "one\ntwo\n", "Gx", "one\n|wo\n"],
    ["|one\ntwo\n", "one\ntwo", "10jx", "one\n|wo"],
  ]) {
    const state = setup(before);
    state.host.text = typed;
    state.vim.sync(typed);
    await state.vim.keys(parseKeys(keys));
    expect(marked(state)).toBe(after);
  }
});

test("in insert mode the cursor stays on the empty line after a typed newline", async () => {
  const state = setup("one\ntw|o");
  await state.vim.keys(parseKeys("a"));
  state.host.text = "one\ntwo\n";
  state.vim.sync(state.host.text);
  state.vim.adopt([{ anchor: { line: 2, column: 0 }, head: { line: 2, column: 0 } }]);
  await state.vim.keys(parseKeys("x<BS>y"));
  expect(state.host.text).toBe("one\ntwo\ny");
});
