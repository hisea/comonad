// The Settings view (cmd+,): appearance and color theme, then the code,
// reading and interface fonts, with no more chrome than the palette. Escape
// closes it; every choice is kept in settings.json at once.

import { effect, type JSX, keymap, Scroll, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import {
  activeThemeId,
  appearance,
  fontSettings,
  setAppearance,
  setCodeFont,
  setReadingFont,
  setThemeId,
  setUiFontSize,
  settingsNotice,
  settingsOpen,
  type Appearance,
} from "./settings";
import { COLOR_THEMES } from "./theme";
import {
  codeFontSuggestions,
  missingCodeFont,
  missingReadingFont,
  readingFontSuggestions,
} from "./fonts";
import { FONT_LIMITS, held, READING_WIDTHS, type ReadingWidth } from "./fontModel";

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
      <Text class="text-(length:--text-sm) leading-[1.4286] font-medium text-foreground">{props.label}</Text>
      <If when={props.detail}>{(detail) => <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{detail()}</Text>}</If>
    </Button>
  );
}

function Section(props: { title: string; children?: JSX.Element }) {
  return (
    <View class="gap-1.5">
      <Text class="text-(length:--text-xs) leading-[1.3333] font-medium text-muted-foreground">{props.title}</Text>
      {props.children}
    </View>
  );
}

/** A number with a text field and step buttons; a typed value is held to its limits. */
function NumberField(props: {
  testID: string;
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}) {
  const draft = signal(String(props.value));
  let focused = false;
  effect(() => {
    const next = String(props.value);
    if (!focused) draft.set(next);
  });
  const commit = (raw: string) => {
    const n = Number(raw);
    if (raw.trim().length === 0 || !Number.isFinite(n)) return;
    props.onChange(held(n, props.value, props.min, props.max));
  };
  const hold = () => {
    focused = false;
    const n = held(Number(draft()), props.value, props.min, props.max);
    draft.set(String(n));
    props.onChange(n);
  };
  return (
    <View class="flex-row items-center gap-1">
      <Input
        testID={props.testID}
        accessibilityLabel={props.label}
        class="w-14 rounded-sm border border-input px-2 py-1 text-center text-(length:--text-sm) leading-[1.4286] text-foreground"
        value={draft()}
        selectTextOnFocus
        autoCapitalize="none"
        autoCorrect={false}
        onChange={(e) => {
          draft.set(e.value);
          commit(e.value);
        }}
        onFocus={() => {
          focused = true;
        }}
        onBlur={hold}
        onSubmit={hold}
      />
      <Button
        testID={`${props.testID}:down`}
        accessibilityLabel={`${props.label} down`}
        onPress={() => props.onChange(held(props.value - 1, props.value, props.min, props.max))}
        class="rounded-sm border border-border px-1.5 py-0.5 hover:bg-accent"
      >
        <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">−</Text>
      </Button>
      <Button
        testID={`${props.testID}:up`}
        accessibilityLabel={`${props.label} up`}
        onPress={() => props.onChange(held(props.value + 1, props.value, props.min, props.max))}
        class="rounded-sm border border-border px-1.5 py-0.5 hover:bg-accent"
      >
        <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">+</Text>
      </Button>
    </View>
  );
}

function FamilyField(props: {
  testID: string;
  label: string;
  value: string;
  placeholder: string;
  suggestions: readonly string[];
  onChange: (family: string) => void;
}) {
  return (
    <View class="gap-1.5">
      <Input
        testID={props.testID}
        accessibilityLabel={props.label}
        class="rounded-sm border border-input px-2 py-1 text-(length:--text-sm) leading-[1.4286] text-foreground"
        value={props.value}
        placeholder={props.placeholder}
        autoCapitalize="none"
        autoCorrect={false}
        onChange={(e) => props.onChange(e.value)}
      />
      <View class="flex-row flex-wrap gap-1">
        <Each of={props.suggestions}>
          {(family) => (
            <Button
              testID={`${props.testID}:suggestion:${family()}`}
              accessibilityLabel={family()}
              onPress={() => props.onChange(family())}
              class="rounded-sm border border-border px-1.5 py-0.5 hover:bg-accent"
            >
              <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">{family()}</Text>
            </Button>
          )}
        </Each>
      </View>
    </View>
  );
}

function LigatureToggle() {
  const on = () => fontSettings().code.ligatures;
  return (
    <Button
      testID="settings-code-ligatures"
      accessibilityLabel="Ligatures"
      accessibilityState={{ pressed: on() }}
      onPress={() => setCodeFont({ ligatures: !on() })}
      class={`w-16 rounded-sm border px-2 py-1 ${on() ? "border-primary bg-accent" : "border-border"} hover:bg-accent`}
    >
      <Text class="text-center text-(length:--text-xs) leading-[1.3333] text-foreground">{on() ? "On" : "Off"}</Text>
    </Button>
  );
}

/** The Settings view, mounted while it is open. */
export function Settings() {
  keymap.bind("escape", closeSettings, { when: "always", overFocused: true });
  const fonts = () => fontSettings();
  return (
    <View testID="settings-view" class="absolute inset-0 items-center justify-center bg-black/20">
      <View class="w-[760px] gap-3 rounded-md border border-border bg-background p-4 shadow-lg">
        <View class="flex-row items-center">
          <Text class="flex-1 text-(length:--text-lg) leading-[1.5556] font-semibold text-foreground">Settings</Text>
          <Button testID="settings-close" accessibilityLabel="Close Settings" onPress={closeSettings} class="rounded-sm px-2 py-0.5 hover:bg-accent">
            <Text class="text-(length:--text-sm) leading-[1.4286] text-foreground">Close</Text>
          </Button>
        </View>
        <If when={settingsNotice()}>
          {(notice) => <Text testID="settings-notice" class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{notice()}</Text>}
        </If>
        <Scroll class="max-h-[540px]">
          <View class="flex-row gap-5">
            <View class="w-72 gap-3">
              <Section title="Appearance">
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
              </Section>
              <Section title="Color theme">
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
                      <Text class="flex-1 text-(length:--text-sm) leading-[1.4286] text-foreground">{theme().name}</Text>
                      <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{activeThemeId() === theme().id ? "current" : ""}</Text>
                    </Button>
                  )}
                </Each>
              </Section>
              <Section title="Interface">
                <View class="flex-row items-center gap-2">
                  <Text class="flex-1 text-(length:--text-sm) leading-[1.4286] text-foreground">Size</Text>
                  <NumberField
                    testID="settings-ui-size"
                    label="Interface font size"
                    value={fonts().uiSize}
                    min={FONT_LIMITS.uiSize.min}
                    max={FONT_LIMITS.uiSize.max}
                    onChange={setUiFontSize}
                  />
                </View>
              </Section>
            </View>

            <View class="w-96 gap-3">
              <Section title="Code font">
                <FamilyField
                  testID="settings-code-font"
                  label="Code font family"
                  value={fonts().code.family}
                  placeholder="Platform monospaced font"
                  suggestions={codeFontSuggestions()}
                  onChange={(family) => setCodeFont({ family })}
                />
                <If when={missingCodeFont()}>
                  {(family) => (
                    <Text testID="settings-code-font-missing" class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
                      {`${family()} is not installed; using the platform's monospaced font.`}
                    </Text>
                  )}
                </If>
                <View class="flex-row items-center gap-4">
                  <View class="flex-row items-center gap-2">
                    <Text class="text-(length:--text-sm) leading-[1.4286] text-foreground">Size</Text>
                    <NumberField
                      testID="settings-code-size"
                      label="Code font size"
                      value={fonts().code.size}
                      min={FONT_LIMITS.codeSize.min}
                      max={FONT_LIMITS.codeSize.max}
                      onChange={(size) => setCodeFont({ size })}
                    />
                  </View>
                  <View class="flex-row items-center gap-2">
                    <Text class="text-(length:--text-sm) leading-[1.4286] text-foreground">Line height</Text>
                    <NumberField
                      testID="settings-code-line-height"
                      label="Code line height"
                      value={fonts().code.lineHeight}
                      min={FONT_LIMITS.codeLineHeight.min}
                      max={FONT_LIMITS.codeLineHeight.max}
                      onChange={(lineHeight) => setCodeFont({ lineHeight })}
                    />
                  </View>
                  <View class="flex-row items-center gap-2">
                    <Text class="text-(length:--text-sm) leading-[1.4286] text-foreground">Ligatures</Text>
                    <LigatureToggle />
                  </View>
                </View>
              </Section>

              <Section title="Reading font">
                <FamilyField
                  testID="settings-reading-font"
                  label="Reading font family"
                  value={fonts().reading.family}
                  placeholder="System"
                  suggestions={readingFontSuggestions()}
                  onChange={(family) => setReadingFont({ family })}
                />
                <If when={missingReadingFont()}>
                  {(family) => (
                    <Text testID="settings-reading-font-missing" class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
                      {`${family()} is not installed; using the system font.`}
                    </Text>
                  )}
                </If>
                <View class="flex-row items-center gap-4">
                  <View class="flex-row items-center gap-2">
                    <Text class="text-(length:--text-sm) leading-[1.4286] text-foreground">Size</Text>
                    <NumberField
                      testID="settings-reading-size"
                      label="Reading font size"
                      value={fonts().reading.size}
                      min={FONT_LIMITS.readingSize.min}
                      max={FONT_LIMITS.readingSize.max}
                      onChange={(size) => setReadingFont({ size })}
                    />
                  </View>
                  <View class="flex-row items-center gap-2">
                    <Text class="text-(length:--text-sm) leading-[1.4286] text-foreground">Line height</Text>
                    <NumberField
                      testID="settings-reading-line-height"
                      label="Reading line height"
                      value={fonts().reading.lineHeight}
                      min={FONT_LIMITS.readingLineHeight.min}
                      max={FONT_LIMITS.readingLineHeight.max}
                      onChange={(lineHeight) => setReadingFont({ lineHeight })}
                    />
                  </View>
                </View>
                <View class="flex-row items-center gap-2">
                  <Text class="text-(length:--text-sm) leading-[1.4286] text-foreground">Width</Text>
                  <Each of={READING_WIDTHS}>
                    {(width) => (
                      <Button
                        testID={`settings-reading-width:${width().id}`}
                        accessibilityLabel={`${width().label} reading width`}
                        accessibilityState={{ selected: fonts().reading.width === width().id }}
                        onPress={() => setReadingFont({ width: width().id as ReadingWidth })}
                        class={`rounded-sm border px-2 py-0.5 hover:bg-accent ${
                          fonts().reading.width === width().id ? "border-primary bg-accent" : "border-border"
                        }`}
                      >
                        <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">{width().label}</Text>
                      </Button>
                    )}
                  </Each>
                </View>
              </Section>
            </View>
          </View>
        </Scroll>
        <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">Esc closes · ⌘, toggles · ⌘= / ⌘− zoom everything</Text>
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
