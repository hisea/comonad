// Search in files: a query over the open folder's text files, its results
// opened in the code view. It reads the files; it never writes them.

import { cleanup, computed, keymap, Scroll, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { absoluteIn } from "../annotations/paths";
import { codeInputStyle } from "../app/fonts";
import { readFileContent } from "../files/file";
import type { FileIndex } from "./fileIndex";

/** The most results a search shows. */
export const SEARCH_HIT_LIMIT = 200;
/** The most files a search reads. */
export const SEARCH_FILE_LIMIT = 2_000;
/** How long typing waits before the files are read. */
const DEBOUNCE_MS = 150;

export interface SearchHit {
  /** The file's path in the folder, with "/" separators. */
  file: string;
  /** The line, from 0. */
  line: number;
  /** The line's text, trimmed for the row. */
  text: string;
}

/** The matching lines of `text`, at most `limit`. */
export function findLines(text: string, query: string, limit: number = SEARCH_HIT_LIMIT): { line: number; text: string }[] {
  const needle = query.toLowerCase();
  const out: { line: number; text: string }[] = [];
  if (needle.length === 0) return out;
  const lines = text.split("\n");
  for (let i = 0; i < lines.length && out.length < limit; i++) {
    if (lines[i].toLowerCase().includes(needle)) {
      const trimmed = lines[i].trim();
      out.push({ line: i, text: trimmed.length > 180 ? `${trimmed.slice(0, 180)}…` : trimmed });
    }
  }
  return out;
}

/**
 * The Search in Files panel: the query and its results. `onOpen` gets a file's
 * absolute path and line (from 0); `onClose` hides the panel.
 */
export function SearchPanel(props: {
  root: string;
  files: FileIndex;
  onOpen: (file: string, line: number) => void;
  onClose: () => void;
}) {
  const query = signal("");
  const hits = signal<readonly SearchHit[]>([]);
  const scanned = signal(0);
  const done = signal(false);
  const searching = computed(() => query().trim().length > 0 && !done());

  let generation = 0;
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => {
    disposed = true;
    clearTimeout(timer);
  });

  const search = async (value: string) => {
    const next = ++generation;
    const text = value.trim();
    if (text.length === 0) {
      hits.set([]);
      scanned.set(0);
      done.set(false);
      return;
    }
    hits.set([]);
    scanned.set(0);
    done.set(false);
    await props.files.ensureLoaded();
    if (disposed || next !== generation) return;
    const all = props.files.files();
    const found: SearchHit[] = [];
    let read = 0;
    for (let i = 0; i < all.length && read < SEARCH_FILE_LIMIT && found.length < SEARCH_HIT_LIMIT; i++) {
      if (disposed || next !== generation) return;
      const content = await readFileContent(absoluteIn(props.root, all[i]));
      if (disposed || next !== generation) return;
      if (content.kind !== "text") continue;
      read++;
      for (const hit of findLines(content.text, text, SEARCH_HIT_LIMIT - found.length)) {
        found.push({ file: all[i], ...hit });
      }
      if (i % 25 === 0) {
        scanned.set(read);
        hits.set([...found]);
      }
    }
    if (disposed || next !== generation) return;
    scanned.set(read);
    hits.set(found);
    done.set(true);
  };

  const change = (value: string) => {
    query.set(value);
    clearTimeout(timer);
    timer = setTimeout(() => void search(value), DEBOUNCE_MS);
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
          accessibilityLabel="Search in files"
          class="w-full rounded-sm border border-input px-2 py-1 text-(length:--text-sm) leading-[1.4286] text-foreground"
          style={codeInputStyle()}
          placeholder="Search in files"
          value={query()}
          autoFocus
          autoCapitalize="none"
          autoCorrect={false}
          onChange={(e) => change(e.value)}
        />
        <Text testID="search-files-status" class="mt-1 text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
          {query().trim().length === 0
            ? "Type to search the folder's text files"
            : `${hits().length}${hits().length >= SEARCH_HIT_LIMIT ? "+" : ""} ${hits().length === 1 ? "result" : "results"}${
                searching() ? ` · searching ${scanned()} files` : done() ? ` in ${scanned()} files` : ""
              }`}
        </Text>
      </View>
      <If when={hits().length > 0}>
        <Scroll class="flex-1">
          <View class="py-1">
            <Each of={hits()}>
              {(hit) => (
                <Button
                  testID={`search-result:${hit().file}:${hit().line}`}
                  accessibilityLabel={`${hit().file}:${hit().line + 1}`}
                  onPress={() => props.onOpen(absoluteIn(props.root, hit().file), hit().line)}
                  class="w-full gap-0.5 px-3 py-1 text-left hover:bg-accent"
                >
                  <Text class="line-clamp-1 text-(length:--text-xs) leading-[1.3333] text-foreground">{`${hit().file}:${hit().line + 1}`}</Text>
                  <Text class="line-clamp-1 text-(length:--text-xs) leading-[1.3333] text-muted-foreground" style={codeInputStyle()}>
                    {hit().text}
                  </Text>
                </Button>
              )}
            </Each>
          </View>
        </Scroll>
      </If>
      <If when={query().trim().length > 0 && done() && hits().length === 0}>
        <Text testID="search-files-empty" class="px-3 py-2 text-(length:--text-sm) leading-[1.4286] text-muted-foreground">
          No matches
        </Text>
      </If>
    </View>
  );
}
