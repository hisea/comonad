// keybindings.json, beside settings.json in the app's data directory: read
// once at start, followed while the app runs, and written when the user
// changes a shortcut. An unreadable or invalid file leaves every default in
// place with a quiet notice, and is not overwritten until the user changes a
// shortcut.

import { effect, signal, untracked } from "nsh";
import fs from "fs/promises";
import path from "path";
import { storeDir } from "../app/folder";
import { openFile } from "../files/openFile";
import { createSettingsWriter } from "../app/settingsWriter";
import {
  hasEntry,
  isVimEntry,
  keybindingsText,
  type KeybindingEntry,
  parseKeybindings,
  withEntry,
  withoutEntries,
} from "./model";

/** The current entries (reactive). */
const entries = signal<readonly KeybindingEntry[]>([]);

/** A quiet notice about the keybindings file, cleared when the user changes a shortcut. */
export const keybindingsNotice = signal<string | null>(null);

/** The notice an invalid file leaves until the next change. */
export const INVALID_KEYBINDINGS_NOTICE = "Could not read keybindings.json; using the default keys.";

/** The keybindings in use (reactive). */
export function keybindings(): readonly KeybindingEntry[] {
  return entries();
}

/** Where keybindings.json is: beside settings.json. */
export function keybindingsFile(): string | null {
  const dir = storeDir();
  return dir === null ? null : path.join(path.dirname(dir), "keybindings.json");
}

/** The file's text to start from when it does not exist yet. */
export function defaultKeybindingsText(): string {
  return keybindingsText([]);
}

let loaded = false;
let appliedText: string | null = null;

/** Shows `text` as the entries; an invalid file leaves the defaults. */
function applyText(text: string): void {
  const parsed = parseKeybindings(text);
  if (parsed === null) {
    entries.set([]);
    keybindingsNotice.set(INVALID_KEYBINDINGS_NOTICE);
    return;
  }
  entries.set(parsed.entries);
  keybindingsNotice.set(null);
}

/** Reads keybindings.json once. A missing file leaves the defaults. */
export async function loadKeybindings(): Promise<void> {
  if (loaded) return;
  loaded = true;
  const file = keybindingsFile();
  if (file === null) return;
  watchKeybindingsFile();
  let text: string;
  try {
    text = await fs.readFile(file, "utf8");
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code !== "ENOENT") keybindingsNotice.set(INVALID_KEYBINDINGS_NOTICE);
    return;
  }
  appliedText = text;
  applyText(text);
}

let watching = false;
let watchTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * Follows keybindings.json while the app runs: a hand edit reloads the keys,
 * a file that no longer parses shows the notice until a shortcut changes.
 */
export function watchKeybindingsFile(): void {
  if (watching) return;
  const file = keybindingsFile();
  if (file === null) return;
  watching = true;
  const watched = openFile(file);
  effect(() => {
    const text = watched.text();
    if (text === null || text === appliedText) return;
    clearTimeout(watchTimer);
    const apply = async () => {
      watchTimer = undefined;
      if (writer.busy(file)) {
        watchTimer = setTimeout(apply, 120);
        return;
      }
      let now: string;
      try {
        now = await fs.readFile(file, "utf8");
      } catch {
        return;
      }
      if (now === appliedText) return;
      if (writer.busy(file)) {
        watchTimer = setTimeout(apply, 120);
        return;
      }
      appliedText = now;
      applyText(now);
    };
    watchTimer = setTimeout(apply, 120);
  });
}

const writer = createSettingsWriter({
  fs,
  temporary: (file) => `${file}.${crypto.randomUUID()}.tmp`,
  onSaved: (text) => {
    appliedText = text;
    keybindingsNotice.set(null);
  },
  onError: (e) => console.warn("keybindings", e),
});

/** Queues `next` as the file's newest content. */
function write(next: readonly KeybindingEntry[]): void {
  const file = keybindingsFile();
  if (file === null) return;
  writer.write(file, keybindingsText(next));
}

/** Shows `next` as the entries now, and writes them unless this is a preview. */
function change(next: readonly KeybindingEntry[], persist = true): void {
  entries.set(next);
  if (!persist) return;
  keybindingsNotice.set(null);
  write(next);
}

/** Gives `commandId` the key `key`; `null` removes its default. */
export function setKeybinding(commandId: string, key: string | null, when?: string): void {
  change(withEntry(untracked(entries), commandId, key, when));
}

/** Removes the user's entries for `commandId`, so its default comes back. */
export function resetKeybinding(commandId: string): void {
  change(withoutEntries(untracked(entries), [commandId]));
}

/** Whether the file changes `commandId` away from its default. */
export function isKeybindingModified(commandId: string): boolean {
  return hasEntry(entries(), commandId);
}

/** Whether the user changed any shortcut. A vim mapping is not one. */
export function hasKeybindingChanges(): boolean {
  return entries().some((entry) => !isVimEntry(entry));
}

/** Removes every user shortcut, putting every default key back; vim mappings stay. */
export function resetAllKeybindings(): void {
  change(untracked(entries).filter(isVimEntry));
}
