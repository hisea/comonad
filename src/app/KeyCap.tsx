// A key as the screen mocks draw it: small monospaced text in a thin box.

import { Text, View } from "nsh";

export function KeyCap(props: { label: string; testID?: string; filled?: boolean }) {
  return (
    <View testID={props.testID} class={`flex-none rounded border border-border px-[5px] py-px ${props.filled ? "bg-sidebar" : ""}`}>
      <Text class="font-mono text-[11px] leading-[14px] text-muted-foreground">{props.label}</Text>
    </View>
  );
}
