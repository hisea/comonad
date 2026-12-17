// The Outline view: the open file's definitions as a tree (for Markdown, its
// headings). It follows the caret, has a filter, folds a branch of the tree
// with its chevron, and a press goes to the definition. The rows are a
// virtualized list, so a large file makes only the rows in view.

import { cleanup, computed, effect, List, type ListRef, signal, Text, untracked, View, linkedSignal } from "nsh";
import { Button, Input } from "nsh/base";
import { type OutlineSymbol, Structure } from "comonad-native";
import { Icon, iconSize } from "../app/Icon";
import { themedScrollbar } from "../app/scrollbars";
import { SidebarTitle } from "../app/SidebarTitle";
import { kindIcon, kindLetter } from "./kinds";
import { type FileStructure, symbolAt } from "./store";

/** A row's height, by which the compact outline is sized. */
const ROW_HEIGHT = 24;

interface Row {
  /** Stays the same through edits elsewhere, so a folded branch stays folded. */
  key: string;
  /** Its name with those of its holders, which folding goes by. */
  path: string;
  index: number;
  symbol: OutlineSymbol;
  parent: boolean;
}

export function OutlinePanel(props: {
  structure: FileStructure | null;
  onGo: (file: string, line: number, column: number) => void;
  onClose: () => void;
}) {
  return (
    <View testID="outline-panel" class="flex-1">
      <SidebarTitle testID="outline-header" title="Outline" onClose={props.onClose} />
      <Outline structure={props.structure} onGo={props.onGo} />
    </View>
  );
}

/** The outline's filter and tree, under the Outline view's title or in the Links view. */
export function Outline(props: {
  structure: FileStructure | null;
  onGo: (file: string, line: number, column: number) => void;
  /** Without the filter, and only as tall as its rows, up to `maxHeight`. */
  compact?: { maxHeight: number };
}) {
  const query = signal("");
  const folded = signal<ReadonlySet<string>>(new Set());
  const symbols = computed(() => props.structure?.symbols() ?? []);
  const filtering = computed(() => query().trim() !== "" && !!props.structure && symbols().length > 0);
  // The last matches stay while the next are found, and go with the filter.
  const matches = linkedSignal((): ReadonlySet<number> | null => {
    filtering();
    return null;
  });

  let generation = 0;
  effect(() => {
    const text = query().trim();
    const all = symbols();
    const structure = props.structure;
    const mine = ++generation;
    if (text === "" || !structure || all.length === 0) return;
    void Structure.filterOutline(structure.session, text)
      .then((found) => {
        if (mine === generation) matches.set(new Set(found));
      })
      .catch((e) => console.warn("outline filter", e));
  });

  const rows = computed((): Row[] => {
    const all = symbols();
    const only = matches();
    const closed = folded();
    const out: Row[] = [];
    const names: string[] = [];
    let hiddenBelow = Infinity;
    for (let i = 0; i < all.length; i++) {
      const symbol = all[i];
      names.length = symbol.depth;
      const path = `${names.join("/")}/${symbol.kind}:${symbol.name}`;
      names.push(symbol.name);
      if (symbol.depth > hiddenBelow) continue;
      hiddenBelow = Infinity;
      if (only && !only.has(i)) continue;
      // A filtered tree shows every match, folded or not.
      if (!only && closed.has(path)) hiddenBelow = symbol.depth;
      out.push({ key: `${path}@${i}`, path, index: i, symbol, parent: (all[i + 1]?.depth ?? 0) > symbol.depth });
    }
    return out;
  });

  const caretLine = computed(() => props.structure?.caret().line ?? 0);
  /** The shown row of the definition the caret is in, or of its nearest shown holder. */
  const current = computed(() => {
    const line = caretLine();
    if (symbolAt(symbols(), line) < 0) return -1;
    const shown = rows();
    let found = -1;
    for (let i = 0; i < shown.length; i++) {
      const s = shown[i].symbol;
      if (s.startLine <= line && line <= s.endLine) found = i;
    }
    return found;
  });
  let list: ListRef | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(timer));
  effect(() => {
    if (current() < 0) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      const index = untracked(current);
      if (index >= 0) list?.scrollToIndex({ index, viewPosition: 0.5, animated: false });
    }, 30);
  });

  const toggle = (path: string) => {
    folded.update((set) => {
      const next = new Set(set);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const empty = () => {
    if (!props.structure || props.structure.language() === "") return "This file has no outline.";
    if (symbols().length === 0) return "No symbols";
    return "No matching symbols";
  };

  // A note's headings under Links read as a list of names: no marks, no line numbers.
  const plain = () => !!props.compact && /\.(md|markdown)$/i.test(props.structure?.file ?? "");

  // A code file's outline under Links: a letter for what each definition is.
  const lettered = () => !!props.compact && !plain();

  return (
    <View
      class={props.compact ? "flex-none" : "flex-1"}
      style={props.compact ? { height: Math.min(props.compact.maxHeight, Math.max(1, rows().length) * ROW_HEIGHT + 8) } : undefined}
    >
      <View class={props.compact ? "hidden" : "px-2 py-1.5"}>
        <Input
          testID="outline-filter"
          accessibilityLabel="Filter symbols"
          placeholder="Filter"
          value={query()}
          autoCapitalize="none"
          autoCorrect={false}
          onChange={(e) => query.set(e.value)}
          class="w-full rounded-sm border border-input px-2 py-0.5 text-(length:--text-sm) leading-[1.4286] text-foreground"
        />
      </View>
      <If
        when={rows().length > 0}
        else={
          <Text testID="outline-empty" class="px-3 py-2 text-(length:--text-sm) leading-[1.4286] text-muted-foreground">
            {empty()}
          </Text>
        }
      >
        <List
          ref={(r) => (list = r)}
          testID="outline-list"
          scrollbar={themedScrollbar()}
          each={rows()}
          keyExtractor={(row) => row.key}
          class="flex-1"
          contentClass="py-1"
        >
          {(row, i) => (
            <View
              class={`mx-1 flex-row items-center gap-1 rounded-sm pr-2 ${i() === current() && !plain() ? "bg-accent" : ""}`}
              style={{ paddingLeft: 4 + row().symbol.depth * 12 }}
            >
              <If when={row().parent && !plain()} else={<View style={{ width: plain() ? 6 : iconSize() * 0.75 }} />}>
                {/* Under Links the chevron shows on hover, or while the branch is folded. */}
                <Button
                  testID={`outline-toggle:${row().symbol.name}`}
                  accessibilityLabel={`${folded().has(row().path) ? "Expand" : "Collapse"} ${row().symbol.name}`}
                  focusable={false}
                  onPress={() => toggle(row().path)}
                  class={`rounded-sm hover:bg-accent ${lettered() && !folded().has(row().path) ? "opacity-0 hover:opacity-100" : ""}`}
                >
                  <Icon name={folded().has(row().path) ? "chevron-right" : "chevron-down"} size={iconSize() * 0.75} />
                </Button>
              </If>
              <Button
                testID={`outline:${row().symbol.name}`}
                accessibilityLabel={`${row().symbol.kind} ${row().symbol.name}, line ${row().symbol.line + 1}`}
                accessibilityState={{ selected: i() === current() }}
                onPress={() => {
                  const s = row().symbol;
                  if (props.structure) props.onGo(props.structure.file, s.line, s.column);
                }}
                class="min-w-0 flex-1 flex-row items-center gap-1.5 rounded-sm py-0.5 hover:bg-accent"
              >
                <If when={lettered()}>
                  <Text class={`w-4 flex-none font-mono text-[10px] leading-[14px] font-semibold ${kindLetter(row().symbol.kind).class}`}>
                    {kindLetter(row().symbol.kind).letter}
                  </Text>
                </If>
                <If when={!plain() && !lettered()}>
                  <Icon name={kindIcon(row().symbol.kind)} size={iconSize() * 0.85} />
                </If>
                <Text class={`min-w-0 flex-1 line-clamp-1 text-(length:--text-sm) leading-[1.4286] ${plain() && i() === current() ? "font-medium text-primary" : "text-foreground"}`}>
                  {row().symbol.name}
                </Text>
                <If when={!plain()}>
                  <Text class="flex-none text-(length:--text-xs) leading-[1.3333] tabular-nums text-muted-foreground">
                    {`${row().symbol.line + 1}`}
                  </Text>
                </If>
              </Button>
            </View>
          )}
        </List>
      </If>
    </View>
  );
}
