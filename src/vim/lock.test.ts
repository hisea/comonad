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
    host.editable = () => {
      if (!cancelled) {
        cancelled = true;
        queueMicrotask(() => vim.cancel());
      }
      return true;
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
