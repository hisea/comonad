import { expect } from "nsh/test";
import { Replace } from "comonad-native";
import { test } from "../testing/testing";

const PLAIN = { matchCase: false, wholeWord: false, regex: false, preserveCase: false };

test("preserve case follows a lowercase replacement: lower, UPPER and Title", async () => {
  const result = await Replace.text(
    "alpha Alpha ALPHA alphabet\n",
    "alpha",
    "omega",
    { ...PLAIN, preserveCase: true, wholeWord: true },
    null,
  );
  expect(result.text).toBe("omega Omega OMEGA alphabet\n");
  expect(result.count).toBe(3);
});

test("regular expression groups and whole words replace as the editor's find matches them", async () => {
  const groups = await Replace.text(
    "name: ada\nname: grace\n",
    "name: (\\w+)",
    "$1 is here",
    { ...PLAIN, regex: true },
    null,
  );
  expect(groups.text).toBe("ada is here\ngrace is here\n");
  expect(groups.count).toBe(2);

  const words = await Replace.text(
    "needle needles needle\n",
    "needle",
    "thread",
    { ...PLAIN, wholeWord: true },
    null,
  );
  expect(words.text).toBe("thread needles thread\n");
  expect(words.count).toBe(2);
});

test("an in-file replacement may span lines, as Rust's regex does", async () => {
  const result = await Replace.text("foo\nbar\nfoo bar\n", "foo\\nbar", "baz", { ...PLAIN, regex: true }, null);
  expect(result.text).toBe("baz\nfoo bar\n");
  expect(result.count).toBe(1);
});

test("a scope keeps a partial selection's columns", async () => {
  const result = await Replace.text(
    "one two one\nzero\n",
    "o",
    "0",
    PLAIN,
    { startLine: 0, startColumn: 4, endLine: 0, endColumn: 7 },
  );
  expect(result.text).toBe("one tw0 one\nzero\n");
  expect(result.count).toBe(1);
});

test("Replace.at replaces only the match at the caret's line and column", async () => {
  const result = await Replace.at("one two one\n", 0, 6, "o", "0", PLAIN);
  expect(result.text).toBe("one tw0 one\n");
  expect(result.count).toBe(1);
});
