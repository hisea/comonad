// The user's vim mappings: entries of keybindings.json whose `when` names
// `vim.mode`. The key may be a chord ("j k"); the command is `vim.escape`,
// `vim.remap` (with `args.keys`, typed as vim writes them) or a command of the
// app. Pure, so it can be tested without an app.

import { isVimEntry, type KeybindingEntry } from "../keybindings/model";
import { parseKeys } from "./keys";

export type MappingAction = { keys: string[] } | { command: string };

export interface VimMapping {
  strokes: string[];
  when: string;
  action: MappingAction;
}

const TERM = /^\(?\s*vim\.mode\s*(==|!=)\s*'?([a-z_ ]+?)'?\s*\)?$/i;

/** Whether `when` holds in `mode`. Terms about anything else are taken to hold. */
export function holdsIn(when: string, mode: string): boolean {
  const family = mode === "vline" || mode === "vblock" ? "visual" : mode;
  return when.split("||").some((any) =>
    any.split("&&").every((term) => {
      const match = TERM.exec(term.trim());
      if (!match) return true;
      const wanted = match[2].toLowerCase();
      const same = wanted === family || wanted === mode;
      return match[1] === "==" ? same : !same;
    }),
  );
}

/** The mappings among `entries`, the last written first. */
export function vimMappings(entries: readonly KeybindingEntry[]): VimMapping[] {
  const out: VimMapping[] = [];
  for (let i = entries.length - 1; i >= 0; i--) {
    const { key, command, when, args } = entries[i];
    if (!isVimEntry(entries[i]) || key === undefined || when === undefined) continue;
    let action: MappingAction;
    if (command === "vim.escape") action = { keys: ["<Esc>"] };
    else if (command === "vim.remap") {
      const keys = (args as { keys?: unknown } | undefined)?.keys;
      if (typeof keys !== "string" || keys === "") continue;
      action = { keys: parseKeys(keys) };
    } else action = { command };
    out.push({ strokes: key.split(" "), when, action });
  }
  return out;
}

/** How `pressed` stands against the mappings of `mode`: one it is, and whether it may become a longer one. */
export function matchMapping(
  mappings: readonly VimMapping[],
  pressed: readonly string[],
  mode: string,
): { exact: VimMapping | null; longer: boolean } {
  let exact: VimMapping | null = null;
  let longer = false;
  for (const mapping of mappings) {
    if (mapping.strokes.length < pressed.length || !holdsIn(mapping.when, mode)) continue;
    if (pressed.some((stroke, i) => mapping.strokes[i] !== stroke)) continue;
    if (mapping.strokes.length > pressed.length) longer = true;
    else exact ??= mapping;
  }
  return { exact, longer };
}
