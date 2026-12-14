// Search in file contents: the query, its modes and globs, and the matching
// lines grouped by file, each group folding away (with fuzzy matching the
// files come in the order of their best match). A result opens its file at its
// line with the match selected. The search reads the folder and never writes it.

import { batch, cleanup, computed, effect, keymap, platform, Scroll, signal, Text, View } from "nsh";
import { Icon, iconSize } from "../app/Icon";
import { themedScrollbar } from "../app/scrollbars";
import { Button, Input } from "nsh/base";
import { SidebarTitle } from "../app/SidebarTitle";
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

/** A result row's font: the code font, a point smaller, as the mock sets it. */
function rowFont() {
  const font = codeInputStyle();
  return { ...font, fontSize: font.fontSize - 1 };
}

/** A row's text with its match highlighted; the line's indentation is left out. */
function HitText(props: { hit: SearchHit; current: boolean; testID: string }) {
  const indent = () => Math.min(props.hit.text.length - props.hit.text.trimStart().length, props.hit.matchStart);
  const before = () => props.hit.text.slice(indent(), props.hit.matchStart);
  const match = () => props.hit.text.slice(props.hit.matchStart, props.hit.matchEnd);
  const after = () => props.hit.text.slice(props.hit.matchEnd);
  return (
    <Text class="min-w-0 flex-1 line-clamp-1 font-mono leading-[16px] text-foreground" style={rowFont()}>
      <Text>{before()}</Text>
      <Text testID={props.testID} class={`rounded-sm text-foreground ${props.current ? "bg-find-current" : "bg-find"}`}>
        {match()}
      </Text>
      <Text>{after()}</Text>
    </Text>
  );
}

function HitRow(props: { hit: SearchHit; current: boolean; onOpen: () => void }) {
  const hit = () => props.hit;
  return (
    <Button
      testID={`search-result:${hit().file}:${hit().line}`}
      accessibilityLabel={`${hit().file}:${hit().line + 1}`}
      onPress={props.onOpen}
      class={`w-full flex-row items-center gap-2.5 pl-[30px] pr-3 py-1 text-left hover:bg-accent ${props.current ? "bg-accent" : ""}`}
    >
      <Text class="min-w-[22px] flex-none text-right font-mono leading-[16px] tabular-nums text-muted-foreground" style={rowFont()}>
        {`${hit().line + 1}`}
      </Text>
      <HitText hit={hit()} current={props.current} testID={`search-match:${hit().file}:${hit().line}`} />
    </Button>
  );
}

/** A file's heading: its name, its folder, how many matches it has; a press folds them away. */
function FileHeading(props: { group: Group; folded: boolean; first: boolean; onPress: () => void }) {
  const slash = () => props.group.file.lastIndexOf("/");
  return (
    <Button
      testID={`search-file:${props.group.file}`}
      accessibilityLabel={props.group.file}
      accessibilityState={{ expanded: !props.folded }}
      onPress={props.onPress}
      class={`w-full flex-row items-center gap-1.5 px-3 pb-1.5 text-left hover:bg-accent ${props.first ? "pt-1.5" : "pt-2.5"}`}
    >
      <Icon name={props.folded ? "chevron-right" : "chevron-down"} tone="muted" size={iconSize() * 0.75} class="flex-none" />
      <Text
        class={`flex-none max-w-[60%] line-clamp-1 text-(length:--text-sm) leading-[16px] font-medium ${props.folded ? "text-muted-foreground" : "text-foreground"}`}
      >
        {props.group.file.slice(slash() + 1)}
      </Text>
      <Text class="min-w-0 flex-1 line-clamp-1 text-(length:--text-xs) leading-[16px] text-muted-foreground">
        {slash() < 0 ? "" : props.group.file.slice(0, slash())}
      </Text>
      <Text testID={`search-file-count:${props.group.file}`} class="flex-none text-(length:--text-xs) leading-[16px] tabular-nums text-muted-foreground">
        {`${props.group.hits.length}`}
      </Text>
    </Button>
  );
}

/** A mode of the search, a small button inside the query field. */
function Toggle(props: { testID: string; glyph: string; label: string; on: boolean; onPress: () => void }) {
  return (
    <Button
      testID={props.testID}
      accessibilityLabel={props.label}
      accessibilityState={{ checked: props.on }}
      focusable={false}
      onPress={props.onPress}
      class={`h-[22px] w-[22px] flex-none items-center justify-center rounded ${props.on ? "bg-primary-fill" : "hover:bg-accent"}`}
    >
      <Text
        class={`text-[11px] leading-[14px] ${props.on ? "font-semibold text-primary-fill-foreground" : "text-muted-foreground"}`}
      >
        {props.glyph}
      </Text>
    </Button>
  );
}

const FIELD_CLASS =
  "min-w-0 flex-1 h-[26px] rounded-md border border-input bg-chrome px-2 py-0 text-(length:--text-xs) leading-[16px] text-foreground";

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
  /** The fuzzy toggle: the window's, so it is as it was left when the panel is reopened. */
  fuzzy?: ReturnType<typeof signal<boolean>>;
}) {
  const query = signal(props.initialQuery ?? "");
  const matchCase = signal(false);
  const wholeWord = signal(false);
  const regex = signal(false);
  // Exact unless the window has turned fuzzy matching on: then a line matches
  // when the query's characters do.
  const fuzzy = props.fuzzy ?? signal(false);
  const include = signal("");
  const exclude = signal("");
  // The files folded away, and the result last opened (else the first one).
  const folded = signal<ReadonlySet<string>>(new Set());
  const opened = signal<SearchHit | null>(null);
  const focused = signal(false);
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
    // Every pattern of the Exclude field is left out, with or without its "!".
    globs: [
      include(),
      ...exclude()
        .split(",")
        .map((part) => part.trim().replace(/^!/, ""))
        .filter((part) => part !== "")
        .map((part) => `!${part}`),
    ].join(","),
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
      folded.set(new Set<string>());
      opened.set(null);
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

  const groups = computed<Group[]>(() => {
    const byFile = new Map<string, SearchHit[]>();
    for (const hit of hits()) {
      const list = byFile.get(hit.file);
      if (list) list.push(hit);
      else byFile.set(hit.file, [hit]);
    }
    return [...byFile].map(([file, list]) => ({ file, hits: list }));
  });
  const current = computed(() => opened() ?? groups()[0]?.hits[0] ?? null);

  /** The totals beside the panel's name. */
  const totals = computed(() => {
    if (query().trim().length === 0 || error()) return "";
    const count = `${hits().length}${capped() ? "+" : ""}`;
    if (searching()) return scanned() > 0 ? `${count} · searching ${scanned()} files` : `${count} · searching`;
    const files = groups().length;
    return `${count} in ${files} ${files === 1 ? "file" : "files"}`;
  });

  const open = (hit: SearchHit) => {
    opened.set(hit);
    props.onOpen(absoluteIn(props.root, hit.file), hit.line, {
      start: hit.column,
      end: hit.column + hit.length,
    });
  };
  const fold = (file: string) => {
    const next = new Set(folded());
    if (!next.delete(file)) next.add(file);
    folded.set(next);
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

  const toggleCase = () => {
    matchCase.update((value) => !value);
    schedule();
    refocus();
  };
  const toggleWord = () => {
    if (wholeWord()) wholeWord.set(false);
    else batch(() => {
      wholeWord.set(true);
      fuzzy.set(false);
    });
    schedule();
    refocus();
  };

  return (
    <View testID="search-files-panel" class="flex-1">
      <SidebarTitle testID="search-header" title="Search" badge={totals()} badgeTestID="search-files-status" onClose={props.onClose} />
      <View class="gap-2 border-b border-border px-3 py-2.5">
        <View
          class={`h-[30px] flex-row items-center gap-1.5 rounded-[7px] border bg-chrome pl-[9px] pr-1.5 ${focused() ? "border-primary" : "border-input"}`}
        >
          <Icon name="search" tone="muted" size={iconSize() * 0.875} class="flex-none" />
          <Input
            testID="search-files-input"
            ref={(r) => (input = r)}
            accessibilityLabel="Search in files"
            class="min-w-0 flex-1 h-[26px] rounded-none border-0 bg-transparent px-0 py-0 text-(length:--text-sm) leading-[18px] text-foreground focus:ring-0 focus-visible:ring-0"
            style={codeInputStyle()}
            placeholder="Search"
            value={query()}
            autoFocus
            autoCapitalize="none"
            autoCorrect={false}
            onFocus={() => focused.set(true)}
            onBlur={() => focused.set(false)}
            onChange={(e) => {
              query.set(e.value);
              schedule();
            }}
            onSubmit={() => {
              const first = hits()[0];
              if (first) open(first);
            }}
          />
          <Toggle testID="search-toggle-case" glyph="Aa" label="Match case" on={matchCase()} onPress={toggleCase} />
          <Toggle testID="search-toggle-word" glyph="ab" label="Whole word" on={wholeWord()} onPress={toggleWord} />
          <Toggle testID="search-toggle-regex" glyph=".*" label="Regex" on={regex()} onPress={toggleRegex} />
          <Toggle testID="search-toggle-fuzzy" glyph="~" label="Fuzzy" on={fuzzy()} onPress={toggleFuzzy} />
        </View>
        <View class="flex-row gap-1.5">
          <Input
            testID="search-globs-input"
            accessibilityLabel="Files to include"
            class={FIELD_CLASS}
            placeholder="Include: src/**"
            value={include()}
            autoCapitalize="none"
            autoCorrect={false}
            onChange={(e) => {
              include.set(e.value);
              schedule();
            }}
          />
          <Input
            testID="search-exclude-input"
            accessibilityLabel="Files to exclude"
            class={FIELD_CLASS}
            placeholder="Exclude"
            value={exclude()}
            autoCapitalize="none"
            autoCorrect={false}
            onChange={(e) => {
              exclude.set(e.value);
              schedule();
            }}
          />
        </View>
        <If when={capped()}>
          <Text testID="search-files-capped" class="text-(length:--text-xs) leading-[1.3333] text-amber-700 dark:text-amber-300">
            {`Showing the first ${SEARCH_HIT_LIMIT.toLocaleString("en-US")} matches; narrow the search.`}
          </Text>
        </If>
        <If when={error()}>
          <Text testID="search-files-error" class="text-(length:--text-xs) leading-[1.3333] text-destructive">
            {error()!}
          </Text>
        </If>
      </View>
      <View class="min-h-0 flex-1">
        <If when={hits().length > 0}>
          <Scroll scrollbar={themedScrollbar()} class="flex-1">
            <View class="py-1.5">
              <Each of={groups()} key={(group) => group.file}>
                {(group, i) => (
                  <View>
                    <FileHeading group={group()} folded={folded().has(group().file)} first={i() === 0} onPress={() => fold(group().file)} />
                    <If when={!folded().has(group().file)}>
                      <Each of={group().hits}>
                        {(hit) => <HitRow hit={hit()} current={current() === hit()} onOpen={() => open(hit())} />}
                      </Each>
                    </If>
                  </View>
                )}
              </Each>
            </View>
          </Scroll>
        </If>
        <If when={query().trim().length > 0 && done() && error() === null && hits().length === 0}>
          <Text testID="search-files-empty" class="px-3 py-2 text-(length:--text-sm) leading-[1.4286] text-muted-foreground">
            No matches
          </Text>
        </If>
      </View>
      <View class="border-t border-border px-3.5 py-2.5">
        <Text testID="search-files-footer" class="text-(length:--text-xs) leading-[1.4] text-muted-foreground">
          {`Folder search finds; replace works in one file (${keymap.label(platform.os === "macos" ? "mod+alt+f" : "ctrl+h")}).`}
        </Text>
      </View>
    </View>
  );
}
