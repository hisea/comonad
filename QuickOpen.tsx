// Quick Open (cmd+P): a small palette over the window. It filters the open
// folder's files by fuzzy path, keeps recent files first while the query is
// empty, and opens the chosen file at a `path:line` when one is typed.

import { cleanup, computed, keymap, Scroll, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { relativePath } from "./CodeView";
import { rankPaths, RESULT_LIMIT, type RankedPath, searchPaths } from "./fuzzy";
import { type FileIndex, parseQuickQuery } from "./fileIndex";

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

function Row(props: { entry: RankedPath; selected: boolean; onPress: () => void }) {
  return (
    <Button
      testID={`quick:${props.entry.path}`}
      accessibilityLabel={props.entry.path}
      accessibilityState={{ selected: props.selected }}
      focusable={false}
      onPress={props.onPress}
      class={`w-full flex-row items-center rounded-sm px-3 py-1.5 text-left hover:bg-accent ${
        props.selected ? "bg-accent" : ""
      }`}
    >
      <Text class="line-clamp-1 flex-1 text-sm text-foreground">
        <Each of={segmentsOf(props.entry.path, props.entry.positions)}>
          {(segment) =>
            segment().match ? (
              <Text
                testID={`quick-match:${props.entry.path}:${segment().index}`}
                class="rounded-sm bg-amber-300/60 text-foreground dark:bg-amber-400/30"
              >
                {segment().text}
              </Text>
            ) : (
              <Text>{segment().text}</Text>
            )
          }
        </Each>
      </Text>
    </Button>
  );
}

/**
 * The Quick Open palette. `recent` holds absolute paths, most recent first;
 * `onOpen` gets the file's relative path with "/" separators and the line
 * from 0 when the query names one.
 */
export function QuickOpen(props: {
  root: string;
  files: FileIndex;
  recent: readonly string[];
  onOpen: (file: string, line: number | null) => void;
  onClose: () => void;
}) {
  const query = signal("");
  const selected = signal(0);
  const results = signal<readonly RankedPath[]>([]);
  const loaded = signal(false);
  const parsed = computed(() => parseQuickQuery(query()));
  const recent = computed<RankedPath[]>(() =>
    props.recent.map((file) => ({ path: relativePath(props.root, file), score: 0, positions: [] })),
  );
  const shown = computed<readonly RankedPath[]>(() => (parsed().text.length === 0 ? recent() : results()));
  const at = computed(() => Math.min(selected(), Math.max(0, shown().length - 1)));

  let disposed = false;
  let generation = 0;
  let searchedVersion = -1;
  let cancel: () => void = () => {};
  let timer: ReturnType<typeof setInterval> | undefined;
  let refreshing = false;
  cleanup(() => {
    disposed = true;
    cancel();
    if (timer !== undefined) clearInterval(timer);
  });

  const startSearch = (value: string) => {
    const nextGeneration = ++generation;
    cancel();
    cancel = () => {};
    const text = parseQuickQuery(value).text;
    if (text.length === 0 || !loaded()) {
      results.set([]);
      return;
    }
    searchedVersion = props.files.version();
    const paths = props.files.files();
    if (paths.length <= 5_000) {
      results.set(rankPaths(text, paths, RESULT_LIMIT, props.files.lowerFiles()));
      return;
    }
    cancel = searchPaths(
      text,
      paths,
      (matches) => {
        if (disposed || nextGeneration !== generation) return;
        results.set(matches);
        if (selected() >= matches.length) selected.set(0);
      },
      { limit: RESULT_LIMIT, lowerPaths: props.files.lowerFiles(), chunk: 5_000 },
    );
  };

  // A list read before is shown at once; in a git folder git reads it again
  // in the background, and at most every REFRESH_MS while the palette stays open.
  const refresh = async () => {
    if (disposed || refreshing) return;
    refreshing = true;
    try {
      await props.files.refresh();
      // The query may have changed while git ran: search the current one, never
      // the one the refresh started with.
      const current = query();
      if (!disposed && props.files.version() !== searchedVersion && parseQuickQuery(current).text.length > 0) {
        startSearch(current);
      }
    } finally {
      refreshing = false;
    }
  };

  const hadCache = props.files.loadedNow();
  void props.files.ensureLoaded().then(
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

  const move = (step: 1 | -1) => {
    const count = shown().length;
    if (count === 0) return;
    selected.update((i) => (i + step + count) % count);
  };

  const choose = (index: number) => {
    const entry = shown()[index];
    if (!entry) return;
    props.onOpen(entry.path, parsed().line);
  };

  keymap.bind(
    {
      down: () => move(1),
      up: () => move(-1),
      "ctrl+n": () => move(1),
      "ctrl+p": () => move(-1),
      enter: () => choose(at()),
      escape: () => props.onClose(),
    },
    { when: "always", overFocused: true },
  );

  return (
    <View testID="quick-open" class="absolute inset-0 items-center bg-black/20 pt-14">
      <View class="w-[560px] overflow-hidden rounded-md border border-border bg-background shadow-lg">
        <View class="border-b border-border px-3 py-2">
          <Input
            testID="quick-input"
            accessibilityLabel="Go to file"
            class="w-full rounded-sm border border-input px-2 py-1 text-sm text-foreground"
            placeholder="Go to file (path:line)"
            value={query()}
            autoFocus
            selectTextOnFocus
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
        <If when={shown().length > 0}>
          <Scroll class="max-h-80">
            <View testID="quick-results" class="py-1">
              <Each of={shown()}>
                {(entry, i) => (
                  <Row entry={entry()} selected={i() === at()} onPress={() => choose(i())} />
                )}
              </Each>
            </View>
          </Scroll>
        </If>
        <If when={loaded() && parsed().text.length > 0 && shown().length === 0}>
          <View class="px-3 py-4">
            <Text testID="quick-empty" class="text-sm text-muted-foreground">
              No matching files
            </Text>
          </View>
        </If>
        <View class="border-t border-border px-3 py-1.5">
          <Text class="text-xs text-muted-foreground">↑↓ move · Enter open · Esc close</Text>
        </View>
      </View>
    </View>
  );
}
