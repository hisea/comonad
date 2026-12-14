// The font rows of Settings: a family and its ordered fallbacks, picked from
// the system's families in a dropdown that searches them fuzzily and draws
// each name in its own face. The setting stores the primary and the fallbacks
// as one CSS `font-family` list, and a family the system no longer has is
// kept and marked, not dropped.

import { computed, effect, keymap, List, Overlay, signal, Text, type ViewRef, View } from "nsh";
import { Button, Input } from "nsh/base";
import { fuzzyMatch } from "../search/fuzzy";
import { fontFamilies, fontFamilyList, quoteFontFamily, SUGGESTED_CODE_FONTS, SUGGESTED_READING_FONTS } from "./fontModel";
import { themedScrollbar } from "./scrollbars";
import { familyExists, installedFonts, missingCodeFont, missingReadingFont } from "./fonts";

/** One family the picker offers. */
export interface FontChoice {
  family: string;
  /** The system does not have it now. */
  missing: boolean;
  /** The system lists it as fixed-pitch (the code font's first choices). */
  monospace: boolean;
}

/** Whether `family` is one of the generic names that needs no installed face. */
function generic(family: string): boolean {
  return /^(system|system-ui|ui-sans-serif|-apple-system|blinkmacsystemfont|monospace|ui-monospace|serif|ui-serif|ui-rounded|sans-serif|cursive|fantasy)$/i.test(
    family,
  );
}

/** Every family to offer: the system's, the fallback suggestions when it is
 * not known, and the missing families a current value still names. */
export function fontChoices(
  value: string,
  monoFirst: boolean,
  installed: { families: readonly string[]; monospace: readonly string[] } | null = installedFonts(),
): FontChoice[] {
  const fonts = installed?.families ?? (monoFirst ? SUGGESTED_CODE_FONTS : SUGGESTED_READING_FONTS);
  const fixed = new Set((installed?.monospace ?? []).map((family) => family.toLowerCase()));
  const seen = new Set<string>();
  const out: FontChoice[] = [];
  const add = (family: string) => {
    const name = family.trim();
    if (name.length === 0) return;
    const key = name.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push({
      family: name,
      missing: installed !== null && !generic(name) && !familyExists(name),
      monospace: fixed.has(key) || /mono|code|menlo|courier|consolas/i.test(name),
    });
  };
  for (const family of fontFamilies(value)) add(family);
  for (const family of fonts) add(family);
  const byName = (a: FontChoice, b: FontChoice) =>
    a.family.toLowerCase() < b.family.toLowerCase() ? -1 : a.family.toLowerCase() > b.family.toLowerCase() ? 1 : 0;
  return out.sort((a, b) => {
    if (monoFirst && a.monospace !== b.monospace) return a.monospace ? -1 : 1;
    return byName(a, b);
  });
}

/** The choices a query finds, best match first; all of them for an empty query. */
export function filterFontChoices(choices: readonly FontChoice[], query: string): FontChoice[] {
  const q = query.trim();
  if (q.length === 0) return [...choices];
  const scored: { choice: FontChoice; score: number }[] = [];
  for (const choice of choices) {
    const match = fuzzyMatch(q, choice.family);
    if (match) scored.push({ choice, score: match.score });
  }
  return scored
    .sort((a, b) => {
      if (a.score !== b.score) return b.score - a.score;
      return a.choice.family.length - b.choice.family.length || (a.choice.family < b.choice.family ? -1 : 1);
    })
    .map((entry) => entry.choice);
}

/** A family name, drawn in that family. */
function FamilyName(props: { family: string; class?: string }) {
  return (
    <Text
      class={props.class ?? "flex-1 text-(length:--text-sm) leading-[1.4286] text-foreground"}
      style={{ fontFamily: props.family.trim().length > 0 ? quoteFontFamily(props.family) : undefined }}
    >
      {props.family}
    </Text>
  );
}

/** The dropdown that picks one family, with fuzzy search over every installed one. */
function FontPicker(props: {
  testID: string;
  label: string;
  value: string;
  monoFirst: boolean;
  /** Adds to the fallbacks instead of replacing the primary family. */
  adding: boolean;
  /** The control the dropdown opens at. */
  anchor: ViewRef | null;
  onChoose: (family: string) => void;
  onClose: () => void;
}) {
  const query = signal("");
  const selected = signal(0);
  const choices = computed(() => fontChoices(props.value, props.monoFirst));
  const shown = computed(() => filterFontChoices(choices(), query()));
  const custom = computed(() => {
    const text = query().trim();
    if (text.length === 0) return null;
    return shown().some((choice) => choice.family.toLowerCase() === text.toLowerCase()) ? null : text;
  });
  const move = (step: 1 | -1) => {
    const n = shown().length + (custom() === null ? 0 : 1);
    if (n === 0) return;
    selected.update((i) => (i + step + n) % n);
  };
  const choose = () => {
    const i = selected();
    if (i < shown().length) props.onChoose(shown()[i].family);
    else if (custom() !== null) props.onChoose(custom()!);
    else return;
    props.onClose();
  };
  effect(() => {
    // A new query starts at its best match.
    query();
    selected.set(0);
  });
  effect(() =>
    keymap.bind(
      {
        down: () => move(1),
        up: () => move(-1),
        enter: choose,
        escape: () => {
          if (query().length > 0) query.set("");
          else props.onClose();
        },
      },
      { when: "always", overFocused: true },
    ),
  );
  return (
    <Overlay
      testID="settings-font-picker"
      anchor={props.anchor}
      placement="bottom"
      align="start"
      offset={4}
      margin={8}
      onPressOutside={props.onClose}
    >
      <View class="w-[560px] gap-2 rounded-md border border-border bg-background p-3 shadow-lg">
        <Text class="text-(length:--text-sm) leading-[1.4286] font-medium text-foreground">
          {props.adding ? `Add a fallback after ${props.label}` : `Choose ${props.label}`}
        </Text>
        <Input
          testID="settings-font-picker:search"
          accessibilityLabel="Search fonts"
          class="rounded-sm border border-input px-2 py-1 text-(length:--text-sm) leading-[1.4286] text-foreground"
          value={query()}
          placeholder="Search fonts"
          autoFocus
          selectTextOnFocus
          autoCapitalize="none"
          autoCorrect={false}
          onChange={(e) => query.set(e.value)}
        />
        <If when={custom()}>
          {(family) => (
            <Button
              testID="settings-font-picker:custom"
              accessibilityLabel={`Use ${family()}`}
              onPress={() => {
                props.onChoose(family());
                props.onClose();
              }}
              class={`rounded-sm border px-2 py-1 text-left hover:bg-accent ${
                selected() === shown().length ? "border-primary bg-accent" : "border-border"
              }`}
            >
              <Text class="text-(length:--text-sm) leading-[1.4286] text-foreground">{`Use “${family()}”`}</Text>
            </Button>
          )}
        </If>
        <List
          testID="settings-font-picker:list"
          scrollbar={themedScrollbar()}
          class="h-[360px] rounded-sm border border-border"
          each={shown()}
          keyExtractor={(choice) => choice.family}
          empty={
            <View class="items-center p-4">
              <Text class="text-(length:--text-sm) leading-[1.4286] text-muted-foreground">No fonts match.</Text>
            </View>
          }
        >
          {(choice, index) => (
            <Button
              testID={`settings-font-picker:choose:${choice().family}`}
              accessibilityLabel={choice().family}
              accessibilityState={{ selected: index() === selected() }}
              onPress={() => {
                props.onChoose(choice().family);
                props.onClose();
              }}
              class={`w-full flex-row items-center gap-2 px-2 py-1 text-left hover:bg-accent ${
                index() === selected() ? "bg-accent" : ""
              }`}
            >
              <FamilyName family={choice().family} />
              <If when={choice().monospace}>
                <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">mono</Text>
              </If>
              <If when={choice().missing}>
                <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">not installed</Text>
              </If>
            </Button>
          )}
        </List>
        <View class="flex-row justify-end">
          <Button
            testID="settings-font-picker:cancel"
            accessibilityLabel="Cancel"
            onPress={props.onClose}
            class="rounded-sm border border-border px-2 py-1 hover:bg-accent"
          >
            <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">Cancel</Text>
          </Button>
        </View>
      </View>
    </Overlay>
  );
}

/**
 * A font row: the family, its ordered fallbacks and the dropdown. The value
 * is a CSS `font-family` list; the first family is the primary one.
 */
export function FontField(props: {
  testID: string;
  label: string;
  value: string;
  /** The code font lists fixed-pitch families first. */
  monoFirst: boolean;
  /** What the row falls back to when no family is installed. */
  fallbackText: string;
  /** What an empty setting stands for. */
  defaultName?: string;
  onChange: (value: string) => void;
}) {
  const picker = signal<null | "primary" | "add">(null);
  let changeTrigger: ViewRef | undefined;
  let addTrigger: ViewRef | undefined;
  const families = computed(() => fontFamilies(props.value));
  const primary = computed(() => families()[0] ?? "");
  const fallbacks = computed(() => families().slice(1));
  const missingAll = computed(() =>
    props.monoFirst ? missingCodeFont() : missingReadingFont(),
  );
  const setFamilies = (list: readonly string[]) => props.onChange(fontFamilyList(list));
  const choose = (family: string) => {
    const rest = families().slice(1);
    if (picker() === "add") setFamilies([...families(), family]);
    else setFamilies([family, ...rest]);
  };
  const moveFallback = (from: number, to: number) => {
    if (to < 0 || to >= fallbacks().length) return;
    const next = [...fallbacks()];
    next.splice(to, 0, ...next.splice(from, 1));
    setFamilies([primary(), ...next]);
  };
  const removeFallback = (at: number) => {
    const next = [...fallbacks()];
    next.splice(at, 1);
    setFamilies([primary(), ...next]);
  };
  return (
    <View class="gap-1.5">
      <View testID={`${props.testID}:primary`} class="h-7 flex-row items-center gap-2">
        <If when={primary()} else={<Text class="flex-1 text-(length:--text-sm) leading-[1.4286] text-muted-foreground">{props.defaultName ?? "Platform default"}</Text>}>
          {(family) => <FamilyName family={family()} />}
        </If>
        <If when={!familyExists(primary()) && primary().length > 0}>
          <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">not installed</Text>
        </If>
        <Button
          testID={`${props.testID}:open`}
          accessibilityLabel={`Choose ${props.label}`}
          ref={(r) => (changeTrigger = r)}
          onPress={() => picker.set("primary")}
          class="h-7 items-center justify-center rounded-sm border border-border px-2 hover:bg-accent"
        >
          <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">Change…</Text>
        </Button>
      </View>
      <If when={missingAll()}>
        {(family) => (
          <Text testID={`${props.testID}-missing`} class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
            {`${fontFamilies(family())[0] ?? family()} is not installed; ${props.fallbackText}`}
          </Text>
        )}
      </If>
      <If when={fallbacks().length > 0}>
        <View class="gap-1 rounded-sm border border-border p-1">
          <Each of={fallbacks()}>
            {(family, i) => (
              <View testID={`${props.testID}:fallback:${i()}`} class="flex-row items-center gap-2 px-1">
                <FamilyName family={family()} />
                <If when={!familyExists(family())}>
                  <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">not installed</Text>
                </If>
                <Button
                  testID={`${props.testID}:fallback-up:${i()}`}
                  accessibilityLabel={`Move ${family()} up`}
                  disabled={i() === 0}
                  onPress={() => moveFallback(i(), i() - 1)}
                  class="rounded-sm px-1 py-0.5 hover:bg-accent disabled:opacity-40"
                >
                  <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">↑</Text>
                </Button>
                <Button
                  testID={`${props.testID}:fallback-down:${i()}`}
                  accessibilityLabel={`Move ${family()} down`}
                  disabled={i() === fallbacks().length - 1}
                  onPress={() => moveFallback(i(), i() + 1)}
                  class="rounded-sm px-1 py-0.5 hover:bg-accent disabled:opacity-40"
                >
                  <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">↓</Text>
                </Button>
                <Button
                  testID={`${props.testID}:fallback-remove:${i()}`}
                  accessibilityLabel={`Remove ${family()}`}
                  onPress={() => removeFallback(i())}
                  class="rounded-sm px-1 py-0.5 hover:bg-accent"
                >
                  <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">×</Text>
                </Button>
              </View>
            )}
          </Each>
        </View>
      </If>
      <View class="flex-row">
        <Button
          testID={`${props.testID}:add-fallback`}
          accessibilityLabel={`Add a fallback for ${props.label}`}
          ref={(r) => (addTrigger = r)}
          onPress={() => picker.set("add")}
          class="rounded-sm border border-border px-2 py-0.5 hover:bg-accent"
        >
          <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">Add fallback…</Text>
        </Button>
      </View>
      <If when={picker() !== null}>
        <FontPicker
          testID={props.testID}
          label={props.label}
          value={props.value}
          monoFirst={props.monoFirst}
          adding={picker() === "add"}
          anchor={(picker() === "add" ? addTrigger : changeTrigger) ?? null}
          onChoose={choose}
          onClose={() => picker.set(null)}
        />
      </If>
    </View>
  );
}
