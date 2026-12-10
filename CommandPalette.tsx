// The command palette (Command+K): the app's commands, filtered as one types.
// It is shown on demand and holds the keys that run the commands it lists.

import { keymap, signal, Text, View } from "nsh";
import { Command } from "nsh/base";
import { APP_COMMANDS, PALETTE_KEY, paletteItems, ZOOM_IN_SHIFT_KEY } from "./commands";
import { zoomIn } from "./zoom";

export function CommandPalette() {
  const open = signal(false);
  const close = () => open.set(false);

  keymap.bind(PALETTE_KEY, () => open.update((on) => !on), { when: "always", overFocused: true });
  for (const command of APP_COMMANDS) keymap.bind(command.shortcut, command.run, { when: "always", overFocused: true });
  // Command++ is Command+Shift+=.
  keymap.bind(ZOOM_IN_SHIFT_KEY, zoomIn, { when: "always", overFocused: true });

  return (
    <If when={open()}>
      <View class="absolute left-0 right-0 top-0 bottom-0 items-center bg-black/20 pt-24">
        <View class="w-[520px] overflow-hidden rounded-lg border border-border bg-popover shadow-lg">
          <Command
            testID="command-palette"
            items={paletteItems()}
            placeholder="Type a command…"
            accessibilityLabel="Commands"
            searchAccessibilityLabel="Search commands"
            autoFocus
            onCancel={close}
            onSelect={({ id }) => {
              close();
              APP_COMMANDS.find((command) => command.id === id)?.run();
            }}
            class="w-full"
            searchBarClass="flex-row items-center border-b border-border px-3"
            searchClass="h-11 flex-1 text-(length:--text-sm) leading-[1.4286] text-foreground placeholder:text-muted-foreground"
            listClass="max-h-80 p-1"
            groupClass="px-2 py-1.5 text-(length:--text-xs) leading-[1.3333] font-medium text-muted-foreground"
            separatorClass="-mx-1 my-1 h-px bg-border"
            itemClass="h-8 flex-row items-center rounded-md px-2 focus:bg-accent"
            empty={<Text class="py-6 text-center text-(length:--text-sm) leading-[1.4286] text-muted-foreground">No commands.</Text>}
            renderItem={(entry) => (
              <View class="flex-1 flex-row items-center gap-2">
                <Text class="flex-1 text-(length:--text-sm) leading-[1.4286] text-foreground">{entry.label}</Text>
                <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{entry.shortcutLabel ?? ""}</Text>
              </View>
            )}
          />
        </View>
      </View>
    </If>
  );
}
