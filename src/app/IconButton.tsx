// The app's icon button: an icon, its tooltip (the name, and the key when it
// has one), its accessibility label, an optional count badge, and its on
// state. Every toolbar, header, banner and image-view action uses it, so the
// chrome stays quiet and one shape serves later tasks too.

import { keymap, reduceMotion, Text, View } from "nsh";
import { Button, Tooltip } from "nsh/base";
import { Icon, type IconTone } from "./Icon";
import type { IconName } from "./iconNames";

/** How a tooltip names a key: `Changes ⌘⇧G`, or the name alone. */
export function iconHint(label: string, shortcut?: string | null, shortcutLabel?: string | null): string {
  const key = shortcutLabel ?? (shortcut ? keymap.label(shortcut) : "");
  return key ? `${label} ${key}` : label;
}

export function IconButton(props: {
  name: IconName;
  /** What the button is called: its accessibility label, and the start of its tooltip. */
  label: string;
  /** The keystroke that runs it, as keymap names it: the tooltip shows it. */
  shortcut?: string | null;
  /** A key as the app shows it (a chord such as `⌘K Z`), over `shortcut`. */
  shortcutLabel?: string | null;
  /** Overrides the tooltip; by default the label and the key. */
  tooltip?: string;
  /** A count shown on the icon, as "99+" past 99; the label and tooltip then say it in full. */
  badge?: number | string | null;
  /** A small dot on the icon (unsaved changes). */
  dot?: boolean;
  /** Shows the label beside the icon: for a primary action, whose words say what it does. */
  showLabel?: boolean;
  /** The label's text classes, over the ones the button's tone would give it. */
  labelClass?: string;
  /** It is on: the accent background, the accent foreground, and `pressed` for screen readers. */
  pressed?: boolean;
  /** Pressed shows the background only, the icon staying muted: a panel's toggle that is usually on. */
  quiet?: boolean;
  /** Fits an 18 pt row, as in an annotation card's header. */
  small?: boolean;
  /** One choice of a segmented control: pressed is raised on the background. */
  segment?: boolean;
  disabled?: boolean;
  /** It takes the keyboard focus (default true): a control beside a field keeps the field's focus. */
  focusable?: boolean;
  tone?: IconTone;
  size?: number;
  testID?: string;
  class?: string;
  onPress: () => void;
}) {
  const badge = () => (props.badge === null || props.badge === undefined || props.badge === "" ? null : props.badge);
  const capped = () => Number(badge()) > 99;
  /** `text`, with the count the badge cuts short. */
  const counted = (text: string) => (capped() ? `${text} (${badge()})` : text);
  const hint = () => counted(props.tooltip ?? iconHint(props.label, props.shortcut, props.shortcutLabel));
  return (
    <Button
      testID={props.testID}
      accessibilityLabel={counted(props.label)}
      accessibilityState={props.pressed === undefined ? undefined : { pressed: props.pressed }}
      disabled={props.disabled}
      focusable={props.focusable}
      onPress={props.onPress}
      tooltip={
        <Tooltip delay={300}>
          <View class="rounded-md border border-border bg-popover px-2 py-1 shadow-lg">
            <Text class="text-(length:--text-xs) leading-[1.3333] text-popover-foreground">{hint()}</Text>
          </View>
        </Tooltip>
      }
      // With a count the button grows with its icon (a larger interface size or zoom), to hold the raised number.
      class={`relative ${props.small ? `h-[18px] ${badge() === null ? "w-[22px]" : "min-w-[22px]"} p-0` : `${badge() === null ? `${props.segment ? "h-[22px]" : "h-7"} p-1` : `${props.segment ? "min-h-[22px]" : "min-h-7"} px-1 py-0`} ${props.showLabel ? "" : badge() === null ? "w-7" : "min-w-7"}`} items-center justify-center rounded-md hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-chrome ${
        reduceMotion() ? "" : "transition-colors duration-150 ease-out"
      } ${props.pressed ? (props.segment ? "bg-background" : "bg-accent") : ""} ${props.disabled ? "opacity-40" : ""} ${props.class ?? ""}`}
    >
      {/* The count is beside the icon, so it covers no stroke, and the button grows with it. */}
      {/* The raise is inside the row, and repeated below it so the icon stays centered. */}
      <View class={`flex-none flex-row items-start ${badge() === null ? "" : "py-[3px]"}`}>
        <Icon
          name={props.name}
          tone={props.pressed && !props.quiet && !props.segment ? "primary" : (props.tone ?? "muted")}
          size={props.size}
          testID={props.testID ? `${props.testID}-icon` : undefined}
        />
        <If when={badge() !== null}>
          {/* A superscript: raised above the icon's top edge, like an exponent. */}
          <View class="-mt-[3px]" testID={props.testID ? `${props.testID}-badge` : undefined}>
            <Text
              testID={props.testID ? `${props.testID}-badge-text` : undefined}
              class="whitespace-nowrap text-[10px] leading-[1] font-semibold tabular-nums text-primary"
            >
              {capped() ? "99+" : `${badge()}`}
            </Text>
          </View>
        </If>
      </View>
      <If when={props.showLabel}>
        <Text
          testID={props.testID ? `${props.testID}-label` : undefined}
          class={`line-clamp-1 text-(length:--text-xs) leading-[1.3333] ${
            props.labelClass ?? (props.pressed ? "text-accent-foreground" : "text-foreground")
          }`}
        >
          {props.label}
        </Text>
      </If>
      <If when={props.dot && badge() === null}>
        <View testID={props.testID ? `${props.testID}-dot` : undefined} class="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-primary" />
      </If>
    </Button>
  );
}
