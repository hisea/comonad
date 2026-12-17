// A theme row of Settings: a popup button with the current theme's two
// swatches and name, opening the list of themes. The arrows, Home and End move
// through it, Return chooses and Escape closes; a choice applies at once.

import { computed, effect, keymap, Overlay, Scroll, signal, Text, type ViewRef, View, untracked } from "nsh";
import { Button } from "nsh/base";
import { Icon, iconSize } from "./Icon";
import { themedScrollbar } from "./scrollbars";
import { themes, type ColorTheme } from "./theme";

/** A theme's light and dark ground, each with "Aa" in its ink. */
function Swatches(props: { theme: ColorTheme }) {
  return (
    <View class="flex-none flex-row gap-1">
      <Each of={["light", "dark"] as const}>
        {(variant) => (
          <View
            class="h-5 w-9 items-center justify-center rounded-sm border border-border"
            style={{ backgroundColor: props.theme[variant()].background }}
          >
            <Text class="text-(length:--text-xs) leading-[1.3333]" style={{ color: props.theme[variant()].foreground }}>
              Aa
            </Text>
          </View>
        )}
      </Each>
    </View>
  );
}

/** The open list, mounted while it shows. */
function ThemeList(props: {
  testID: string;
  value: string;
  anchor: ViewRef | null;
  onChoose: (id: string) => void;
  onClose: () => void;
}) {
  const ids = () => themes().map((theme) => theme.id);
  const highlighted = signal(Math.max(0, ids().indexOf(props.value)));
  const move = (to: number) => highlighted.set((to + ids().length) % ids().length);
  const choose = (id: string | undefined) => {
    if (id === undefined) return;
    props.onChoose(id);
    props.onClose();
  };
  effect(() =>
    keymap.bind(
      {
        down: () => move(highlighted() + 1),
        up: () => move(highlighted() - 1),
        home: () => move(0),
        end: () => move(ids().length - 1),
        enter: () => choose(ids()[highlighted()]),
        escape: props.onClose,
      },
      { when: "always", overFocused: true, repeat: true },
    ),
  );
  // A list longer than its box follows the highlight.
  const rows: (ViewRef | undefined)[] = [];
  effect(() => {
    const row = highlighted();
    // Scrolling reports back at once.
    untracked(() => rows[row]?.reveal({ vertical: "nearest", animated: false }));
  });
  return (
    <Overlay
      testID={`${props.testID}:list`}
      anchor={props.anchor}
      placement="bottom"
      align="end"
      offset={4}
      margin={8}
      onPressOutside={props.onClose}
    >
      <View class="w-[300px] rounded-md border border-border bg-popover p-1 shadow-lg">
        <Scroll scrollbar={themedScrollbar()} class="max-h-[360px]">
          <View class="gap-0.5">
            <Each of={themes()}>
              {(theme, index) => (
                <Button
                  testID={`${props.testID}:${theme().id}`}
                  ref={(r) => (rows[index()] = r)}
                  accessibilityLabel={theme().name}
                  accessibilityState={{ selected: props.value === theme().id }}
                  onPress={() => choose(theme().id)}
                  onMouseEnter={() => highlighted.set(index())}
                  class={`w-full flex-row items-center gap-2 rounded-sm px-2 py-1.5 text-left ${
                    highlighted() === index() ? "bg-accent" : ""
                  }`}
                >
                  <Swatches theme={theme()} />
                  <Text class="min-w-0 flex-1 text-(length:--text-sm) leading-[1.4286] text-popover-foreground">{theme().name}</Text>
                  <View class="flex-none" style={{ width: iconSize(), height: iconSize() }}>
                    <If when={props.value === theme().id}>
                      <Icon testID={`${props.testID}-current:${theme().id}`} name="check" tone="foreground" />
                    </If>
                  </View>
                </Button>
              )}
            </Each>
          </View>
        </Scroll>
      </View>
    </Overlay>
  );
}

/** The popup button for the theme of one appearance. */
export function ThemePicker(props: { testID: string; label: string; value: string; onChange: (id: string) => void }) {
  const open = signal(false);
  let trigger: ViewRef | undefined;
  const current = computed(() => themes().find((theme) => theme.id === props.value) ?? themes()[0]);
  return (
    <View>
      <Button
        testID={props.testID}
        ref={(r) => (trigger = r)}
        accessibilityLabel={`${props.label}: ${current().name}`}
        accessibilityState={{ expanded: open() }}
        onPress={() => open.update((on) => !on)}
        class="h-7 min-w-56 flex-row items-center gap-2 rounded-sm border border-border pl-1 pr-2 text-left hover:bg-accent"
      >
        <Swatches theme={current()} />
        <Text testID={`${props.testID}:name`} class="min-w-0 flex-1 text-(length:--text-sm) leading-[1.4286] text-foreground">
          {current().name}
        </Text>
        <Icon name="chevrons-up-down" size={Math.round(iconSize() * 0.875)} />
      </Button>
      <If when={open()}>
        <ThemeList
          testID={props.testID}
          value={props.value}
          anchor={trigger ?? null}
          onChoose={props.onChange}
          onClose={() => open.set(false)}
        />
      </If>
    </View>
  );
}
