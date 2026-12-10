// The Settings view (cmd+,): the appearance mode and the color theme, with no
// more chrome than the palette. Escape closes it; every choice is kept in
// settings.json at once.

import { keymap, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import {
  activeThemeId,
  appearance,
  setAppearance,
  setThemeId,
  settingsNotice,
  settingsOpen,
  type Appearance,
} from "./settings";
import { COLOR_THEMES } from "./theme";

const APPEARANCES: readonly { id: Appearance; label: string; detail: string }[] = [
  { id: "system", label: "System", detail: "Follow the system" },
  { id: "light", label: "Light", detail: "Always light" },
  { id: "dark", label: "Dark", detail: "Always dark" },
];

function Choice(props: { testID: string; label: string; detail?: string; selected: boolean; onPress: () => void }) {
  return (
    <Button
      testID={props.testID}
      accessibilityLabel={props.label}
      accessibilityState={{ selected: props.selected }}
      onPress={props.onPress}
      class={`flex-1 items-start gap-0.5 rounded-sm border px-2 py-1.5 text-left hover:bg-accent ${
        props.selected ? "border-primary bg-accent" : "border-border"
      }`}
    >
      <Text class="text-sm font-medium text-foreground">{props.label}</Text>
      <If when={props.detail}>{(detail) => <Text class="text-xs text-muted-foreground">{detail()}</Text>}</If>
    </Button>
  );
}

/** The Settings view, or nothing while it is closed. */
export function Settings() {
  if (!settingsOpen()) return null;
  keymap.bind("escape", closeSettings, { when: "always", overFocused: true });
  return (
    <View testID="settings-view" class="absolute inset-0 items-center justify-center bg-black/20">
      <View class="w-[460px] gap-4 rounded-md border border-border bg-background p-4 shadow-lg">
        <View class="flex-row items-center">
          <Text class="flex-1 text-lg font-semibold text-foreground">Settings</Text>
          <Button testID="settings-close" accessibilityLabel="Close Settings" onPress={closeSettings} class="rounded-sm px-2 py-0.5 hover:bg-accent">
            <Text class="text-sm text-foreground">Close</Text>
          </Button>
        </View>
        <If when={settingsNotice()}>
          {(notice) => <Text testID="settings-notice" class="text-xs text-muted-foreground">{notice()}</Text>}
        </If>
        <View class="gap-1.5">
          <Text class="text-xs font-medium text-muted-foreground">Appearance</Text>
          <View class="flex-row gap-1.5">
            <Each of={APPEARANCES}>
              {(mode) => (
                <Choice
                  testID={`settings-appearance:${mode().id}`}
                  label={mode().label}
                  detail={mode().detail}
                  selected={appearance() === mode().id}
                  onPress={() => setAppearance(mode().id)}
                />
              )}
            </Each>
          </View>
        </View>
        <View class="gap-1.5">
          <Text class="text-xs font-medium text-muted-foreground">Color theme</Text>
          <Each of={COLOR_THEMES}>
            {(theme) => (
              <Button
                testID={`settings-theme:${theme().id}`}
                accessibilityLabel={theme().name}
                accessibilityState={{ selected: activeThemeId() === theme().id }}
                onPress={() => setThemeId(theme().id)}
                class={`flex-row items-center gap-2 rounded-sm border px-2 py-1.5 text-left hover:bg-accent ${
                  activeThemeId() === theme().id ? "border-primary bg-accent" : "border-border"
                }`}
              >
                <View class="h-4 w-4 rounded-sm border border-border" style={{ backgroundColor: theme().light.background }} />
                <View class="h-4 w-4 rounded-sm border border-border" style={{ backgroundColor: theme().dark.background }} />
                <Text class="flex-1 text-sm text-foreground">{theme().name}</Text>
                <Text class="text-xs text-muted-foreground">{activeThemeId() === theme().id ? "current" : ""}</Text>
              </Button>
            )}
          </Each>
        </View>
        <Text class="text-xs text-muted-foreground">Esc closes · ⌘, toggles</Text>
      </View>
    </View>
  );
}

/** Opens the Settings view. */
export function openSettings(): void {
  settingsOpen.set(true);
}

/** Closes the Settings view. */
export function closeSettings(): void {
  settingsOpen.set(false);
}

/** Opens the Settings view, or closes it when it is open. */
export function toggleSettings(): void {
  settingsOpen.update((open) => !open);
}
