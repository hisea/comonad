// The head of every right-sidebar panel: the view's name, an optional count
// badge and the button that closes the sidebar. The toolbar's view icons
// switch and toggle the sidebar, so a panel has no switcher of its own; its
// first row is only its title.

import { Text, View } from "nsh";
import { IconButton } from "./IconButton";

export function SidebarTitle(props: {
  /** The view's name, as `sidebar.ts` names it. */
  title: string;
  /** A count next to the title; `null`, `undefined` or empty shows none. */
  badge?: number | string | null;
  /** The count's test id, kept from before the row was shared. */
  badgeTestID?: string;
  /** The row's test id: each panel keeps the one its tests know. */
  testID?: string;
  /** What the close button does: the window closes the sidebar. */
  onClose: () => void;
}) {
  const badge = () => (props.badge === null || props.badge === undefined || props.badge === "" ? null : props.badge);
  return (
    <View
      testID={props.testID ?? "sidebar-title"}
      class="h-9 flex-row items-center gap-1.5 border-b border-border px-3"
    >
      <Text
        testID="sidebar-title-label"
        class="flex-none line-clamp-1 text-(length:--text-sm) leading-[1.4286] font-medium text-foreground"
      >
        {props.title}
      </Text>
      <If when={badge() !== null}>
        <View class="h-4 flex-none items-center justify-center rounded-full bg-muted px-1.5">
          <Text
            testID={props.badgeTestID}
            class="text-[10px] leading-[1] font-semibold tabular-nums text-muted-foreground"
          >
            {`${badge()}`}
          </Text>
        </View>
      </If>
      <View class="flex-1" />
      <IconButton
        testID="sidebar-close"
        name="x"
        label="Close sidebar"
        shortcut="mod+alt+b"
        onPress={props.onClose}
      />
    </View>
  );
}
