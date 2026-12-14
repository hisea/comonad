// What a note is called in a vault: its file name without the Markdown suffix,
// as Obsidian shows it. The full name stays in tooltips and in Reveal.

import path from "path";
import { Vault } from "comonad-native";

const NOTE = /\.(md|markdown)$/i;

const vaults = new Map<string, boolean>();

/** Whether the folder `root` is in a vault. Asked once a folder. */
export function isVaultFolder(root: string | null): boolean {
  if (!root) return false;
  let known = vaults.get(root);
  if (known === undefined) {
    try {
      known = Vault.locate(path.join(root, "note.md"), root).vault;
    } catch {
      known = false;
    }
    vaults.set(root, known);
  }
  return known;
}

/** `name`, a file of the folder `root`, as it is shown. */
export function shownName(root: string | null, name: string): string {
  return NOTE.test(name) && isVaultFolder(root) ? name.replace(NOTE, "") : name;
}
