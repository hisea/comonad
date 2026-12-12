// Quick Open (cmd+P) and the command palette (cmd+shift+P): one small palette
// over the window. It filters the open folder's files by fuzzy path, and
// commands by the same fuzzy matcher; typing `>` switches to commands and
// deleting it switches back, as in VS Code.

import { cleanup, computed, effect, keymap, Scroll, signal, Text, View } from "nsh";
import { themedScrollbar } from "../app/scrollbars";
import { Button, Input } from "nsh/base";
import { relativePath } from "../code/CodeView";
import { commands, type CommandMatch, matchingCommands } from "../app/commands";
import { keybindings } from "../keybindings/store";
import { effectiveKey } from "../keybindings/model";
import { parseGoToLine } from "../editor/goToLine";
import { activeThemeId, setThemeId } from "../app/settings";
import { FileIcon } from "../files/FileIcon";
import { Icon } from "../app/Icon";
import { themes } from "../app/theme";
import { RESULT_LIMIT, type RankedPath } from "./fuzzy";
import { openPathRanker, type PathRanker } from "./pathRank";
import { type FileIndex, parseQuickQuery } from "./fileIndex";
import type { PaletteRequest } from "../app/palette";

/** How often an open palette reads the git file list again. */
const REFRESH_MS = 5_000;

interface Segment {
  text: string;
  match: boolean;
  index: number;
}

/** `path` cut into plain and matched runs, for highlighting. */
function segmentsOf(path: string, positions: readonly number[]): Segment[] {
  if (positions.length === 0) return [{ text: path, match: false, index: 0 }];
  const segments: Segment[] = [];
  let at = 0;
  let i = 0;
  while (i < positions.length) {
    const start = positions[i];
    let end = start;
    while (i + 1 < positions.length && positions[i + 1] === end + 1) {
      i++;
      end = positions[i];
    }
    if (start > at) segments.push({ text: path.slice(at, start), match: false, index: segments.length });
    segments.push({ text: path.slice(start, end + 1), match: true, index: segments.length });
    at = end + 1;
    i++;
  }
  if (at < path.length) segments.push({ text: path.slice(at), match: false, index: segments.length });
  return segments;
}

function MatchedText(props: { text: string; positions: readonly number[]; testIDPrefix?: string; class?: string }) {
  return (
    <Text class={props.class}>
      <Each of={segmentsOf(props.text, props.positions)}>
        {(segment) =>
          segment().match ? (
            <Text
              testID={props.testIDPrefix ? `${props.testIDPrefix}:${segment().index}` : undefined}
              class="rounded-sm bg-find text-foreground"
            >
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

function Row(props: { entry: RankedPath; selected: boolean; onPress: () => void }) {
  const name = props.entry.path.slice(props.entry.path.lastIndexOf("/") + 1);
  return (
    <Button
      testID={`quick:${props.entry.path}`}
      accessibilityLabel={props.entry.path}
      accessibilityState={{ selected: props.selected }}
      focusable={false}
      onPress={props.onPress}
      class={`w-full flex-row items-center gap-2 rounded-sm px-3 py-1.5 text-left transition-colors duration-150 ease-out hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset ${
        props.selected ? "bg-accent" : ""
      }`}
    >
      <FileIcon testID={`quick-icon:${props.entry.path}`} name={name} />
      <MatchedText
        text={props.entry.path}
        positions={props.entry.positions}
        testIDPrefix={`quick-match:${props.entry.path}`}
        class="line-clamp-1 flex-1 text-(length:--text-sm) leading-[1.4286] text-foreground"
      />
    </Button>
  );
}

function CommandRow(props: { entry: CommandMatch; selected: boolean; onPress: () => void }) {
  return (
    <Button
      testID={`command:${props.entry.id}`}
      accessibilityLabel={props.entry.title}
      accessibilityState={{ selected: props.selected }}
      focusable={false}
      onPress={props.onPress}
      class={`w-full flex-row items-center gap-3 rounded-sm px-3 py-1.5 text-left hover:bg-accent ${
        props.selected ? "bg-accent" : ""
      }`}
    >
      <MatchedText
        text={props.entry.title}
        positions={props.entry.positions}
        testIDPrefix={`command-match:${props.entry.id}`}
        class="line-clamp-1 flex-1 text-(length:--text-sm) leading-[1.4286] text-foreground"
      />
      <Text testID={`command-category:${props.entry.id}`} class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
        {props.entry.category}
      </Text>
      <Text testID={`command-key:${props.entry.id}`} class="w-20 text-right text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
        {(() => {
          const key = effectiveKey(props.entry, keybindings());
          if (!key) return props.entry.displayKey ?? "";
          try {
            return keymap.label(key);
          } catch {
            return key;
          }
        })()}
      </Text>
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
  const recentFiles = computed<readonly RankedPath[]>(() => (parsed().text.length === 0 ? recent() : results()));
  const shownCommands = computed<readonly CommandMatch[]>(() =>
    commandMode() ? matchingCommands(commandQuery(), commands.visible(props.windowId), commands.recentIds()) : [],
  );
  const count = computed(() =>
    lineMode() ? 0 : themeMode() ? themes().length : commandMode() ? shownCommands().length : recentFiles().length,
  );
  const at = computed(() => (count() === 0 ? 0 : Math.min(selected(), count() - 1)));
  const showFileSearch = computed(() => !commandMode() && !lineMode() && parsed().text.length > 0);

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
    if (!themeMode() && !commandMode() && !lineMode()) startFiles();
  });

  // Command+Shift+P or Command+P while the palette is open resets it to that mode.
  let requested = props.request.n;
  effect(() => {
    const request = props.request;
    if (request.n === requested) return;
    requested = request.n;
    if (request.mode === "themes") {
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
    lineMode.set(request.mode === "line");
    themeKept = false;
    query.set(request.mode === "commands" ? ">" : "");
    selected.set(0);
    startSearch(query());
  });

  // Preview the selected theme as the list moves; Enter or a press keeps it.
  effect(() => {
    if (!themeMode()) return;
    const theme = themes()[at()];
    if (!theme || theme.id === previewed) return;
    previewed = theme.id;
    setThemeId(theme.id, { persist: false });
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
      const command = shownCommands()[index];
      if (!command) return;
      props.onClose();
      commands.run(command.id, props.windowId);
      return;
    }
    const entry = recentFiles()[index];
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

  return (
    <View
      testID={lineMode() ? "go-to-line" : themeMode() ? "theme-palette" : commandMode() ? "command-palette" : "quick-open"}
      class="absolute inset-0 items-center bg-black/20 pt-14"
    >
      <View class="w-[560px] overflow-hidden rounded-md border border-border bg-background shadow-lg">
        <If when={themeMode()}>
          <View testID="theme-results" class="py-1">
            <View class="border-b border-border px-3 py-2">
              <Text class="text-(length:--text-sm) leading-[1.4286] font-medium text-foreground">Color theme</Text>
            </View>
            <Each of={themes()}>
              {(theme, i) => (
                <Button
                  testID={`theme:${theme().id}`}
                  accessibilityLabel={theme().name}
                  accessibilityState={{ selected: i() === at() }}
                  onPress={() => chooseTheme(i())}
                  class={`w-full flex-row items-center gap-2 rounded-sm px-3 py-1.5 text-left transition-colors duration-150 ease-out hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset ${
                    i() === at() ? "bg-accent" : ""
                  }`}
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
          <View class="border-b border-border px-3 py-2">
            <Input
            testID="quick-input"
            accessibilityLabel={lineMode() ? "Go to line" : commandMode() ? "Commands" : "Go to file"}
            class="w-full rounded-sm border border-input px-2 py-1 text-(length:--text-sm) leading-[1.4286] text-foreground"
            placeholder={lineMode() ? "Go to line or line:column" : commandMode() ? "Type a command…" : "Go to file (path:line) · > commands"}
            value={query()}
            autoFocus
            selectTextOnFocus={!commandMode() && !lineMode()}
            selectedRange={commandMode() ? { start: query().length } : undefined}
            autoCapitalize="none"
            autoCorrect={false}
            submitBehavior="submit"
            onChange={(e) => {
              query.set(e.value);
              selected.set(0);
              startSearch(e.value);
            }}
            onSubmit={() => choose(at())}
          />
          </View>
        </If>
        <If when={commandMode()}>
          <If when={shownCommands().length > 0}>
            <Scroll scrollbar={themedScrollbar()} class="max-h-80">
              <View testID="command-results" class="py-1">
                <Each of={shownCommands()}>
                  {(entry, i) => (
                    <CommandRow entry={entry()} selected={i() === at()} onPress={() => choose(i())} />
                  )}
                </Each>
              </View>
            </Scroll>
          </If>
          <If when={shownCommands().length === 0}>
            <View class="flex-row items-center gap-2 px-3 py-4">
              <Icon name="search" tone="muted" />
              <Text testID="command-empty" class="text-(length:--text-sm) leading-[1.4286] text-muted-foreground">
                {commandQuery().length > 0 ? "No matching commands" : "No commands available"}
              </Text>
            </View>
          </If>
        </If>
        <If when={!themeMode() && !commandMode() && !lineMode()}>
          <If when={recentFiles().length > 0}>
            <Scroll scrollbar={themedScrollbar()} class="max-h-80">
              <View testID="quick-results" class="py-1">
                <Each of={recentFiles()}>
                  {(entry, i) => (
                    <Row entry={entry()} selected={i() === at()} onPress={() => choose(i())} />
                  )}
                </Each>
              </View>
            </Scroll>
          </If>
          <If when={loaded() && showFileSearch() && recentFiles().length === 0}>
            <View class="flex-row items-center gap-2 px-3 py-4">
              <Icon name="search" tone="muted" />
              <Text testID="quick-empty" class="text-(length:--text-sm) leading-[1.4286] text-muted-foreground">
                No matching files
              </Text>
            </View>
          </If>
        </If>
        <View class="border-t border-border px-3 py-1.5">
          <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
            {lineMode()
              ? "Enter go · Esc close"
              : themeMode()
                ? "↑↓ preview · Enter keep · Esc restore"
                : commandMode()
                  ? "↑↓ move · Enter run · Esc close"
                  : "↑↓ move · Enter open · Esc close"}
          </Text>
        </View>
      </View>
    </View>
  );
}
