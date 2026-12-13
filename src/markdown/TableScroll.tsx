// A table of rendered Markdown in a box of its own: as wide as the column, its
// wider tables scrolling sideways with the app's bar.

import { Scroll, View, type JSX } from "nsh";
import { themedScrollbar } from "../app/scrollbars";

export function TableScroll(props: { testID: string; children: JSX.Element }) {
  return (
    <Scroll horizontal testID={props.testID} scrollbar={themedScrollbar()}>
      {/* The bar is drawn over the bottom of the box: the last row stays clear of it. */}
      <View class="min-w-full pb-2">{props.children}</View>
    </Scroll>
  );
}
