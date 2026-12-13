// Settings' Keyboard Shortcuts part: every command with its key, a search
// over titles, ids and keys, recording by pressing a key, conflicts, reset,
// the Modified filter and keybindings.json. The page's row draws it there.

import { computed, effect, keymap, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { commands } from "../app/commands";
import { keybindingsFile, keybindings, resetKeybinding, setKeybinding, isKeybindingModified } from "./store";
import { effectiveKey, hasEntry, keyConflicts, normalizeKeystroke, type KeyedCommand } from "./model";

/** How a key is shown where the app runs; the raw keystroke when it cannot be drawn. */
export function keyLabel(key: string | null): string {
  if (key === null) return "";
  try {
    return keymap.label(key);
  } catch {
    return key;
  }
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

/** The part's list, inside the Keyboard Shortcuts row. */
export function KeybindingsSettings(props: { onOpenFile: (file: string) => void }) {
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
    () => new Set([...conflicts().values()].map((ids) => [...ids].sort().join("\u0000"))).size,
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

  return (
    <View testID="keybindings-settings" class="w-[460px] gap-2">
      <View class="h-7 flex-row items-center gap-1.5">
        <Input
          testID="keybindings-search"
          accessibilityLabel="Search shortcuts"
          class="flex-1 rounded-sm border border-input px-2 py-1 text-(length:--text-sm) leading-[1.4286] text-foreground"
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
          class={`rounded-sm border px-2 py-1 hover:bg-accent ${
            modifiedOnly() ? "border-primary bg-accent" : "border-border"
          }`}
        >
          <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">Modified</Text>
        </Button>
        <Button
          testID="keybindings-open-file"
          accessibilityLabel="Open keybindings.json"
          onPress={openFile}
          class="rounded-sm border border-border px-2 py-1 hover:bg-accent"
        >
          <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">Open keybindings.json</Text>
        </Button>
      </View>
      <If when={recording()}>
        {(id) => (
          <View testID="keybindings-recording" class="rounded-sm border border-primary bg-accent px-2 py-1.5">
            <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">
              {`Press a key for ${commandsNow().find((command) => command.id === id())?.title ?? id()}. Escape cancels.`}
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
      <View class="gap-1">
        <Each of={rows()}>
          {(row) => {
            const command = () => row().command;
            const key = () => row().key;
            const conflictsFor = () => conflicts().get(command().id) ?? [];
            return (
              <View
                testID={`keybinding:${command().id}`}
                class="flex-row items-center gap-2 rounded-sm border border-border px-2 py-1"
              >
                <View class="flex-1 gap-0.5">
                  <Text class="text-(length:--text-sm) leading-[1.4286] text-foreground">{command().title}</Text>
                  <Text testID={`keybinding-id:${command().id}`} class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
                    {`${command().category} · ${command().id}`}
                  </Text>
                  <If when={conflictsFor().length > 0}>
                    <Text
                      testID={`keybinding-conflict:${command().id}`}
                      class="text-(length:--text-xs) leading-[1.3333] text-amber-700 dark:text-amber-300"
                    >
                      {`Conflicts with ${conflictsFor()
                        .map((id) => commandsNow().find((c) => c.id === id)?.title ?? id)
                        .join(", ")}`}
                    </Text>
                  </If>
                </View>
                <Text
                  testID={`keybinding-key:${command().id}`}
                  accessibilityLabel={key() ?? "No key"}
                  class="w-32 text-right font-mono text-(length:--text-xs) leading-[1.3333] text-foreground"
                >
                  {key() === null ? "—" : keyLabel(key())}
                </Text>
                <Button
                  testID={`keybinding-record:${command().id}`}
                  accessibilityLabel={`Record a key for ${command().title}`}
                  onPress={() => startRecording(command().id)}
                  class="rounded-sm border border-border px-2 py-0.5 hover:bg-accent"
                >
                  <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">Record</Text>
                </Button>
                <If when={row().modified}>
                  <Button
                    testID={`keybinding-reset:${command().id}`}
                    accessibilityLabel={`Reset ${command().title} to its default key`}
                    onPress={() => resetKeybinding(command().id)}
                    class="rounded-sm border border-border px-2 py-0.5 hover:bg-accent"
                  >
                    <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">Reset</Text>
                  </Button>
                </If>
                <If when={key() !== null && !row().modified}>
                  <Button
                    testID={`keybinding-remove:${command().id}`}
                    accessibilityLabel={`Remove the key of ${command().title}`}
                    onPress={() => setKeybinding(command().id, null)}
                    class="rounded-sm border border-border px-2 py-0.5 hover:bg-accent"
                  >
                    <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">Remove</Text>
                  </Button>
                </If>
              </View>
            );
          }}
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
