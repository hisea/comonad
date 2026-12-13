// The last line is read from the text, whatever changed it: after any run of
// commands vim's text is the editor's, and `G` lands on the last line that
// holds text, a final newline's empty line not being one.

import { expect } from "nsh/test";
import { test } from "../testing/testing";
import { parseKeys } from "./keys";
import { marked, setup, type Setup } from "./testHost";

/** The last line of `text` as vim counts lines. */
function lastLine(text: string): number {
  const lines = text.split("\n");
  return lines.length > 1 && lines[lines.length - 1] === "" ? lines.length - 2 : lines.length - 1;
}

/** Where `G` lands, the cursor put back after. */
async function landing({ vim }: Setup): Promise<number> {
  const cursors = vim.cursors.map((c) => ({ ...c }));
  await vim.keys(parseKeys("G"));
  const line = vim.head.line;
  vim.cursors = cursors;
  return line;
}

// `<lt>Esc>` types the characters `<Esc>` on the command line, which `:normal` reads as the key.
const STEPS = [
  "o<Esc>",
  "onew<Esc>",
  "O<Esc>",
  "Ox<Esc>",
  "dd",
  "p",
  "J",
  "x",
  "u",
  "<C-r>",
  "j",
  "G",
  "gg",
  ".",
  "yy",
  ":normal Go<lt>Esc>Gdd<CR>",
  ":normal o<CR>",
  ":normal dd<CR>",
  ":g/a/normal o<CR>",
  ":g/a/normal dd<CR>",
  ":g/^$/normal ix<CR>",
];

const TEXTS = ["a", "a\n", "one\ntwo", "one\ntwo\n", "a\n\nb", "a\n\nb\n", "", "\n", "  a\nb\n\n"];

/** A small generator with a seed, so a failure can be run again. */
function random(seed: number): (n: number) => number {
  let state = seed;
  return (n) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return (state >>> 16) % n;
  };
}

test("o and Gdd through :normal on a file without a final newline delete the last real line", async () => {
  for (const keys of [":normal Go<lt>Esc>Gdd<CR>", ":g/two/normal Go<lt>Esc>Gdd<CR>"]) {
    const state = setup("|one\ntwo");
    await state.vim.keys(parseKeys(keys));
    expect(state.host.text).toBe("one\n");
    expect(state.vim.buffer.text()).toBe("one\n");
    expect(marked(state)).toBe("|one\n");
  }
});

test("after any run of commands vim's text is the editor's and G lands on the last real line", async () => {
  const wrong: string[] = [];
  for (let seed = 1; seed <= 400 && wrong.length === 0; seed++) {
    const pick = random(seed);
    const text = TEXTS[seed % TEXTS.length];
    const state = setup(`|${text}`);
    const done: string[] = [];
    for (let step = 0; step < 14; step++) {
      const keys = STEPS[pick(STEPS.length)];
      done.push(keys);
      await state.vim.keys(parseKeys(keys));
      const said = `seed ${seed}, ${JSON.stringify(text)} ${done.join(" ")}`;
      const editor = state.host.text;
      if (state.vim.buffer.text() !== editor) {
        wrong.push(`${said}: vim has ${JSON.stringify(state.vim.buffer.text())}, the editor ${JSON.stringify(editor)}`);
        break;
      }
      const got = await landing(state);
      if (got !== lastLine(editor)) {
        wrong.push(`${said}: G on line ${got} of ${JSON.stringify(editor)}`);
        break;
      }
      if (state.vim.head.line > lastLine(editor)) {
        wrong.push(`${said}: the cursor is past the last line of ${JSON.stringify(editor)}`);
        break;
      }
    }
  }
  expect(wrong).toEqual([]);
});
