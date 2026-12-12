// The draggable edge between the tree or the sidebar and the text. A pan
// moves it; a double press puts its width back to the default. The width is
// clamped and kept by the window's layout.

import { PanResponder, View } from "nsh";

/** How long two presses may be apart and still count as a double press, in milliseconds. */
const DOUBLE_PRESS_MS = 500;

export function ResizeHandle(props: {
  testID: string;
  /** The tree grows with a rightward drag; the sidebar grows with a leftward one. */
  side: "tree" | "sidebar";
  /** The width now, when the drag begins. */
  start: () => number;
  /** What a double press puts the width back to. */
  reset: number;
  min: number;
  max: number;
  onWidth: (width: number) => void;
}) {
  let from = 0;
  let dragged = false;
  let lastPress = 0;
  const responder = PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: () => {
      from = props.start();
      dragged = false;
    },
    onPanResponderMove: (_e, gesture) => {
      const delta = props.side === "tree" ? gesture.dx : -gesture.dx;
      if (delta !== 0) dragged = true;
      props.onWidth(Math.max(props.min, Math.min(props.max, Math.round(from + delta))));
    },
    onPanResponderTerminationRequest: () => false,
  });
  return (
    <View
      testID={props.testID}
      // Over the pane's border, not beside the pane: it takes no room, and
      // being clear, only the 1 px line shows between the pane and the text.
      class={`absolute top-0 bottom-0 w-2 cursor-col-resize ${props.side === "tree" ? "-right-1" : "-left-1"}`}
      onPress={(e) => {
        // A press that moved was a drag, not a double press.
        if (dragged) {
          dragged = false;
          return;
        }
        const now = Date.now();
        if (e.clickCount === 2 || now - lastPress <= DOUBLE_PRESS_MS) {
          lastPress = 0;
          props.onWidth(props.reset);
        } else {
          lastPress = now;
        }
      }}
      {...responder.panHandlers}
    />
  );
}
