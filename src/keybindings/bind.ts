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
import { editorHasFocus } from "../editor/target";
import { groupByKey, type KeybindingEntry } from "./model";
import { keybindings } from "./store";

/** Whether the code view's keys should be live: its editor has the focus and no overlay has taken over. */
export function editorKeysActive(): boolean {
  return (
    editorHasFocus() &&
    !settingsOpen() &&
    paletteRequest() === null &&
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
): Map<string, AppCommand[]> {
  const order = new Map<string, number>();
  list.forEach((command, i) => order.set(command.id, i));
  const eligible = list.filter(
    (command) => (command.scope !== "editor" || editorActive) && applies(command),
  );
  const groups = groupByKey(eligible, entries);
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
 * Binds every key to the first command of its group that applies now; returns
 * the unbind functions. Called in an effect, so command registrations, the
 * keybindings file and the editor's focus rebind it.
 */
export function bindAppKeys(): () => void {
  const groups = bindingsFor(
    commands.unique(),
    keybindings(),
    editorKeysActive(),
    (command) => command.when?.() ?? true,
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
              if (commands.runCommand(command)) return;
            }
          },
          options,
        ),
      );
    } catch (e) {
      console.warn("keybindings", key, e);
    }
  }
  return () => {
    for (const unbind of unbinds) unbind();
  };
}
