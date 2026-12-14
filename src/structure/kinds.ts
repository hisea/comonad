// What each kind of definition looks like and is called.

import type { IconName } from "../app/iconNames";

const KINDS: Readonly<Record<string, { icon: IconName; group: string }>> = {
  module: { icon: "package", group: "Modules" },
  class: { icon: "box", group: "Classes" },
  struct: { icon: "braces", group: "Structs" },
  enum: { icon: "list", group: "Enums" },
  interface: { icon: "component", group: "Interfaces" },
  trait: { icon: "component", group: "Traits" },
  impl: { icon: "workflow", group: "Implementations" },
  type: { icon: "type", group: "Types" },
  function: { icon: "square-function", group: "Functions" },
  method: { icon: "square-function", group: "Methods" },
  macro: { icon: "square-function", group: "Macros" },
  constant: { icon: "hash", group: "Constants" },
  variable: { icon: "variable", group: "Variables" },
  field: { icon: "tag", group: "Fields" },
  heading: { icon: "heading", group: "Headings" },
  selector: { icon: "hash", group: "Selectors" },
  element: { icon: "code-xml", group: "Elements" },
  key: { icon: "braces", group: "Keys" },
};

export function kindIcon(kind: string): IconName {
  return KINDS[kind]?.icon ?? "tag";
}

/** The heading Go to Symbol puts over `kind`'s definitions. */
export function kindGroup(kind: string): string {
  return KINDS[kind]?.group ?? "Symbols";
}

/** The mark a code file's outline under Links puts before a definition; none for a part of one. */
export function kindLetter(kind: string): { letter: string; class: string } {
  const group = KINDS[kind]?.group;
  if (group === "Functions" || group === "Methods" || group === "Macros") return { letter: "fn", class: "text-sky-700 dark:text-sky-300" };
  if (group === "Constants" || group === "Variables") return { letter: "c", class: "text-change-modified" };
  if (["Classes", "Structs", "Enums", "Interfaces", "Traits", "Types"].includes(group ?? "")) return { letter: "T", class: "text-primary" };
  return { letter: "", class: "" };
}
