// What vim says about an editor: the mode, unfinished keys and place in the
// file's header, and the command, search or message line under the editor.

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

/** The mode in the file's header: a chip, then the keys of an unfinished command and the caret's place. */
export function VimMode(props: { status: VimStatus; place: string }) {
  return (
    <View testID="vim-status" class="flex-none flex-row items-center gap-2 pr-1">
      <View class="rounded border border-border px-1.5 py-px">
        <Text testID="vim-mode" class={`${TEXT} font-semibold text-foreground`}>
          {MODES[props.status.mode]}
        </Text>
      </View>
      <If when={props.status.pending !== ""}>
        <Text testID="vim-pending" class={`${TEXT} text-muted-foreground`}>
          {props.status.pending}
        </Text>
      </If>
      <Text testID="vim-place" class={`${TEXT} tabular-nums text-muted-foreground`}>
        {props.place}
      </Text>
    </View>
  );
}

/** Under an editor with a header: the command, search or message, only while there is one. */
export function VimCommandLine(props: { status: VimStatus }) {
  return (
    <If when={props.status.line !== null || props.status.message !== ""}>
      <View class="h-6 flex-row items-center border-t border-border px-3">
        <If
          when={props.status.line !== null}
          else={
            <Text testID="vim-message" class={`${TEXT} line-clamp-1 ${props.status.error ? "text-destructive" : "text-muted-foreground"}`}>
              {props.status.message}
            </Text>
          }
        >
          <Text testID="vim-line" class={`${TEXT} line-clamp-1 text-foreground`}>
            {`${props.status.line}▏`}
          </Text>
        </If>
      </View>
    </If>
  );
}

/** For a view without that header, the diff: mode, message and unfinished keys on one line. */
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
