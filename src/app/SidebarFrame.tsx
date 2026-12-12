// The one right sidebar: an icon strip on its top edge chooses the view, and
// choosing the open view's icon again closes it. The panels themselves are
// drawn by the app; the strip and the view registry are shared with the
// toolbar, the palette and the keys.

import { Text, View } from "nsh";
import type { JSX } from "nsh/jsx-runtime";
import { IconButton } from "./IconButton";
import { activeThemeId } from "./settings";
import { SIDEBAR_VIEWS, type SidebarView } from "./sidebar";

export function SidebarViewIcon(props: {
  view: SidebarView;
  current: SidebarView | null;
  onChoose: (view: SidebarView) => void;
}) {
  const def = () => SIDEBAR_VIEWS.find((entry) => entry.id === props.view)!;
  return (
    <IconButton
      testID={`sidebar-view:${props.view}`}
      name={def().icon}
      label={def().title}
      shortcut={def().key}
      pressed={props.current === props.view}
      onPress={() => props.onChoose(props.view)}
    />
  );
}

/** The sidebar's frame and icon strip. `children` is the open view's panel. */
export function Sidebar(props: {
  view: SidebarView;
  onView: (view: SidebarView | null) => void;
  children?: JSX.Element;
}) {
  const views = () => SIDEBAR_VIEWS.filter((view) => view.available());
  return (
    <View
      testID="sidebar"
      class={`flex-1 ${activeThemeId() === "night" ? "bg-sidebar/85" : "bg-sidebar"}`}
    >
      <View testID="sidebar-strip" class="h-9 flex-row items-center gap-0.5 border-b border-border px-2">
        <Each of={views()}>
          {(view) => <SidebarViewIcon view={view().id} current={props.view} onChoose={(next) => props.onView(next)} />}
        </Each>
        <View class="flex-1" />
        <IconButton
          testID="sidebar-close"
          name="x"
          label="Close sidebar"
          shortcut="mod+alt+b"
          onPress={() => props.onView(null)}
        />
      </View>
      {props.children}
    </View>
  );
}
