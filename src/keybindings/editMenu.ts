// The Edit menu's standard items: Undo, Redo, Cut, Copy, Paste and Select All.
//
// They are the platform's role items wherever that works: a role is sent to
// whatever has the keyboard, so a text field edits its own text, and selected
// text in a preview is copied. An Edit menu without them leaves a Mac with no
// Cmd+C or Cmd+V there: the key rings the alert sound and nothing is copied
// (nsh replaces its own Edit menu with the app's). An nsh `Editor` with the
// keyboard is the exception: a role goes to its hidden text view, not to its
// selection (docs/nsh-issues/editor-menu-roles.md), so the app offers items of
// its own there.

import type { MenuRole } from "nsh/desktop";

/** The commands a role item stands for, in menu order; `null` is a separator. */
const STANDARD: readonly ([command: string, role: MenuRole] | null)[] = [
  ["edit.undo", "undo"],
  ["edit.redo", "redo"],
  null,
  ["editor.cut", "cut"],
  ["editor.copy", "copy"],
  ["editor.paste", "paste"],
  ["editor.selectAll", "selectAll"],
];

/**
 * The Edit menu: the standard items, then `commands`' own items without the
 * ones those stand for. `own` gives the app's item for a standard one's command
 * where an editor needs it, else the role item is used.
 */
export function editMenu<C extends { id: string; category: string }, I>(
  commands: readonly C[],
  item: (command: C) => I,
  own: (id: string) => I | undefined,
): (I | { role: MenuRole } | { type: "separator" })[] {
  const standard = STANDARD.map((entry) => {
    if (entry === null) return { type: "separator" as const };
    return own(entry[0]) ?? { role: entry[1] };
  });
  const replaced = new Set(STANDARD.map((entry) => entry?.[0]));
  const of = (category: string) =>
    commands.filter((command) => command.category === category && !replaced.has(command.id)).map(item);
  const edit = of("Edit");
  const selection = of("Selection");
  return [
    ...standard,
    ...(edit.length > 0 ? [{ type: "separator" as const }, ...edit] : []),
    ...(selection.length > 0 ? [{ type: "separator" as const }, ...selection] : []),
  ];
}
