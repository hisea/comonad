// The right sidebar's views: one at a time, chosen by the toolbar, the
// palette or a key. The registry is the one place a later view (Outline, when
// tree-sitter parses the folder) is added; the toolbar, the keys and the
// panel switch all read it.

import type { IconName } from "./iconNames";

export type SidebarView = "changes" | "search" | "outline" | "backlinks" | "annotations";

export interface SidebarViewDef {
  id: SidebarView;
  /** Its name, its tooltip and its accessibility label. */
  title: string;
  icon: IconName;
  /** The command that opens it, as the command registry names it. */
  commandId: string;
  /** The toolbar button's test id. */
  toggleTestID: string;
  /** The key that opens it, as keymap names it; none for a view without one. */
  key?: string;
  /** Whether the toolbar has a button for it. */
  toolbar: boolean;
  /** Whether the view exists yet; a view a later task adds is listed but not shown. */
  available: () => boolean;
}

/** Every sidebar view, in the order the toolbar shows them. */
export const SIDEBAR_VIEWS: readonly SidebarViewDef[] = [
  { id: "changes", title: "Changes", icon: "file-diff", commandId: "changes.show", toggleTestID: "toggle-changes", key: "mod+shift+g", toolbar: true, available: () => true },
  { id: "search", title: "Search", icon: "search", commandId: "search.files", toggleTestID: "toggle-search", key: "mod+shift+f", toolbar: true, available: () => true },
  { id: "outline", title: "Outline", icon: "list-tree", commandId: "outline.show", toggleTestID: "toggle-outline", toolbar: false, available: () => true },
  { id: "backlinks", title: "Links", icon: "link", commandId: "backlinks.show", toggleTestID: "toggle-backlinks", key: "mod+shift+l", toolbar: true, available: () => true },
  { id: "annotations", title: "Annotations", icon: "message-square", commandId: "annotations.show", toggleTestID: "toggle-annotations", key: "mod+shift+a", toolbar: true, available: () => true },
];

export function sidebarView(id: string): SidebarViewDef | undefined {
  return SIDEBAR_VIEWS.find((view) => view.id === id);
}

export function isSidebarView(value: unknown): value is SidebarView {
  return typeof value === "string" && SIDEBAR_VIEWS.some((view) => view.id === value);
}
