// A square step button: a Lucide plus or minus in its centre. A "+" drawn as
// text sits where the font's metrics put it, which is not the middle.

import { Button } from "nsh/base";
import { Icon, iconSize } from "./Icon";

export function StepButton(props: {
  testID: string;
  label: string;
  icon: "plus" | "minus";
  onPress: () => void;
}) {
  return (
    <Button
      testID={props.testID}
      accessibilityLabel={props.label}
      onPress={props.onPress}
      class="h-7 w-7 items-center justify-center rounded-sm border border-border hover:bg-accent"
    >
      <Icon testID={`${props.testID}:icon`} name={props.icon} tone="foreground" size={Math.round(iconSize() * 0.875)} />
    </Button>
  );
}
