import { expect } from "nsh/test";
import {
  effectiveKey,
  entryFor,
  groupByKey,
  isValidKeystroke,
  keyConflicts,
  keystrokeFromEvent,
  keybindingsText,
  normalizeKeystroke,
  parseKeybindings,
  removesDefault,
  resolveKey,
  withEntry,
  withoutEntries,
} from "./model";
import { test, bestOf, expectWithinBudget } from "../testing/testing";

test("keybindings.json is a VS Code style array of key, command and optional when", () => {
  const parsed = parseKeybindings(
    JSON.stringify([
      { key: "mod+k", command: "palette.commands" },
      { key: "Ctrl+Shift+P", command: "palette.commands", when: "editorTextFocus" },
      { command: "-zoom-in" },
    ]),
  );
  expect(parsed).not.toBeNull();
  expect(parsed!.entries).toEqual([
    { key: "mod+k", command: "palette.commands" },
    { key: "ctrl+shift+p", command: "palette.commands", when: "editorTextFocus" },
    { command: "-zoom-in" },
  ]);
  expect(parseKeybindings("[]")!.entries).toEqual([]);
});

test("an invalid keybindings file leaves every default in place", () => {
  expect(parseKeybindings("not json")).toBeNull();
  expect(parseKeybindings("{}")).toBeNull();
  expect(parseKeybindings('[{"key":"mod+k"}]')).toBeNull();
  expect(parseKeybindings('[{"command":"x"}]')).toBeNull();
  expect(parseKeybindings('[{"key":"not-a-key","command":"x"}]')).toBeNull();
  expect(parseKeybindings('[{"key":1,"command":"x"}]')).toBeNull();
});

test("the last entry wins, and -command removes a default", () => {
  const entries = [
    { key: "mod+1", command: "a" },
    { key: "mod+2", command: "a" },
    { command: "-b" },
  ];
  expect(effectiveKey({ id: "a", key: "mod+0" }, entries)).toBe("mod+2");
  expect(effectiveKey({ id: "b", key: "mod+0" }, entries)).toBeNull();
  expect(effectiveKey({ id: "c", key: "mod+0" }, entries)).toBe("mod+0");
  expect(removesDefault(entries, "b")).toBe(true);
  expect(removesDefault(entries, "a")).toBe(false);
  expect(entryFor(entries, "a")?.key).toBe("mod+2");
});

test("setting and resetting a key keeps every other entry", () => {
  const entries = [{ key: "mod+1", command: "a" }, { command: "-b" }];
  const changed = withEntry(entries, "c", "Ctrl+Alt+K");
  expect(changed).toEqual([
    { key: "mod+1", command: "a" },
    { command: "-b" },
    { key: "ctrl+alt+k", command: "c" },
  ]);
  expect(withoutEntries(changed, ["c"])).toEqual(entries);
  expect(withEntry(changed, "c", null)).toEqual([
    { key: "mod+1", command: "a" },
    { command: "-b" },
    { command: "-c" },
  ]);
  expect(keybindingsText([{ key: "mod+k", command: "a" }])).toBe('[\n  {\n    "key": "mod+k",\n    "command": "a"\n  }\n]\n');
});

test("keystrokes are normalized to the names the app writes", () => {
  expect(normalizeKeystroke("Cmd+Shift+P")).toBe("cmd+shift+p");
  expect(normalizeKeystroke("cmdorctrl+k")).toBe("mod+k");
  expect(normalizeKeystroke("Option+Alt+Left")).toBe("alt+left");
  expect(normalizeKeystroke("plus")).toBe("plus");
  expect(normalizeKeystroke("mod+,")).toBe("mod+,");
  expect(normalizeKeystroke("mod+shift+\\")).toBe("mod+shift+\\");
  expect(normalizeKeystroke("shift+f12")).toBe("shift+f12");
  expect(isValidKeystroke("mod+q")).toBe(true);
  expect(normalizeKeystroke("mod")).toBeNull();
  expect(normalizeKeystroke("mod+notakey")).toBeNull();
  expect(normalizeKeystroke("hyper+k")).toBeNull();
  expect(normalizeKeystroke("mod+cmd+k")).toBeNull();
});

test("a recorded key names the primary platform modifier as mod", () => {
  const modifiers = (patch: Partial<{ shift: boolean; control: boolean; alt: boolean; platform: boolean }> = {}) => ({
    shift: false,
    control: false,
    alt: false,
    platform: false,
    altGraph: false,
    ...patch,
  });
  expect(keystrokeFromEvent({ key: "k", modifiers: modifiers({ platform: true }) }, "macos")).toBe("mod+k");
  expect(keystrokeFromEvent({ key: "k", modifiers: modifiers({ control: true }) }, "windows")).toBe("mod+k");
  expect(keystrokeFromEvent({ key: "K", modifiers: modifiers({ platform: true, shift: true }) }, "macos")).toBe("mod+shift+k");
  expect(keystrokeFromEvent({ key: "ArrowLeft", modifiers: modifiers({ alt: true }) }, "linux")).toBe("alt+left");
  expect(keystrokeFromEvent({ key: "+", modifiers: modifiers({ platform: true }) }, "macos")).toBe("mod+shift+plus");
  expect(keystrokeFromEvent({ key: "Shift", modifiers: modifiers({ shift: true }) }, "macos")).toBeNull();
  expect(keystrokeFromEvent({ key: "Escape", modifiers: modifiers() }, "macos")).toBeNull();
});

test("conflicts name the commands that share a key", () => {
  const conflicts = keyConflicts([
    { id: "a", key: "mod+k" },
    { id: "b", key: "mod+k" },
    { id: "c", key: "mod+j" },
    { id: "d", key: null },
  ]);
  expect(conflicts.get("a")).toEqual(["b"]);
  expect(conflicts.get("b")).toEqual(["a"]);
  expect(conflicts.has("c")).toBe(false);
});

test("the first command that applies of a key's group runs, in the group's order", () => {
  const commands = [
    { id: "a", key: "mod+k", applies: false },
    { id: "b", key: "mod+k", applies: true },
    { id: "c", key: "mod+j", applies: true },
  ];
  const groups = new Map<string, typeof commands>();
  for (const command of commands) {
    const group = groups.get(command.key);
    if (group) group.push(command);
    else groups.set(command.key, [command]);
  }
  expect(resolveKey(groups, "mod+k", (command) => command.applies)?.id).toBe("b");
  expect(resolveKey(groups, "mod+j", (command) => command.applies)?.id).toBe("c");
  expect(resolveKey(groups, "mod+l", () => true)).toBeNull();
});

test("a key press resolves in under 1 ms with 500 bindings", async () => {
  // The budget: a press looks its key up once in the Map and walks the small
  // group at that key; 500 commands over 500 keys must average under 1 ms in
  // QuickJS. The loop is 10,000 presses, so even a slow run has a stable mean.
  const commands = Array.from({ length: 500 }, (_, i) => ({
    id: `command.${i}`,
    key: `ctrl+alt+shift+${["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l", "m", "n", "o", "p", "q", "r", "s", "t", "u", "v", "w", "x", "y", "z", "0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "f1", "f2", "f3", "f4", "f5", "f6", "f7", "f8", "f9", "f10", "f11", "f12", "f13", "f14", "f15", "f16", "f17", "f18", "f19", "f20", "f21", "f22", "f23", "f24"][i % 60]}+${i}`,
  }));
  // `ctrl+alt+shift+a+0` is not a keystroke; the point is the Map's lookup, so give the keys distinct plain names.
  const keyed = commands.map((command, i) => ({ ...command, key: `f${(i % 24) + 1}+${i}` }));
  const groups = groupByKey(keyed, []);
  expect(groups.size).toBe(500);
  const keys = [...groups.keys()];
  const presses = await bestOf(() => {
    let found = 0;
    for (let i = 0; i < 10_000; i++) {
      if (resolveKey(groups, keys[i % keys.length], () => true)) found++;
    }
    return found;
  }, { within: 10_000 });
  expect(presses.result).toBe(10_000);
  expectWithinBudget("key press resolved, per press", presses.ms / 10_000, 1);
});
