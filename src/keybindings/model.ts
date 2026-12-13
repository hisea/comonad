// The keybindings file's data and the rules that turn it and the commands'
// default keys into the key each command has now. Pure: no file system, no
// UI, so the rules and their timing can be tested without an app.
//
// The file is VS Code's shape, an array of { key, command, when? }; an entry
// whose command starts with "-" removes that command's default key. The last
// entry for a command wins, and an entry's `when` is kept although this app
// has no context expressions to evaluate, except `vim.mode`: an entry whose
// `when` names it is a vim mapping (`src/vim/mappings.ts`), may be a chord such
// as "j k", and leaves the app's own keys alone.

/** One entry of keybindings.json, as it is written. */
export interface KeybindingEntry {
  /** The keystroke, as `keymap` names it. Absent for a removal. */
  key?: string;
  /** A command's id, or "-id" to remove the command's default key. */
  command: string;
  /** VS Code's context expression; kept as written. */
  when?: string;
  /** What the command is given (a vim mapping's keys); kept as written. */
  args?: unknown;
}

/** Whether the entry is a vim mapping rather than an app shortcut. */
export function isVimEntry(entry: { when?: string }): boolean {
  return entry.when !== undefined && /\bvim\.mode\b/.test(entry.when);
}

/** A command with a default key, as the resolver sees it. */
export interface KeyedCommand {
  id: string;
  /** The default keystroke, or none. */
  key?: string | null;
}

/** What a keybindings file says: its entries, or `null` when it is not valid JSON of that shape. */
export interface ParsedKeybindings {
  entries: KeybindingEntry[];
}

/** Whether `text` is a command id (or the "-id" that removes its default). */
function isCommand(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/**
 * The entries `text` holds, or `null` when it is not a JSON array of entries
 * with a command and, unless it removes one, a key. Invalid text leaves the
 * defaults in place, as an invalid settings file does.
 */
export function parseKeybindings(text: string): ParsedKeybindings | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!Array.isArray(value)) return null;
  const entries: KeybindingEntry[] = [];
  for (const item of value) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) return null;
    const record = item as Record<string, unknown>;
    if (!isCommand(record.command)) return null;
    const removal = record.command.startsWith("-");
    if (!removal && typeof record.key !== "string") return null;
    if (record.key !== undefined && typeof record.key !== "string") return null;
    if (record.when !== undefined && typeof record.when !== "string") return null;
    const vim = isVimEntry({ when: record.when as string | undefined });
    const key = typeof record.key !== "string" ? null : vim ? normalizeChord(record.key) : normalizeKeystroke(record.key);
    if (!removal && key === null) return null;
    entries.push({
      ...(key !== null ? { key } : {}),
      command: record.command,
      ...(typeof record.when === "string" ? { when: record.when } : {}),
      ...(record.args !== undefined ? { args: record.args } : {}),
    });
  }
  return { entries };
}

/** The last entry for `commandId` or its removal (`-commandId`), if the file has one. */
export function entryFor(entries: readonly KeybindingEntry[], commandId: string): KeybindingEntry | null {
  const removal = `-${commandId}`;
  for (let i = entries.length - 1; i >= 0; i--) {
    if (isVimEntry(entries[i])) continue;
    if (entries[i].command === commandId || entries[i].command === removal) return entries[i];
  }
  return null;
}

/** Whether the file removes `commandId`'s default key. */
export function removesDefault(entries: readonly KeybindingEntry[], commandId: string): boolean {
  const entry = entryFor(entries, commandId);
  return entry !== null && entry.command === `-${commandId}`;
}

/**
 * The key `command` has now: its file entry when there is one, else its
 * default; `null` when the file removed it or no entry gives it one.
 */
export function effectiveKey(
  command: KeyedCommand,
  entries: readonly KeybindingEntry[],
): string | null {
  const entry = entryFor(entries, command.id);
  if (entry?.command === command.id) return entry.key ?? null;
  if (entry?.command === `-${command.id}`) return null;
  return command.key ?? null;
}

/** Whether the file holds an entry for `commandId`, positive or a removal. */
export function hasEntry(entries: readonly KeybindingEntry[], commandId: string): boolean {
  return entries.some((entry) => !isVimEntry(entry) && (entry.command === commandId || entry.command === `-${commandId}`));
}

/** `entries` with every entry for `commandIds` left out: their defaults come back. */
export function withoutEntries(entries: readonly KeybindingEntry[], commandIds: readonly string[]): KeybindingEntry[] {
  const ids = new Set(commandIds.flatMap((id) => [id, `-${id}`]));
  return entries.filter((entry) => isVimEntry(entry) || !ids.has(entry.command));
}

/**
 * `entries` with `commandId` set to `key`, replacing its earlier entries.
 * `null` removes its default instead (an entry with the default key, as
 * VS Code writes one).
 */
export function withEntry(
  entries: readonly KeybindingEntry[],
  commandId: string,
  key: string | null,
  when?: string,
): KeybindingEntry[] {
  const next = withoutEntries(entries, [commandId]);
  const normalized = key === null ? null : normalizeKeystroke(key);
  next.push(
    normalized === null
      ? { command: `-${commandId}`, ...(when ? { when } : {}) }
      : { key: normalized, command: commandId, ...(when ? { when } : {}) },
  );
  return next;
}

/** The commands by their effective key, in the order they were given. */
export function groupByKey<T extends KeyedCommand>(
  commands: readonly T[],
  entries: readonly KeybindingEntry[],
): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const command of commands) {
    const key = effectiveKey(command, entries);
    if (key === null || key.length === 0) continue;
    const group = groups.get(key);
    if (group) group.push(command);
    else groups.set(key, [command]);
  }
  return groups;
}

/** The key press's command: the first of the group's commands that applies, in order. */
export function resolveKey<T extends KeyedCommand>(
  groups: ReadonlyMap<string, readonly T[]>,
  key: string,
  applies: (command: T) => boolean,
): T | null {
  const group = groups.get(key);
  if (!group) return null;
  for (const command of group) if (applies(command)) return command;
  return null;
}

/** The command ids that share a key, by command id: the conflicts a person should see. */
export function keyConflicts(
  commands: readonly { id: string; key: string | null }[],
): Map<string, string[]> {
  const byKey = new Map<string, string[]>();
  for (const command of commands) {
    if (command.key === null) continue;
    const list = byKey.get(command.key);
    if (list) list.push(command.id);
    else byKey.set(command.key, [command.id]);
  }
  const conflicts = new Map<string, string[]>();
  for (const ids of byKey.values()) {
    if (ids.length < 2) continue;
    for (const id of ids) conflicts.set(id, ids.filter((other) => other !== id));
  }
  return conflicts;
}

const MODIFIERS = new Set(["mod", "cmdorctrl", "cmd", "command", "meta", "super", "win", "ctrl", "control", "alt", "option", "opt", "shift"]);

const NAMED_KEYS = new Set([
  "plus", "minus", "space", "enter", "escape", "tab", "backspace", "delete", "insert",
  "up", "down", "left", "right", "home", "end", "pageup", "pagedown",
]);

const MODIFIER_ALIASES: Record<string, string> = {
  cmdorctrl: "mod",
  command: "cmd",
  meta: "cmd",
  super: "cmd",
  win: "cmd",
  control: "ctrl",
  option: "alt",
  opt: "alt",
};

/** A modifier's canonical name. */
function modifierName(name: string): string {
  return MODIFIER_ALIASES[name] ?? name;
}

/**
 * `keystroke` in the form the app writes it (modifiers in a fixed order,
 * lowercase), or `null` when it is not a keystroke `keymap.bind` takes.
 */
export function normalizeKeystroke(keystroke: string): string | null {
  const parts = keystroke.trim().toLowerCase().split("+").filter((part) => part.length > 0);
  if (parts.length === 0) return null;
  const rawKey = parts.pop()!;
  const modifiers = new Set<string>();
  for (const part of parts) {
    if (!MODIFIERS.has(part)) return null;
    const name = modifierName(part);
    if (name === "mod" && (modifiers.has("cmd") || modifiers.has("ctrl"))) return null;
    if ((name === "cmd" || name === "ctrl") && modifiers.has("mod")) return null;
    modifiers.add(name);
  }
  let key = rawKey;
  if (!/^f([1-9]|1[0-9]|2[0-4])$/.test(key) && !NAMED_KEYS.has(key) && !(key.length === 1 && !MODIFIERS.has(key))) {
    return null;
  }
  const order = ["mod", "cmd", "ctrl", "alt", "shift"];
  const prefix = order.filter((name) => modifiers.has(name));
  return [...prefix, key].join("+");
}

/** A chord's keystrokes, each normalized, or `null` when one is not a keystroke. */
function normalizeChord(chord: string): string | null {
  const strokes = chord.trim().split(/\s+/).map(normalizeKeystroke);
  return strokes.every((stroke) => stroke !== null) ? strokes.join(" ") : null;
}

/** Whether `keystroke` is one the app can bind. */
export function isValidKeystroke(keystroke: string): boolean {
  return normalizeKeystroke(keystroke) !== null;
}

/** A key event as the settings' recorder names it; `null` for a bare modifier or a key it cannot name. */
export interface RecordedKeyEvent {
  key: string;
  modifiers: { shift: boolean; control: boolean; alt: boolean; platform: boolean; altGraph: boolean };
}

const EVENT_KEYS: Record<string, string> = {
  Enter: "enter",
  Escape: "escape",
  Tab: "tab",
  Backspace: "backspace",
  Delete: "delete",
  Insert: "insert",
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
  Home: "home",
  End: "end",
  PageUp: "pageup",
  PageDown: "pagedown",
  " ": "space",
};

const EVENT_SHIFTED: Record<string, string> = {
  "+": "plus",
  "?": "/",
  ":": ";",
  "{": "[",
  "}": "]",
  "|": "\\",
  '"': "'",
  "<": ",",
  ">": ".",
  "~": "`",
  "!": "1",
  "@": "2",
  "#": "3",
  "$": "4",
  "%": "5",
  "^": "6",
  "&": "7",
  "*": "8",
  "(": "9",
  ")": "0",
  _: "minus",
};

const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock", "AltGraph"]);

/**
 * The keystroke a recording key event is, with the primary platform modifier
 * written as `mod` so a shortcut recorded on one platform keeps working on
 * the others; `null` while only a modifier is held, or for Escape (which
 * cancels recording).
 */
export function keystrokeFromEvent(event: RecordedKeyEvent, os: "macos" | "windows" | "linux" | "web" | "ios" | "android"): string | null {
  const { key, modifiers } = event;
  if (MODIFIER_KEYS.has(key)) return null;
  if (key === "Escape") return null;
  let base: string | null = null;
  let shifted = modifiers.shift;
  if (EVENT_KEYS[key] !== undefined) {
    base = EVENT_KEYS[key];
    shifted = modifiers.shift;
  } else if (key.length === 1) {
    const lower = key.toLowerCase();
    const shiftedKey = EVENT_SHIFTED[key];
    if (shiftedKey !== undefined) {
      base = shiftedKey;
      shifted = true;
    } else if (/[a-z0-9]/.test(lower)) {
      base = lower;
    } else if (!MODIFIERS.has(lower)) {
      base = lower;
    }
  }
  if (base === null) return null;
  const parts: string[] = [];
  const apple = os === "macos" || os === "ios";
  if (apple ? modifiers.platform : modifiers.control) parts.push("mod");
  else {
    if (modifiers.platform) parts.push("cmd");
    if (modifiers.control) parts.push("ctrl");
  }
  if (modifiers.alt) parts.push("alt");
  if (shifted) parts.push("shift");
  parts.push(base);
  return normalizeKeystroke(parts.join("+"));
}

/** The entries as JSON text, as keybindings.json holds them. */
export function keybindingsText(entries: readonly KeybindingEntry[]): string {
  return JSON.stringify(entries, null, 2) + "\n";
}
