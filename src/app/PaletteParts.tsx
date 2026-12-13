// The pieces the palette and the branch picker share, as the screen mocks
// draw them: a rounded card over a dimmed window, quiet section headings and
// a footer of key hints.

import { Text, View } from "nsh";
import { KeyCap } from "./KeyCap";

/** The card's look; the caller sets its width and place. */
export const CARD_CLASS = "overflow-hidden rounded-xl border border-input bg-popover shadow-lg";

/** A list row: full width, the selected one filled. */
export const PALETTE_ROW_CLASS =
  "w-full flex-row items-center gap-2.5 px-3.5 text-left hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

/** A heading over a group of rows, with an optional hint at its right. */
export function SectionCaption(props: { title: string; hint?: string }) {
  return (
    <View class="flex-row items-center gap-2 px-3.5 pt-2.5 pb-1">
      <Text class="flex-1 line-clamp-1 text-(length:--text-xs) leading-[1.3333] font-medium text-muted-foreground">{props.title}</Text>
      <If when={props.hint}>
        <Text class="flex-none text-(length:--text-xs) leading-[1.3333] font-medium text-muted-foreground">{props.hint}</Text>
      </If>
    </View>
  );
}

/** A key and what it does, as the footer lists them. */
export interface KeyHint {
  key: string;
  label: string;
}

/** The card's last row: key hints at the left and a quiet note at the right. */
export function PaletteFooter(props: { hints: readonly KeyHint[]; note?: string; testID?: string; noteTestID?: string }) {
  return (
    <View testID={props.testID} class="mt-1.5 flex-row items-center gap-4 border-t border-border bg-sidebar px-3.5 py-2">
      <Each of={props.hints} key={(hint) => `${hint.key} ${hint.label}`}>
        {(hint) => (
          <View class="flex-none flex-row items-center gap-1">
            <KeyCap label={hint().key} />
            <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{hint().label}</Text>
          </View>
        )}
      </Each>
      <View class="flex-1" />
      <If when={props.note}>
        <Text testID={props.noteTestID} class="flex-none text-(length:--text-xs) leading-[1.3333] tabular-nums text-muted-foreground">
          {props.note}
        </Text>
      </If>
    </View>
  );
}
