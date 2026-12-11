// Search in file contents: the query, its modes and globs, and the matching
// lines grouped by file (fuzzy matches stay in rank order). A result opens
// its file at its line with the match selected. The search reads the folder
// and never writes it.

import { batch, cleanup, computed, effect, keymap, Scroll, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { absoluteIn } from "../annotations/paths";
import type { Git } from "../diff/git";
import { codeInputStyle } from "../app/fonts";
import type { FileIndex } from "./fileIndex";
import {
  folderSearchSource,
  SEARCH_DEBOUNCE_MS,
  SEARCH_HIT_LIMIT,
  type SearchHit,
  type SearchRequest,
  type SearchSource,
  searchFolder,
} from "./search";

/** What the code view should select when it opens a search result. */
export interface SearchSelection {
  /** The first UTF-16 unit of the match in its line. */
  start: number;
  /** The end of the match in its line, not included. */
  end: number;
}

interface Group {
  file: string;
  hits: SearchHit[];
}

/** A row's text with its match highlighted. */
function HitText(props: { hit: SearchHit; class?: string; testID?: string }) {
  const before = () => props.hit.text.slice(0, props.hit.matchStart);
  const match = () => props.hit.text.slice(props.hit.matchStart, props.hit.matchEnd);
  const after = () => props.hit.text.slice(props.hit.matchEnd);
  return (
    <Text class={props.class}>
      <Text>{before()}</Text>
      <Text
        testID={props.testID}
        class="rounded-sm bg-amber-300/60 text-foreground dark:bg-amber-400/30"
      >
        {match()}
      </Text>
      <Text>{after()}</Text>
    </Text>
  );
}

function HitRow(props: { hit: SearchHit; fuzzy: boolean; onOpen: () => void }) {
  const hit = () => props.hit;
  return (
    <Button
      testID={`search-result:${hit().file}:${hit().line}`}
      accessibilityLabel={`${hit().file}:${hit().line + 1}`}
      onPress={props.onOpen}
      class="w-full gap-0.5 px-3 py-1 text-left hover:bg-accent"
    >
      <If when={props.fuzzy}>
        <Text class="line-clamp-1 text-(length:--text-xs) leading-[1.3333] text-foreground">
          {`${hit().file}:${hit().line + 1}`}
        </Text>
      </If>
      <Text class="line-clamp-1 text-(length:--text-xs) leading-[1.3333] text-muted-foreground" style={codeInputStyle()}>
        <If when={!props.fuzzy}>
          <Text class="text-muted-foreground">{`${hit().line + 1}  `}</Text>
        </If>
        <HitText hit={hit()} testID={`search-match:${hit().file}:${hit().line}`} />
      </Text>
    </Button>
  );
}

function Toggle(props: { testID: string; label: string; on: boolean; disabled?: boolean; onPress: () => void }) {
  return (
    <Button
      testID={props.testID}
      accessibilityLabel={props.label}
      accessibilityState={{ checked: props.on, disabled: props.disabled }}
      disabled={props.disabled}
      onPress={props.onPress}
      class={`rounded-sm border border-border px-1.5 py-0.5 hover:bg-accent ${
        props.on ? "bg-accent" : ""
      } ${props.disabled ? "opacity-50" : ""}`}
    >
      <Text class={`text-(length:--text-xs) leading-[1.3333] ${props.on ? "text-foreground" : "text-muted-foreground"}`}>
        {props.label}
      </Text>
    </Button>
  );
}

/**
 * The Search in Files panel. `onOpen` gets a file's absolute path, its line
 * (from 0) and the match to select; `onClose` hides the panel.
 */
export function SearchPanel(props: {
  root: string;
  files: FileIndex;
  git: Git | null;
  /** What the query starts as (a #tag pressed in a note), or null. */
  initialQuery?: string | null;
  onOpen: (file: string, line: number, selection: SearchSelection) => void;
  onClose: () => void;
  /** What is searched instead of the folder on disk (a branch's files). */
  source?: SearchSource;
}) {
  const query = signal(props.initialQuery ?? "");
  const matchCase = signal(false);
  const wholeWord = signal(false);
  const regex = signal(false);
  // Fuzzy is the default: a line matches when the query's characters do.
  const fuzzy = signal(true);
  const globs = signal("");
  const hits = signal<readonly SearchHit[]>([]);
  const scanned = signal(0);
  const done = signal(true);
  const capped = signal(false);
  const error = signal<string | null>(null);
  const searching = computed(() => query().trim().length > 0 && !done() && error() === null);

  const source = props.source ?? folderSearchSource(props.root, props.files, props.git);
  let input: { focus(): void } | undefined;
  const refocus = () => setTimeout(() => input?.focus(), 0);

  let generation = 0;
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => {
    disposed = true;
    clearTimeout(timer);
  });

  const request = (): SearchRequest => ({
    query: query(),
    matchCase: matchCase(),
    wholeWord: wholeWord(),
    regex: regex(),
    fuzzy: fuzzy(),
    globs: globs(),
  });

  const run = async (mine: number, asked: SearchRequest) => {
    if (disposed || mine !== generation) return;
    const outcome = await searchFolder(source, asked, {
      update: (update) => {
        if (disposed || mine !== generation) return;
        batch(() => {
          hits.set(update.hits);
          scanned.set(update.scanned);
          done.set(update.done);
          capped.set(update.capped);
        });
      },
      cancelled: () => disposed || mine !== generation,
    });
    if (disposed || mine !== generation) return;
    if (outcome.state === "error") {
      batch(() => {
        error.set(outcome.message);
        done.set(true);
      });
    }
  };

  /** Cancels the search under way, clears the panel and starts the next after the pause. */
  const schedule = () => {
    const mine = ++generation;
    clearTimeout(timer);
    batch(() => {
      hits.set([]);
      scanned.set(0);
      done.set(false);
      capped.set(false);
      error.set(null);
    });
    if (query().trim().length === 0) {
      done.set(true);
      return;
    }
    const asked = request();
    timer = setTimeout(() => void run(mine, asked), SEARCH_DEBOUNCE_MS);
  };

  // A tag pressed in a note while the panel is open asks for it.
  effect(() => {
    const start = props.initialQuery;
    if (start === null || start === undefined || start === "" || start === query()) return;
    query.set(start);
    schedule();
    refocus();
  });

  const groups = (): Group[] => {
    if (fuzzy()) return [];
    const byFile = new Map<string, SearchHit[]>();
    for (const hit of hits()) {
      const list = byFile.get(hit.file);
      if (list) list.push(hit);
      else byFile.set(hit.file, [hit]);
    }
    return [...byFile].map(([file, list]) => ({ file, hits: list }));
  };

  const status = computed(() => {
    if (query().trim().length === 0) return "Type to search the folder's text files";
    if (error()) return error()!;
    const count = hits().length;
    const results = `${count}${capped() ? "+" : ""} ${count === 1 ? "result" : "results"}`;
    if (searching()) return scanned() > 0 ? `${results} · searching ${scanned()} files` : `${results} · searching`;
    return scanned() > 0 ? `${results} in ${scanned()} files` : results;
  });

  const open = (hit: SearchHit) => {
    props.onOpen(absoluteIn(props.root, hit.file), hit.line, {
      start: hit.column,
      end: hit.column + hit.length,
    });
  };

  const toggleFuzzy = () => {
    if (fuzzy()) fuzzy.set(false);
    else batch(() => {
      fuzzy.set(true);
      regex.set(false);
    });
    schedule();
    refocus();
  };
  const toggleRegex = () => {
    if (regex()) regex.set(false);
    else batch(() => {
      regex.set(true);
      fuzzy.set(false);
    });
    schedule();
    refocus();
  };

  // Escape closes the panel while it is shown; the input keeps its own keys otherwise.
  keymap.bind("escape", () => props.onClose(), { when: "always", overFocused: true });

  return (
    <View testID="search-files-panel" class="flex-1">
      <View class="flex-row items-center gap-2 border-b border-border px-3 py-1.5">
        <Text class="flex-1 text-(length:--text-sm) leading-[1.4286] font-medium text-foreground">Search in Files</Text>
        <Button
          testID="search-files-close"
          accessibilityLabel="Close search"
          onPress={props.onClose}
          class="rounded-sm px-2 py-0.5 hover:bg-accent"
        >
          <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">×</Text>
        </Button>
      </View>
      <View class="border-b border-border px-3 py-1.5">
        <Input
          testID="search-files-input"
          ref={(r) => (input = r)}
          accessibilityLabel="Search in files"
          class="w-full rounded-sm border border-input px-2 py-1 text-(length:--text-sm) leading-[1.4286] text-foreground"
          style={codeInputStyle()}
          placeholder="Search in files"
          value={query()}
          autoFocus
          autoCapitalize="none"
          autoCorrect={false}
          onChange={(e) => {
            query.set(e.value);
            schedule();
          }}
          onSubmit={() => {
            const first = hits()[0];
            if (first) open(first);
          }}
        />
        <View class="mt-1 flex-row flex-wrap gap-1">
          <Toggle testID="search-toggle-case" label="Match case" on={matchCase()} onPress={() => {
            matchCase.update((value) => !value);
            schedule();
            refocus();
          }} />
          <Toggle testID="search-toggle-word" label="Whole word" on={wholeWord()} onPress={() => {
            if (wholeWord()) wholeWord.set(false);
            else batch(() => {
              wholeWord.set(true);
              fuzzy.set(false);
            });
            schedule();
            refocus();
          }} />
          <Toggle testID="search-toggle-regex" label="Regex" on={regex()} onPress={toggleRegex} />
          <Toggle testID="search-toggle-fuzzy" label="Fuzzy" on={fuzzy()} onPress={toggleFuzzy} />
        </View>
        <Input
          testID="search-globs-input"
          accessibilityLabel="Files to include or exclude"
          class="mt-1 w-full rounded-sm border border-input px-2 py-1 text-(length:--text-xs) leading-[1.3333] text-foreground"
          placeholder="Include/exclude: src/**, !**/*.test.ts"
          value={globs()}
          autoCapitalize="none"
          autoCorrect={false}
          onChange={(e) => {
            globs.set(e.value);
            schedule();
          }}
        />
        <Text testID="search-files-status" class="mt-1 text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
          {status()}
        </Text>
        <If when={capped()}>
          <Text testID="search-files-capped" class="mt-1 text-(length:--text-xs) leading-[1.3333] text-amber-700 dark:text-amber-300">
            {`Showing the first ${SEARCH_HIT_LIMIT.toLocaleString("en-US")} matches; narrow the search.`}
          </Text>
        </If>
      </View>
      <If when={hits().length > 0}>
        <Scroll class="flex-1">
          <View class="py-1">
            <If when={fuzzy()}>
              <Each of={hits()}>
                {(hit) => <HitRow hit={hit()} fuzzy onOpen={() => open(hit())} />}
              </Each>
            </If>
            <If when={!fuzzy()}>
              <Each of={groups()}>
                {(group) => (
                  <View>
                    <Text
                      testID={`search-file:${group().file}`}
                      class="block px-3 py-1 text-(length:--text-xs) leading-[1.3333] font-medium text-foreground"
                    >
                      {group().file}
                    </Text>
                    <Each of={group().hits}>
                      {(hit) => <HitRow hit={hit()} fuzzy={false} onOpen={() => open(hit())} />}
                    </Each>
                  </View>
                )}
              </Each>
            </If>
          </View>
        </Scroll>
      </If>
      <If when={query().trim().length > 0 && done() && error() === null && hits().length === 0}>
        <Text testID="search-files-empty" class="px-3 py-2 text-(length:--text-sm) leading-[1.4286] text-muted-foreground">
          No matches
        </Text>
      </If>
    </View>
  );
}
