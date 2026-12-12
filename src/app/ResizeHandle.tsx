// The draggable edge between the tree or the sidebar and the text. A pan
// moves it; the width is clamped and kept by the window's layout.

import { PanResponder, View } from "nsh";

export function ResizeHandle(props: {
  testID: string;
  /** The tree grows with a rightward drag; the sidebar grows with a leftward one. */
  side: "tree" | "sidebar";
  /** The width now, when the drag begins. */
  start: () => number;
  min: number;
  max: number;
  onWidth: (width: number) => void;
}) {
  let from = 0;
  const responder = PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: () => {
      from = props.start();
    },
    onPanResponderMove: (_e, gesture) => {
      const delta = props.side === "tree" ? gesture.dx : -gesture.dx;
      props.onWidth(Math.max(props.min, Math.min(props.max, Math.round(from + delta))));
    },
    onPanResponderTerminationRequest: () => false,
  });
  return <View testID={props.testID} class="w-1 cursor-col-resize hover:bg-accent" {...responder.panHandlers} />;
}
