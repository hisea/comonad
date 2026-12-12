// Binds the commands to their keys: the default key of each command, the
// user's keybindings.json over it, and only while an editor has the focus,
// the editor's own keys. One key is bound once, with the commands that share
// it in the order that should win; a press looks its key up in a Map, so even
// hundreds of bindings resolve in well under a millisecond.

import { keymap } from "nsh";
import { aboutOpen } from "../app/AboutView";
import { commands, type AppCommand } from "../app/commands";
import { licensesOpen } from "../app/LicensesView";
import { paletteRequest } from "../app/palette";
import { settingsOpen } from "../app/settings";
import { codeViewKeymap } from "../editor/baseKeymap";
import { editorHasFocus, editorTarget } from "../editor/target";
import { effectiveKey, groupByKey, type KeybindingEntry } from "./model";
import { keybindings } from "./store";
import { reservedKeys } from "./reserved";

/** Whether the code view's keys should be live in `scope`: its editor has the focus and no overlay has taken over. */
export function editorKeysActive(scope: string): boolean {
  return (
    editorTarget(scope)?.active() === true &&
    editorHasFocus(scope) &&
    !settingsOpen() &&
    !licensesOpen() &&
    !aboutOpen()
  );
}

/**
 * The commands a press of each key can run, best first. Editor commands come
 * first while the editor has the focus; otherwise they are left out. The last
 * registered command wins a tie, as the newest `keymap.bind` would.
 */
export function bindingsFor(
  list: readonly AppCommand[],
  entries: readonly KeybindingEntry[],
  editorActive: boolean,
  applies: (command: AppCommand) => boolean = () => true,
  codeKeymap: "vscode" | "vim" = "vscode",
  reserved: ReadonlySet<string> = new Set(),
): Map<string, AppCommand[]> {
  const order = new Map<string, number>();
  list.forEach((command, i) => order.set(command.id, i));
  const eligible = list.filter((command) => {
    if (command.scope === "editor") {
      // The editor's own keys are live only while its code view has the
      // focus. The app binds them too (over nsh's Editor), so a removed or
      // re-keyed shortcut takes its default key with it; a command that does
      // not apply now still consumes its key instead of falling through.
      return editorActive && codeKeymap === "vscode";
    }
    return applies(command);
  });
  const groups = groupByKey(eligible, entries);
  for (const key of reserved) groups.delete(key);
  for (const group of groups.values()) {
    group.sort((a, b) => {
      const editorA = a.scope === "editor" ? 1 : 0;
      const editorB = b.scope === "editor" ? 1 : 0;
      if (editorA !== editorB) return editorB - editorA;
      return (order.get(b.id) ?? 0) - (order.get(a.id) ?? 0);
    });
  }
  return groups;
}

/**
 * The editor default keys that no command binds now: a shortcut the user
 * removed or moved leaves the Editor's own binding behind it, so the app
 * consumes that key while the editor has the focus.
 */
export function suppressedEditorKeys(
  list: readonly AppCommand[],
  entries: readonly KeybindingEntry[],
  bound: ReadonlySet<string>,
): Set<string> {
  const suppressed = new Set<string>();
  for (const command of list) {
    if (command.scope !== "editor") continue;
    const fallback = command.key ?? null;
    if (fallback === null) continue;
    if (effectiveKey(command, entries) === fallback) continue;
    if (bound.has(fallback)) continue;
    suppressed.add(fallback);
  }
  return suppressed;
}

/**
 * What a binding pass of `scope` depends on: the commands, their effective
 * keys, whether each applies, the editor's focus and the code view's keymap.
 * Unchanged, the existing bindings stay, so a find bar's own keys are not
 * shadowed by a rebind it caused.
 */
export function bindingsSignature(scope: string, focused = false): string {
  const active = editorKeysActive(scope);
  const map = codeViewKeymap();
  const entries = keybindings();
  const list = commands.unique(scope);
  const parts: string[] = [scope, `${commands.generation()}`, focused ? "1" : "0", active ? "1" : "0", map, ...[...reservedKeys()].sort()];
  for (const command of list) {
    parts.push(`${command.id}\u0000${effectiveKey(command, entries) ?? ""}\u0000${command.when?.() ?? true ? "1" : "0"}`);
  }
  const groups = bindingsFor(
    list,
    entries,
    active,
    (command) => command.when?.() ?? true,
    map,
    reservedKeys(),
  );
  for (const key of suppressedEditorKeys(list, entries, new Set(groups.keys()))) {
    if (!reservedKeys().has(key)) parts.push(`\u0002${key}`);
  }
  return parts.join("\u0001");
}

/**
 * Binds every key of `scope` to the first command of its group that applies
 * now; returns the unbind functions. Called in an effect, so command
 * registrations, the keybindings file and the editor's focus rebind it.
 */
export function bindAppKeys(scope: string): () => void {
  const entries = keybindings();
  const reserved = reservedKeys();
  const active = editorKeysActive(scope);
  const list = commands.unique(scope);
  const groups = bindingsFor(
    list,
    entries,
    active,
    (command) => command.when?.() ?? true,
    codeViewKeymap(),
    reserved,
  );
  const unbinds: (() => void)[] = [];
  for (const [key, group] of groups) {
    const first = group[0];
    if (!first) continue;
    const options = first.keyOptions ?? {};
    try {
      unbinds.push(
        keymap.bind(
          key,
          () => {
            for (const command of group) {
              // A stale binding, or one made before an overlay opened: an
              // editor command never reaches the file from outside the editor.
              if (command.scope === "editor" && (!editorKeysActive(scope) || paletteRequest() !== null)) continue;
              if (commands.runCommand(command, scope)) return;
            }
          },
          options,
        ),
      );
    } catch (e) {
      console.warn("keybindings", key, e);
    }
  }
  // A shortcut the user removed or moved must not leave the Editor's own
  // default behind it; consuming the key does that.
  if (active) {
    for (const key of suppressedEditorKeys(list, entries, new Set(groups.keys()))) {
      if (reserved.has(key)) continue;
      try {
        unbinds.push(keymap.bind(key, () => {}, { overFocused: true }));
      } catch (e) {
        console.warn("keybindings", key, e);
      }
    }
  }
  return () => {
    for (const unbind of unbinds) unbind();
  };
}
