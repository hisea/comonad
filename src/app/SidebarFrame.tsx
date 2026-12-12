// The one right sidebar: a panel at a time, with the view chosen by the
// toolbar, the palette or a key. The panel's first row is its own title (see
// `SidebarTitle`); the toolbar already draws the view icons, so the sidebar
// has no second switcher.

import { View } from "nsh";
import type { JSX } from "nsh/jsx-runtime";
import { activeThemeId } from "./settings";

/** The sidebar's frame. `children` is the open view's panel. */
export function Sidebar(props: { children?: JSX.Element }) {
  return (
    <View
      testID="sidebar"
      class={`flex-1 ${activeThemeId() === "night" ? "bg-sidebar/85" : "bg-sidebar"}`}
    >
      {props.children}
    </View>
  );
}
