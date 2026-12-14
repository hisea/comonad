// Editing turned off while a command waits for Rust: it changes nothing.

import { expect } from "nsh/test";
import { test } from "../testing/testing";
import { setup, type } from "./testHost";

const TEXT = "beta a\nalpha a\n  gamma\n";

for (const keys of [":%s/a/X/g<CR>", ":g/alpha/d<CR>", ":sort<CR>", "gg=G"]) {
  test(`${keys} still running as editing goes off changes nothing`, async () => {
    const state = setup(TEXT);
    const { host, vim } = state;
    let cancelled = false;
    // Off just after the command was let through, while it waits for Rust.
    const writable = vim.writable.bind(vim);
    vim.writable = async () => {
      const allowed = await writable();
      if (!cancelled) {
        cancelled = true;
        queueMicrotask(() => vim.cancel());
      }
      return allowed;
    };
    await type(state, keys);
    expect(cancelled).toBe(true);
    expect(host.text).toBe(TEXT);
    vim.stop(host.text);
    expect(vim.buffer.text()).toBe(TEXT);
    expect(vim.mode).toBe("normal");
    // Editing on again, vim goes on from the editor's text.
    await type(state, "ggx");
    expect(host.text).toBe(TEXT.slice(1));
  });
}

test("editing turned off while the permission is asked: the command does not run", async () => {
  const state = setup(TEXT);
  const { host, vim } = state;
  host.unlock = async () => {
    vim.cancel();
    return null;
  };
  await type(state, "x");
  expect(host.text).toBe(TEXT);
});

test("a command asks for permission once, however many lines it changes", async () => {
  const state = setup(TEXT);
  let asked = 0;
  state.host.unlock = async () => {
    asked++;
    return null;
  };
  await type(state, ":%normal x<CR>");
  expect(asked).toBe(1);
  await type(state, "x");
  expect(asked).toBe(2);
});
