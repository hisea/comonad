// The user's vim mappings in keybindings.json: how they are read, when they
// hold and that they leave the app's own shortcuts alone.

import { expect } from "nsh/test";
import { effectiveKey, parseKeybindings, withEntry, withoutEntries } from "../keybindings/model";
import { test } from "../testing/testing";
import { holdsIn, matchMapping, vimMappings } from "./mappings";

const FILE = JSON.stringify([
  { key: "j k", command: "vim.escape", when: "vim.mode == insert" },
  { key: "space w", command: "file.save", when: "vim.mode == Normal" },
  { key: "ctrl+h", command: "vim.remap", args: { keys: "^" }, when: "vim.mode != insert" },
  { key: "mod+alt+s", command: "file.save" },
]);

test("chords and args are read, and vim entries are not app shortcuts", () => {
  const entries = parseKeybindings(FILE)!.entries;
  expect(entries.map((e) => e.key)).toEqual(["j k", "space w", "ctrl+h", "mod+alt+s"]);
  // The app's Save keeps the key of its own entry, not the vim mapping's.
  expect(effectiveKey({ id: "file.save", key: "mod+s" }, entries)).toBe("mod+alt+s");
  expect(withoutEntries(entries, ["file.save"]).map((e) => e.key)).toEqual(["j k", "space w", "ctrl+h"]);
  expect(withEntry(entries, "file.save", "mod+e").map((e) => e.key)).toEqual(["j k", "space w", "ctrl+h", "mod+e"]);
  // A chord is only a vim mapping's.
  expect(parseKeybindings(JSON.stringify([{ key: "j k", command: "file.save" }]))).toBe(null);
});

test("a mapping holds in the modes its when names", () => {
  expect(holdsIn("vim.mode == normal", "normal")).toBe(true);
  expect(holdsIn("vim.mode == 'Normal'", "insert")).toBe(false);
  expect(holdsIn("vim.mode != insert", "vline")).toBe(true);
  expect(holdsIn("vim.mode == visual", "vblock")).toBe(true);
  expect(holdsIn("vim.mode == insert || vim.mode == normal", "insert")).toBe(true);
  expect(holdsIn("editorTextFocus && vim.mode == normal", "normal")).toBe(true);
});

test("keys are matched as a chord builds up", () => {
  const mappings = vimMappings(parseKeybindings(FILE)!.entries);
  expect(mappings).toHaveLength(3);
  expect(matchMapping(mappings, ["j"], "insert")).toEqual({ exact: null, longer: true });
  expect(matchMapping(mappings, ["j", "k"], "insert").exact?.action).toEqual({ keys: ["<Esc>"] });
  expect(matchMapping(mappings, ["j"], "normal")).toEqual({ exact: null, longer: false });
  expect(matchMapping(mappings, ["space", "w"], "normal").exact?.action).toEqual({ command: "file.save" });
  expect(matchMapping(mappings, ["ctrl+h"], "normal").exact?.action).toEqual({ keys: ["^"] });
});
