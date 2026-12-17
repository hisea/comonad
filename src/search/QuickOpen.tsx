// Quick Open (cmd+P) and the command palette (cmd+shift+P): one small palette
// over the window. It filters the open folder's files by fuzzy path, and
// commands by the same fuzzy matcher; typing `>` switches to commands and
// deleting it switches back, as in VS Code.

import { cleanup, colorScheme, computed, effect, keymap, Scroll, signal, Text, View, untracked } from "nsh";
import { themedScrollbar } from "../app/scrollbars";
import { Button, Input } from "nsh/base";
import { relativePath } from "../code/CodeView";
import { type AppCommand, commands, matchingCommands } from "../app/commands";
import { keybindings } from "../keybindings/store";
import { effectiveKey } from "../keybindings/model";
import { parseGoToLine } from "../editor/goToLine";
import { activeThemeId, appearance, baseKeymap, fileIconTheme, setAppearance, setFileIconTheme, setThemeId } from "../app/settings";
import { shortAge } from "../app/age";
import { CARD_CLASS, PALETTE_ROW_CLASS, PaletteFooter, SectionCaption } from "../app/PaletteParts";
import { KeyCap } from "../app/KeyCap";
import { KIND_MARK } from "../diff/ChangesPanel";
import type { Change, ChangeKind } from "../diff/changes";
import { absoluteIn } from "../annotations/paths";
import { FileIcon } from "../files/FileIcon";
import { Icon } from "../app/Icon";
import { themeById, themes } from "../app/theme";
import { RESULT_LIMIT, type RankedPath } from "./fuzzy";
import { openPathRanker, type PathRanker } from "./pathRank";
import { type FileIndex, parseQuickQuery } from "./fileIndex";
import type { PaletteRequest } from "../app/palette";

/** How often an open palette reads the git file list again. */
const REFRESH_MS = 5_000;
/** The most recent files listed under a query's matches. */
const RECENT_SHOWN = 2;
/** The most recently run commands listed under a query's matches. */
const RECENT_COMMANDS_SHOWN = 3;
/** The themes the palette offers by name; the rest are behind "Color theme". */
const DESIGNED_THEMES = ["paper", "night", "instrument"];
/** The commands that only open the palette: not worth listing as recently used. */
const OPENERS = new Set(["quick-open", "palette.commands", "palette.commands.alias"]);

interface Segment {
  text: string;
  match: boolean;
  index: number;
  /** Where the run starts in the path. */
  at: number;
}

/** `path` cut into plain and matched runs, for highlighting. */
function segmentsOf(path: string, positions: readonly number[]): Segment[] {
  if (positions.length === 0) return [{ text: path, match: false, index: 0, at: 0 }];
  const segments: Segment[] = [];
  const add = (from: number, to: number, match: boolean) =>
    segments.push({ text: path.slice(from, to), match, index: segments.length, at: from });
  let at = 0;
  let i = 0;
  while (i < positions.length) {
    const start = positions[i];
    let end = start;
    while (i + 1 < positions.length && positions[i + 1] === end + 1) {
      i++;
      end = positions[i];
    }
    if (start > at) add(at, start, false);
    add(start, end + 1, true);
    at = end + 1;
    i++;
  }
  if (at < path.length) add(at, path.length, false);
  return segments;
}

/** The part of the runs between `from` and `to`, keeping each run's number. */
function within(segments: readonly Segment[], from: number, to: number): Segment[] {
  const parts: Segment[] = [];
  for (const segment of segments) {
    const start = Math.max(from, segment.at);
    const end = Math.min(to, segment.at + segment.text.length);
    if (start < end) parts.push({ ...segment, at: start, text: segment.text.slice(start - segment.at, end - segment.at) });
  }
  return parts;
}

function MatchedRuns(props: { segments: readonly Segment[]; testIDPrefix: string; class: string }) {
  return (
    <Text class={props.class}>
      <Each of={props.segments}>
        {(segment) =>
          segment().match ? (
            <Text testID={`${props.testIDPrefix}:${segment().index}`} class="font-semibold text-primary">
              {segment().text}
            </Text>
          ) : (
            <Text>{segment().text}</Text>
          )
        }
      </Each>
    </Text>
  );
}

/** A file: its name, the folder it is in as quiet text, then what the reader may want to know. */
function Row(props: {
  entry: RankedPath;
  selected: boolean;
  testID: string;
  change?: ChangeKind;
  age?: string;
  onPress: () => void;
}) {
  const slash = () => props.entry.path.lastIndexOf("/");
  const name = () => props.entry.path.slice(slash() + 1);
  const segments = () => segmentsOf(props.entry.path, props.entry.positions);
  return (
    <Button
      testID={props.testID}
      accessibilityLabel={props.entry.path}
      accessibilityState={{ selected: props.selected }}
      focusable={false}
      onPress={props.onPress}
      class={`h-[34px] ${PALETTE_ROW_CLASS} ${props.selected ? "bg-accent" : ""}`}
    >
      <FileIcon testID={`quick-icon:${props.entry.path}`} name={name()} />
      <MatchedRuns
        segments={within(segments(), slash() + 1, props.entry.path.length)}
        testIDPrefix={`quick-match:${props.entry.path}`}
        class="max-w-[320px] flex-none line-clamp-1 text-(length:--text-sm) leading-[1.4286] text-foreground"
      />
      <View class="min-w-0 flex-1">
        <If when={slash() > 0}>
          <MatchedRuns
            segments={within(segments(), 0, slash())}
            testIDPrefix={`quick-match:${props.entry.path}`}
            class="line-clamp-1 text-(length:--text-xs) leading-[1.3333] text-muted-foreground"
          />
        </If>
      </View>
      <If when={props.change}>
        {(kind) => (
          <Text
            testID={`quick-change:${props.entry.path}`}
            accessibilityLabel={KIND_MARK[kind()].label}
            class={`flex-none text-[11px] leading-[14px] font-semibold ${KIND_MARK[kind()].class}`}
          >
            {KIND_MARK[kind()].letter}
          </Text>
        )}
      </If>
      <If when={props.age}>
        <Text testID={`quick-age:${props.entry.path}`} class="flex-none text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
          {props.age}
        </Text>
      </If>
      <If when={props.selected}>
        <KeyCap label="↵" filled />
      </If>
    </Button>
  );
}

/** A command the palette lists: a registered one, or one of the palette's own with a word on its state. */
type PaletteCommand = AppCommand & { detail?: string };

/** The settings the palette changes in one step, listed once something is typed. */
function settingCommands(): PaletteCommand[] {
  const chosen = DESIGNED_THEMES.map((id) => themeById(id)).map((theme) => ({
    id: `theme.use.${theme.id}`,
    title: `Theme: ${theme.name}`,
    category: "View",
    detail: theme.id === activeThemeId() ? "current" : "",
    run: () => setThemeId(theme.id, { force: true }),
  }));
  return [
    ...chosen,
    {
      id: "appearance.system",
      title: "Theme: Follow the system's light and dark",
      category: "View",
      detail: appearance() === "system" ? "on" : "",
      run: () => setAppearance(appearance() === "system" ? (colorScheme() === "dark" ? "dark" : "light") : "system"),
    },
    {
      id: "fileIcons.toggle",
      title: "File icons: Comonad / Material",
      category: "View",
      keywords: ["theme"],
      run: () => setFileIconTheme(fileIconTheme() === "comonad" ? "material" : "comonad"),
    },
  ];
}

function keyLabel(command: AppCommand): string {
  const key = effectiveKey(command, keybindings());
  if (!key) return command.displayKey ?? "";
  try {
    return keymap.label(key);
  } catch {
    return key;
  }
}

function CommandRow(props: { entry: PaletteCommand; selected: boolean; testID: string; onPress: () => void }) {
  return (
    <Button
      testID={props.testID}
      accessibilityLabel={props.entry.title}
      accessibilityState={{ selected: props.selected }}
      focusable={false}
      onPress={props.onPress}
      class={`h-[34px] ${PALETTE_ROW_CLASS} ${props.selected ? "bg-accent" : ""}`}
    >
      <Text class="min-w-0 flex-1 line-clamp-1 text-(length:--text-sm) leading-[1.4286] text-foreground">{props.entry.title}</Text>
      <If when={props.entry.detail === "on"}>
        <KeyCap testID={`command-detail:${props.entry.id}`} label="on" filled />
      </If>
      <If when={props.entry.detail && props.entry.detail !== "on"}>
        <Text testID={`command-detail:${props.entry.id}`} class="flex-none text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
          {props.entry.detail}
        </Text>
      </If>
      <If when={keyLabel(props.entry)}>
        <KeyCap testID={`command-key:${props.entry.id}`} label={keyLabel(props.entry)} filled />
      </If>
    </Button>
  );
}

/**
 * The palette. `request.mode` says whether it opens on files or commands.
 * `recent` holds absolute paths, most recent first; `onOpen` gets the file's
 * relative path with "/" separators and the line from 0 when the query names
 * one. Commands run themselves.
 */
export function QuickOpen(props: {
  request: PaletteRequest;
  root?: string | null;
  files?: FileIndex | null;
  recent?: readonly string[];
  /** The files changed against the base, relative: their rows carry the change's letter. */
  changes?: () => readonly Change[];
  /** When the recent file at an absolute path was last opened. */
  openedAt?: (file: string) => number | undefined;
  onOpen?: (file: string, line: number | null) => void;
  onGoToLine?: (line: number, column: number | null) => void;
  onClose: () => void;
  /** The window the palette belongs to: its own registration of a window-scoped command runs. */
  windowId?: string;
}) {
  const query = signal(props.request.mode === "commands" ? ">" : "");
  const selected = signal(
    props.request.mode === "themes"
      ? Math.max(0, themes().findIndex((theme) => theme.id === activeThemeId()))
      : 0,
  );
  const results = signal<readonly RankedPath[]>([]);
  const loaded = signal(false);
  const themeMode = signal(props.request.mode === "themes");
  const lineMode = signal(props.request.mode === "line");
  // The theme to put back on Escape, and whether Enter or a press kept one.
  let previewFrom: string | null = props.request.mode === "themes" ? activeThemeId() : null;
  let themeKept = false;
  let previewed: string | null = null;
  const commandMode = computed(() => !themeMode() && !lineMode() && query().startsWith(">"));
  const commandQuery = computed(() => (commandMode() ? query().slice(1).trimStart() : ""));
  const parsed = computed(() => parseQuickQuery(commandMode() || lineMode() ? "" : query()));
  const recent = computed<RankedPath[]>(() =>
    (props.recent ?? []).map((file) => ({ path: relativePath(props.root ?? null, file), score: 0, positions: [] })),
  );
  // With a query, the ranked files and then a few recent ones it did not find;
  // without one, the recent files.
  const found = computed<readonly RankedPath[]>(() => (parsed().text.length === 0 ? [] : results()));
  const recentShown = computed<readonly RankedPath[]>(() => {
    if (parsed().text.length === 0) return recent();
    if (found().length === 0) return [];
    const listed = new Set(found().map((entry) => entry.path));
    return recent()
      .filter((entry) => !listed.has(entry.path))
      .slice(0, RECENT_SHOWN);
  });
  const fileRows = computed<readonly RankedPath[]>(() => [...found(), ...recentShown()]);
  const kinds = computed(() => new Map((props.changes?.() ?? []).map((change) => [change.path, change.kind])));
  const ageOf = (path: string) => {
    const at = props.openedAt?.(absoluteIn(props.root ?? "", path));
    return at === undefined ? "" : shortAge(Date.now() - at);
  };

  // The commands the query matches, and the ones run lately: first without a
  // query, else after the matches.
  const commandList = computed(() => {
    const none = { matched: [] as PaletteCommand[], lately: [] as PaletteCommand[] };
    if (!commandMode()) return none;
    const typed = commandQuery().length > 0;
    const registered: PaletteCommand[] = commands.visible(props.windowId);
    const ids = commands.recentIds().filter((id) => !OPENERS.has(id));
    // The settings lead, in their own order, when the query is in their words.
    const wanted = commandQuery().toLowerCase();
    const offered = typed
      ? settingCommands().filter((command) =>
          [command.title, ...(command.keywords ?? [])].some((word) => word.toLowerCase().includes(wanted)),
        )
      : [];
    const matched: PaletteCommand[] = [
      ...offered.map((command) => ({ ...command, score: 0, positions: [] })),
      ...matchingCommands(commandQuery(), registered, ids),
    ];
    if (!typed) {
      const lately = matched.filter((command) => ids.includes(command.id));
      return { matched: matched.slice(lately.length), lately };
    }
    if (matched.length === 0) return none;
    const listed = new Set(matched.map((command) => command.id));
    const lately = ids
      .filter((id) => !listed.has(id))
      .map((id) => registered.find((command) => command.id === id))
      .filter((command): command is PaletteCommand => command !== undefined)
      .slice(0, RECENT_COMMANDS_SHOWN);
    return { matched, lately };
  });
  /** The command rows in the order they are drawn, which is the order the keys move in. */
  const commandRows = computed<readonly PaletteCommand[]>(() => {
    const { matched, lately } = commandList();
    return commandQuery().length === 0 ? [...lately, ...matched] : [...matched, ...lately];
  });
  const count = computed(() =>
    lineMode() ? 0 : themeMode() ? themes().length : commandMode() ? commandRows().length : fileRows().length,
  );
  const at = computed(() => (count() === 0 ? 0 : Math.min(selected(), count() - 1)));
  const showFileSearch = computed(() => !commandMode() && !lineMode() && parsed().text.length > 0);
  const fileCount = computed(() => {
    results();
    if (!loaded() || !props.files) return "";
    const n = props.files.files().length;
    return `${n.toLocaleString("en-US")} ${n === 1 ? "file" : "files"}`;
  });

  let disposed = false;
  let generation = 0;
  let searchedVersion = -1;
  let ranker: PathRanker | null = null;
  let rankerVersion = -1;
  let timer: ReturnType<typeof setInterval> | undefined;
  let refreshing = false;
  let started = false;
  const restorePreview = () => {
    if (previewFrom !== null) {
      setThemeId(previewFrom, { persist: false });
      previewFrom = null;
      previewed = null;
    }
  };
  cleanup(() => {
    disposed = true;
    ranker?.dispose();
    ranker = null;
    if (timer !== undefined) clearInterval(timer);
    // Closing the palette without choosing restores the theme it previewed from.
    if (themeMode() && !themeKept) restorePreview();
  });

  /** The Rust ranker for the file list as it is now, reading it again when git changed it. */
  const ensureRanker = async (): Promise<PathRanker | null> => {
    if (!props.files) return null;
    if (ranker && rankerVersion === props.files.version()) return ranker;
    const version = props.files.version();
    ranker?.dispose();
    ranker = await openPathRanker(props.files.files());
    rankerVersion = version;
    return ranker;
  };

  const startSearch = (value: string) => {
    const nextGeneration = ++generation;
    const text = parseQuickQuery(value).text;
    if (lineMode() || value.startsWith(">") || text.length === 0 || !loaded() || !props.files) {
      results.set([]);
      return;
    }
    searchedVersion = props.files.version();
    void (async () => {
      try {
        const found = await ensureRanker();
        if (!found || disposed || nextGeneration !== generation) return;
        const matches = await found.rank(text, RESULT_LIMIT);
        if (disposed || nextGeneration !== generation) return;
        results.set(matches);
        if (selected() >= matches.length) selected.set(0);
      } catch (e) {
        if (!disposed && nextGeneration === generation) {
          console.warn("quick open", e);
          results.set([]);
        }
      }
    })();
  };

  // A list read before is shown at once; in a git folder git reads it again
  // in the background, and at most every REFRESH_MS while the palette stays open.
  const refresh = async () => {
    if (disposed || refreshing || !props.files || commandMode()) return;
    refreshing = true;
    try {
      await props.files.refresh();
      // The query may have changed while git ran: search the current one, never
      // the one the refresh started with.
      const current = query();
      if (!disposed && !current.startsWith(">") && props.files.version() !== searchedVersion && parseQuickQuery(current).text.length > 0) {
        startSearch(current);
      }
    } finally {
      refreshing = false;
    }
  };

  // The file list is read on the first file-mode use, not when the palette
  // opens on commands: cmd+shift+P shows commands without waiting for git.
  const startFiles = () => {
    if (started || !props.files) return;
    started = true;
    const files = props.files;
    const hadCache = files.loadedNow();
    void files.ensureLoaded().then(
      () => {
        if (disposed) return;
        loaded.set(true);
        startSearch(query());
        if (hadCache) void refresh();
        timer = setInterval(() => void refresh(), REFRESH_MS);
      },
      () => {
        if (!disposed) loaded.set(true);
      },
    );
  };
  effect(() => {
    if (!themeMode() && !commandMode() && !lineMode()) untracked(startFiles);
  });

  // Command+Shift+P or Command+P while the palette is open resets it to that mode.
  let requested = props.request.n;
  effect(() => {
    const request = props.request;
    if (request.n === requested) return;
    requested = request.n;
    // The request is handled as the key press that made it would.
    untracked(() => reset(request.mode));
  });
  const reset = (mode: typeof props.request.mode) => {
    if (mode === "themes") {
      if (!themeMode()) {
        themeKept = false;
        previewFrom = activeThemeId();
        themeMode.set(true);
        query.set("");
        selected.set(themes().findIndex((theme) => theme.id === activeThemeId()));
        if (selected() < 0) selected.set(0);
        previewed = null;
      }
      return;
    }
    if (themeMode()) {
      restorePreview();
      themeMode.set(false);
    }
    lineMode.set(mode === "line");
    themeKept = false;
    query.set(mode === "commands" ? ">" : "");
    selected.set(0);
    startSearch(query());
  };

  // Preview the selected theme as the list moves; Enter or a press keeps it.
  effect(() => {
    if (!themeMode()) return;
    const theme = themes()[at()];
    if (!theme || theme.id === previewed) return;
    previewed = theme.id;
    // The setting is the app's, not this effect's to follow.
    untracked(() => setThemeId(theme.id, { persist: false }));
  });

  const move = (step: 1 | -1) => {
    const total = count();
    if (total === 0) return;
    selected.update((i) => (i + step + total) % total);
  };

  const chooseTheme = (index: number) => {
    const theme = themes()[index];
    if (!theme) return;
    themeKept = true;
    previewFrom = null;
    setThemeId(theme.id, { force: true });
    props.onClose();
  };

  const choose = (index: number) => {
    if (lineMode()) {
      const target = parseGoToLine(query());
      if (!target) return;
      props.onClose();
      props.onGoToLine?.(target.line, target.column);
      return;
    }
    if (themeMode()) {
      chooseTheme(index);
      return;
    }
    if (commandMode()) {
      const command = commandRows()[index];
      if (!command) return;
      props.onClose();
      if (commands.unique(props.windowId).some((other) => other.id === command.id)) {
        commands.run(command.id, props.windowId);
        return;
      }
      // One of the palette's own, which the registry does not hold.
      commands.remember(command.id);
      void command.run(props.windowId ?? "main");
      return;
    }
    const entry = fileRows()[index];
    if (!entry || !props.onOpen) return;
    props.onOpen(entry.path, parsed().line);
  };

  keymap.bind(
    {
      down: () => move(1),
      up: () => move(-1),
      "ctrl+n": () => move(1),
      "ctrl+p": () => move(-1),
      enter: () => choose(at()),
      escape: () => {
        if (themeMode()) {
          restorePreview();
          themeKept = true;
        }
        props.onClose();
      },
    },
    { when: "always", overFocused: true },
  );
  // The `>` of command mode is drawn beside the field, not in it: Backspace on
  // the empty field goes back to the files.
  keymap.bind(
    "backspace",
    () => {
      if (!commandMode() || query() !== ">") return;
      query.set("");
      selected.set(0);
      startSearch("");
    },
    { when: "always", overFocused: true, passThrough: true, repeat: true },
  );

  const type = (value: string) => {
    // The field leaves out the `>` of command mode; one typed there again is the same one.
    const next = commandMode() ? `>${value.replace(/^>/, "")}` : value;
    // A leading `@` asks for the open file's symbols, as in VS Code.
    if (next === "@" && !lineMode() && commands.run("go.symbolInFile", props.windowId)) return;
    query.set(next);
    selected.set(0);
    startSearch(next);
  };
  const fileRow = (entry: () => RankedPath, index: () => number, testID: () => string, recentRow: boolean) => (
    <Row
      entry={entry()}
      testID={testID()}
      selected={index() === at()}
      change={kinds().get(entry().path)}
      age={recentRow ? ageOf(entry().path) : ""}
      onPress={() => choose(index())}
    />
  );
  const commandRow = (entry: () => PaletteCommand, index: () => number, testID: () => string) => (
    <CommandRow entry={entry()} testID={testID()} selected={index() === at()} onPress={() => choose(index())} />
  );
  // "Recently used" comes before the other commands without a query, and after
  // the matches with one.
  const lately = () => (
    <If when={commandList().lately.length > 0}>
      <SectionCaption title="Recently used" />
      <Each of={commandList().lately}>
        {(entry, i) =>
          commandRow(
            entry,
            () => (commandQuery().length === 0 ? i() : commandList().matched.length + i()),
            () => (commandQuery().length === 0 ? `command:${entry().id}` : `command-recent:${entry().id}`),
          )
        }
      </Each>
    </If>
  );

  return (
    <View
      testID={lineMode() ? "go-to-line" : themeMode() ? "theme-palette" : commandMode() ? "command-palette" : "quick-open"}
      class="absolute inset-0 items-center bg-black/20 pt-[76px]"
    >
      <View class={`w-[540px] ${CARD_CLASS}`}>
        <If when={themeMode()}>
          <View testID="theme-results">
            <SectionCaption title="Color theme" />
            <Each of={themes()}>
              {(theme, i) => (
                <Button
                  testID={`theme:${theme().id}`}
                  accessibilityLabel={theme().name}
                  accessibilityState={{ selected: i() === at() }}
                  onPress={() => chooseTheme(i())}
                  class={`h-[34px] ${PALETTE_ROW_CLASS} ${i() === at() ? "bg-accent" : ""}`}
                >
                  <View class="h-4 w-4 rounded-sm border border-border" style={{ backgroundColor: theme().light.background }} />
                  <View class="h-4 w-4 rounded-sm border border-border" style={{ backgroundColor: theme().dark.background }} />
                  <Text class="flex-1 text-(length:--text-sm) leading-[1.4286] text-foreground">{theme().name}</Text>
                  <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{theme().id === activeThemeId() ? "current" : ""}</Text>
                </Button>
              )}
            </Each>
          </View>
        </If>
        <If when={!themeMode()}>
          <View class="h-12 flex-row items-center gap-2.5 border-b border-border px-3.5">
            <If when={commandMode()} else={<Icon name="search" tone="muted" class="flex-none" />}>
              <Text testID="command-prompt" class="flex-none font-mono text-[15px] leading-[20px] text-primary">{">"}</Text>
            </If>
            <Input
              testID="quick-input"
              accessibilityLabel={lineMode() ? "Go to line" : commandMode() ? "Commands" : "Go to file"}
              class="min-w-0 flex-1 rounded-none border-0 bg-transparent px-0 py-1 text-[15px] leading-[20px] text-foreground focus:ring-0 focus-visible:ring-0"
              placeholder={lineMode() ? "Go to line or line:column" : commandMode() ? "Type a command…" : "Go to file"}
              value={commandMode() ? query().slice(1) : query()}
              autoFocus
              selectTextOnFocus={!commandMode() && !lineMode()}
              selectedRange={commandMode() ? { start: query().length - 1 } : undefined}
              autoCapitalize="none"
              autoCorrect={false}
              submitBehavior="submit"
              onChange={(e) => type(e.value)}
              onSubmit={() => choose(at())}
            />
            <If when={!commandMode() && !lineMode()}>
              <KeyCap label=":line" filled />
              <KeyCap label="@symbol" filled />
            </If>
          </View>
        </If>
        <If when={commandMode()}>
          <If when={commandRows().length > 0}>
            <Scroll scrollbar={themedScrollbar()} class="max-h-[420px]">
              <View testID="command-results">
                <If when={commandQuery().length === 0}>{lately()}</If>
                <If when={commandList().matched.length > 0}>
                  <SectionCaption title="Commands" />
                  <Each of={commandList().matched}>
                    {(entry, i) =>
                      commandRow(
                        entry,
                        () => (commandQuery().length === 0 ? commandList().lately.length + i() : i()),
                        () => `command:${entry().id}`,
                      )
                    }
                  </Each>
                </If>
                <If when={commandQuery().length > 0}>{lately()}</If>
              </View>
            </Scroll>
          </If>
          <If when={commandRows().length === 0}>
            <View class="flex-row items-center gap-2 px-3.5 py-4">
              <Icon name="search" tone="muted" />
              <Text testID="command-empty" class="text-(length:--text-sm) leading-[1.4286] text-muted-foreground">
                {commandQuery().length > 0 ? "No matching commands" : "No commands available"}
              </Text>
            </View>
          </If>
        </If>
        <If when={!themeMode() && !commandMode() && !lineMode()}>
          <If when={fileRows().length > 0}>
            <Scroll scrollbar={themedScrollbar()} class="max-h-[420px]">
              <View testID="quick-results">
                <If when={found().length > 0}>
                  <SectionCaption title="Files" />
                  <Each of={found()}>{(entry, i) => fileRow(entry, i, () => `quick:${entry().path}`, false)}</Each>
                </If>
                <If when={recentShown().length > 0}>
                  <SectionCaption title="Recent" />
                  <Each of={recentShown()}>
                    {(entry, i) =>
                      fileRow(
                        entry,
                        () => found().length + i(),
                        () => (parsed().text.length === 0 ? `quick:${entry().path}` : `quick-recent:${entry().path}`),
                        true,
                      )
                    }
                  </Each>
                </If>
              </View>
            </Scroll>
          </If>
          <If when={loaded() && showFileSearch() && fileRows().length === 0}>
            <View class="flex-row items-center gap-2 px-3.5 py-4">
              <Icon name="search" tone="muted" />
              <Text testID="quick-empty" class="text-(length:--text-sm) leading-[1.4286] text-muted-foreground">
                No matching files
              </Text>
            </View>
          </If>
        </If>
        <PaletteFooter
          testID="palette-footer"
          hints={
            lineMode()
              ? [{ key: "↵", label: "go" }, { key: "esc", label: "close" }]
              : themeMode()
                ? [{ key: "↑↓", label: "preview" }, { key: "↵", label: "keep" }, { key: "esc", label: "restore" }]
                : commandMode()
                  ? [{ key: "↵", label: "run" }, { key: "⌫", label: "back to files" }]
                  : [{ key: "↵", label: "open" }, { key: ">", label: "commands" }]
          }
          note={
            lineMode() || themeMode()
              ? ""
              : commandMode()
                ? `Keys follow the ${baseKeymap() === "vim" ? "Vim" : "VS Code"} keymap`
                : fileCount()
          }
        />
      </View>
    </View>
  );
}
