// Vim's status line under an editor: the mode, the keys of a command not
// complete yet, and the command, search or message line.

import { Text, View } from "nsh";
import type { VimStatus } from "./host";

const MODES: Record<VimStatus["mode"], string> = {
  normal: "NORMAL",
  insert: "INSERT",
  replace: "REPLACE",
  visual: "VISUAL",
  vline: "VISUAL LINE",
  vblock: "VISUAL BLOCK",
  operator: "OPERATOR",
  command: "COMMAND",
};

const TEXT = "text-(length:--text-xs) leading-[1.3333] font-mono";

export function VimStatusLine(props: { status: VimStatus }) {
  return (
    <View testID="vim-status" class="h-6 flex-row items-center gap-3 border-t border-border px-3">
      <Text testID="vim-mode" class={`${TEXT} font-semibold text-foreground`}>
        {MODES[props.status.mode]}
      </Text>
      <View class="flex-1 min-w-0">
        <If when={props.status.line !== null}>
          <Text testID="vim-line" class={`${TEXT} line-clamp-1 text-foreground`}>
            {`${props.status.line}▏`}
          </Text>
        </If>
        <If when={props.status.line === null && props.status.message !== ""}>
          <Text testID="vim-message" class={`${TEXT} line-clamp-1 ${props.status.error ? "text-destructive" : "text-muted-foreground"}`}>
            {props.status.message}
          </Text>
        </If>
      </View>
      <If when={props.status.pending !== ""}>
        <Text testID="vim-pending" class={`${TEXT} text-muted-foreground`}>
          {props.status.pending}
        </Text>
      </If>
    </View>
  );
}
