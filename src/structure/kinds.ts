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
