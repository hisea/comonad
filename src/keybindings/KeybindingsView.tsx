// Settings' Keyboard Shortcuts part: every command with its key, a search
// over titles, ids and keys, recording by pressing a key, conflicts, reset,
// the Modified filter and keybindings.json. It takes the page's full width: a
// header, then one line for each command under its category's name.

import { computed, effect, keymap, signal, Text, View, type PressEvent } from "nsh";
import { Button, Input, Tooltip } from "nsh/base";
import { commands } from "../app/commands";
import { KeyCap } from "../app/KeyCap";
import type { SettingRow } from "../app/settingsSchema";
import { keybindingsFile, keybindings, resetKeybinding, setKeybinding, isKeybindingModified } from "./store";
import { effectiveKey, hasEntry, keyConflicts, normalizeKeystroke, type KeyedCommand } from "./model";
import { NUL } from "../app/nulChar";

/** How a key is shown where the app runs; the raw keystroke when it cannot be drawn. */
export function keyLabel(key: string | null): string {
  if (key === null) return "";
  try {
    return keymap.label(key);
  } catch {
    return key;
  }
}

/** A keystroke's label as one string for each cap: "⇧⌘A" and "Ctrl+Shift+A" both make three. */
export function keyCaps(label: string): string[] {
  const caps: string[] = [];
  let rest = label;
  while (rest.length > 1 && "⌃⌥⇧⌘".includes(rest[0])) {
    caps.push(rest[0]);
    rest = rest.slice(1);
  }
  // A "+" at the end is the plus key itself, not a separator.
  return rest.length === 0 ? caps : [...caps, ...rest.split(/\+(?=.)/)];
}

/** Every registered command once, sorted by category and title. */
function allCommands() {
  return [...commands.every()].sort((a, b) => {
    if (a.category !== b.category) return a.category < b.category ? -1 : 1;
    return a.title < b.title ? -1 : a.title > b.title ? 1 : 0;
  });
}

/** The view's rows: the commands the search and the Modified filter keep, with their keys. */
function shownRows(
  list: ReturnType<typeof allCommands>,
  entries: ReturnType<typeof keybindings>,
  query: string,
  modifiedOnly: boolean,
) {
  const q = query.trim().toLowerCase();
  return list
    .filter((command) => {
      if (modifiedOnly && !hasEntry(entries, command.id)) return false;
      if (q.length === 0) return true;
      const key = effectiveKey(command, entries) ?? "";
      const words = [command.title, command.id, key, keyLabel(key), command.category, ...(command.keywords ?? [])]
        .join(" ")
        .toLowerCase();
      return q.split(/\s+/).every((word) => words.includes(word));
    })
    .map((command) => {
      const key = effectiveKey(command, entries);
      return {
        command,
        key,
        modified: isKeybindingModified(command.id),
        defaultKey: command.key ?? null,
      };
    });
}

/** The keys a recording listens for. */
const RECORD_KEYS = [
  ..."abcdefghijklmnopqrstuvwxyz".split(""),
  ..."0123456789".split(""),
  "-", "=", "[", "]", "\\", ";", "'", ",", ".", "/", "`",
  "plus", "minus", "space", "enter", "tab", "backspace", "delete", "insert",
  "up", "down", "left", "right", "home", "end", "pageup", "pagedown", "escape",
  ...Array.from({ length: 24 }, (_, i) => `f${i + 1}`),
];

/** Every keystroke a recording listens for: these keys with no modifiers through four. */
const RECORDABLE_KEYS: readonly string[] = (() => {
  const combos: string[][] = [[]];
  for (const modifier of ["mod", "ctrl", "alt", "shift"]) {
    for (const combo of [...combos]) combos.push([...combo, modifier]);
  }
  return combos.flatMap((combo) =>
    RECORD_KEYS.map((key) => (combo.length === 0 ? key : `${combo.join("+")}+${key}`)),
  );
})();

/** The whole part; `row` is its entry in the settings schema, which names it and resets every key. */
export function KeybindingsSettings(props: { row: SettingRow; onOpenFile: (file: string) => void }) {
  const query = signal("");
  const modifiedOnly = signal(false);
  const recording = signal<string | null>(null);
  const recordError = signal<string | null>(null);

  const commandsNow = computed(() => allCommands());
  const entries = computed(() => keybindings());
  const rows = computed(() => shownRows(commandsNow(), entries(), query(), modifiedOnly()));
  const keyed = computed<KeyedCommand[]>(() => commandsNow().map((command) => ({ id: command.id, key: effectiveKey(command, entries()) })));
  const conflicts = computed(() => {
    const all = keyConflicts(keyed().map((command) => ({ id: command.id, key: command.key ?? null })));
    // A default key shared by commands that never apply together is not a
    // conflict to show; one the user touched is.
    const touched = new Set(keyed().filter((command) => hasEntry(entries(), command.id)).map((command) => command.id));
    const shown = new Map<string, string[]>();
    for (const [id, others] of all) {
      if (touched.has(id) || others.some((other) => touched.has(other))) shown.set(id, others);
    }
    return shown;
  });
  const conflictPairs = computed(
    () => new Set([...conflicts().values()].map((ids) => [...ids].sort().join(NUL))).size,
  );

  const startRecording = (id: string) => {
    recordError.set(null);
    recording.set(id);
  };

  const record = (id: string, keystroke: string) => {
    if (keystroke === "escape") {
      recording.set(null);
      recordError.set(null);
      return;
    }
    const key = normalizeKeystroke(keystroke);
    recording.set(null);
    if (key === null) {
      recordError.set("That key cannot be used.");
      return;
    }
    setKeybinding(id, key);
  };

  // Recording listens for every key the keymap can name, only while a row is
  // recording; the newest binding wins, so the app's keys do not run then.
  effect(() => {
    const id = recording();
    if (id === null) return;
    const unbinds: (() => void)[] = [];
    for (const keystroke of RECORDABLE_KEYS) {
      try {
        unbinds.push(
          keymap.bind(keystroke, (e) => record(id, e.keystroke), {
            when: "always",
            overFocused: true,
            forFocus: true,
          }),
        );
      } catch {
        // A key the platform keeps (Command+Q and the like) cannot be recorded.
      }
    }
    return () => {
      for (const unbind of unbinds) unbind();
    };
  });

  const openFile = () => {
    const file = keybindingsFile();
    if (file !== null) props.onOpenFile(file);
    else recordError.set("No keybindings file in this build.");
  };

  // The rows under their category's name; `shownRows` already sorts them so.
  const groups = computed(() => {
    const list: { category: string; rows: ReturnType<typeof shownRows> }[] = [];
    for (const row of rows()) {
      const last = list[list.length - 1];
      if (last && last.category === row.command.category) last.rows.push(row);
      else list.push({ category: row.command.category, rows: [row] });
    }
    return list;
  });
  const titleOf = (id: string) => commandsNow().find((command) => command.id === id)?.title ?? id;
  const changed = () => props.row.changed?.() ?? false;

  return (
    <View testID={`settings-row:${props.row.key}`} class="w-full gap-2">
      <View testID="keybindings-header" class="flex-row flex-wrap items-center gap-x-4 gap-y-2">
        <View class="min-w-40 flex-1 gap-0.5">
          <View class="flex-row items-center gap-2">
            <Text testID={`settings-name:${props.row.key}`} class="text-(length:--text-sm) leading-[1.4286] font-medium text-foreground">
              {props.row.title}
            </Text>
            <If when={changed()}>
              <Text
                testID={`settings-modified:${props.row.key}`}
                class="rounded-sm bg-accent px-1.5 py-0.5 text-(length:--text-xs) leading-[1.3333] text-foreground"
              >
                Modified
              </Text>
            </If>
          </View>
          <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{props.row.description}</Text>
        </View>
        <View testID={`settings-control:${props.row.key}`} class="flex-row items-center gap-1.5">
          <Input
            testID="keybindings-search"
            accessibilityLabel="Search shortcuts"
            class="h-7 w-48 rounded-sm border border-input px-2 py-1 text-(length:--text-sm) leading-[1.4286] text-foreground"
            value={query()}
            placeholder="Search by name, id or key"
            autoCapitalize="none"
            autoCorrect={false}
            onChange={(e) => query.set(e.value)}
          />
          <Button
            testID="keybindings-modified"
            accessibilityLabel="Modified shortcuts"
            accessibilityState={{ selected: modifiedOnly() }}
            onPress={() => modifiedOnly.update((on) => !on)}
            class={`h-7 items-center justify-center rounded-sm border px-2 hover:bg-accent ${
              modifiedOnly() ? "border-primary bg-accent" : "border-border"
            }`}
          >
            <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">Modified</Text>
          </Button>
          <Button
            testID="keybindings-open-file"
            accessibilityLabel="Open keybindings.json"
            onPress={openFile}
            class="h-7 items-center justify-center rounded-sm border border-border px-2 hover:bg-accent"
          >
            <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">Open keybindings.json</Text>
          </Button>
          <If when={changed()}>
            <Button
              testID={`settings-reset:${props.row.key}`}
              accessibilityLabel={`Reset ${props.row.title} to default`}
              onPress={() => props.row.reset?.()}
              class="h-7 items-center justify-center rounded-sm border border-border px-2 hover:bg-accent"
            >
              <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">Reset to default</Text>
            </Button>
          </If>
        </View>
      </View>
      <If when={recording()}>
        {(id) => (
          <View testID="keybindings-recording" class="rounded-sm border border-primary bg-accent px-2 py-1.5">
            <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">
              {`Press a key for ${titleOf(id())}. Escape cancels.`}
            </Text>
          </View>
        )}
      </If>
      <If when={recordError()}>
        {(message) => (
          <Text testID="keybindings-error" class="text-(length:--text-xs) leading-[1.3333] text-red-700 dark:text-red-300">
            {message()}
          </Text>
        )}
      </If>
      <If when={conflictPairs() > 0}>
        <Text testID="keybindings-conflicts" class="text-(length:--text-xs) leading-[1.3333] text-amber-700 dark:text-amber-300">
          {`${conflictPairs()} key${conflictPairs() === 1 ? "" : "s"} used by more than one command.`}
        </Text>
      </If>
      <View testID="keybindings-settings" class="gap-3">
        <Each of={groups()}>
          {(group) => (
            <View>
              <Text
                testID={`keybindings-group:${group().category}`}
                class="px-2 py-1 text-(length:--text-xs) leading-[1.3333] font-medium text-muted-foreground"
              >
                {group().category}
              </Text>
              <Each of={group().rows}>
                {(row) => {
                  const command = () => row().command;
                  const key = () => row().key;
                  const recordingThis = () => recording() === command().id;
                  const conflictText = () => {
                    const others = conflicts().get(command().id) ?? [];
                    return others.length === 0 ? "" : `Conflicts with ${others.map(titleOf).join(", ")}`;
                  };
                  // Enter (no clicks) or a double click records; one click only focuses.
                  const press = (e?: PressEvent) => {
                    if (e?.clickCount === 0 || e?.clickCount === 2) startRecording(command().id);
                  };
                  return (
                    <View
                      testID={`keybinding:${command().id}`}
                      accessibilityLabel={command().title}
                      focusable
                      onPress={press}
                      tooltip={
                        <Tooltip delay={600}>
                          <View class="rounded-md border border-border bg-popover px-2 py-1 shadow-md">
                            <Text class="text-(length:--text-xs) leading-[1.3333] text-popover-foreground">{command().id}</Text>
                            <If when={conflictText()}>
                              <Text class="text-(length:--text-xs) leading-[1.3333] text-popover-foreground">{conflictText()}</Text>
                            </If>
                          </View>
                        </Tooltip>
                      }
                      class={`group h-8 flex-row items-center gap-2 rounded-sm px-2 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset ${
                        recordingThis() ? "bg-accent" : ""
                      }`}
                    >
                      <View class="relative h-8 min-w-0 flex-1 flex-row items-center gap-2">
                        <Text class="min-w-0 shrink line-clamp-1 text-(length:--text-sm) leading-[1.4286] text-foreground">{command().title}</Text>
                        <If when={row().modified}>
                          <Text
                            testID={`keybinding-modified:${command().id}`}
                            class="flex-none rounded-sm bg-accent px-1.5 text-(length:--text-xs) leading-[1.3333] text-foreground"
                          >
                            Modified
                          </Text>
                        </If>
                        <If when={conflictText()}>
                          <Text
                            testID={`keybinding-conflict:${command().id}`}
                            class="min-w-0 shrink line-clamp-1 text-(length:--text-xs) leading-[1.3333] text-amber-700 dark:text-amber-300"
                          >
                            {conflictText()}
                          </Text>
                        </If>
                        <Text
                          testID={`keybinding-id:${command().id}`}
                          class="min-w-16 flex-1 line-clamp-1 text-(length:--text-xs) leading-[1.3333] text-muted-foreground"
                        >
                          {command().id}
                        </Text>
                        {/* Over the end of the text, so that hidden buttons take no room from it. */}
                        <View
                          testID={`keybinding-actions:${command().id}`}
                          class={`absolute right-0 top-1 h-6 flex-row items-center gap-1 pl-2 ${
                            recordingThis()
                              ? "bg-accent"
                              : "opacity-0 group-hover:bg-accent group-hover:opacity-100 group-focus-visible:opacity-100 focus-within:opacity-100"
                          }`}
                        >
                          <Button
                            testID={`keybinding-record:${command().id}`}
                            accessibilityLabel={`Record a key for ${command().title}`}
                            onPress={() => startRecording(command().id)}
                            class="h-6 items-center justify-center rounded-sm border border-border bg-background px-2 hover:bg-accent"
                          >
                            <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">Record</Text>
                          </Button>
                          <If when={key() !== null}>
                            <Button
                              testID={`keybinding-remove:${command().id}`}
                              accessibilityLabel={`Remove the key of ${command().title}`}
                              // Without a default, dropping the entries unbinds; a removal would leave it "Modified".
                              onPress={() =>
                                row().defaultKey === null ? resetKeybinding(command().id) : setKeybinding(command().id, null)
                              }
                              class="h-6 items-center justify-center rounded-sm border border-border bg-background px-2 hover:bg-accent"
                            >
                              <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">Remove</Text>
                            </Button>
                          </If>
                        </View>
                      </View>
                      <View
                        testID={`keybinding-key:${command().id}`}
                        accessibilityLabel={key() ?? "No key"}
                        class="min-w-24 flex-none flex-row items-center justify-end gap-1"
                      >
                        <If
                          when={key() !== null}
                          else={<Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">Unbound</Text>}
                        >
                          <Each of={keyCaps(keyLabel(key()))}>{(cap) => <KeyCap label={cap()} />}</Each>
                        </If>
                      </View>
                      {/* Where every setting's reset is: the row's end. Its room is kept, so the keys stay in one column. */}
                      <View class="w-12 flex-none items-end">
                        <If when={row().modified}>
                          <Button
                            testID={`keybinding-reset:${command().id}`}
                            accessibilityLabel={`Reset ${command().title} to its default key`}
                            onPress={() => resetKeybinding(command().id)}
                            class="h-6 items-center justify-center rounded-sm border border-border px-2 hover:bg-accent"
                          >
                            <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">Reset</Text>
                          </Button>
                        </If>
                      </View>
                    </View>
                  );
                }}
              </Each>
            </View>
          )}
        </Each>
      </View>
      <If when={rows().length === 0}>
        <Text testID="keybindings-empty" class="text-(length:--text-sm) leading-[1.4286] text-muted-foreground">
          No shortcuts match.
        </Text>
      </If>
    </View>
  );
}
