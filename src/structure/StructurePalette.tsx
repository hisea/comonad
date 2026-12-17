// Go to Symbol in File and in Folder, and the list of definitions or
// references when there are several: a field over a list, in the palette's
// place. Matching and ranking happen in `comonad-native`.

import { cleanup, computed, effect, keymap, List, type ListRef, signal, Text, View, linkedSignal, untracked } from "nsh";
import { Button, Input } from "nsh/base";
import { type OutlineSymbol, Structure, SymbolIndex } from "comonad-native";
import { Icon, iconSize } from "../app/Icon";
import type { PaletteRequest } from "../app/palette";
import { themedScrollbar } from "../app/scrollbars";
import { Highlighted } from "./Highlighted";
import type { FolderIndex } from "./folderIndex";
import { kindGroup, kindIcon } from "./kinds";
import { locations } from "./navigation";
import { openStructure } from "./store";

/** The most results a symbol search lists. */
export const SYMBOL_LIMIT = 200;

const ROW_HEIGHT = 28;
const VISIBLE_ROWS = 12;

interface Item {
  key: string;
  testID: string;
  kind: string;
  label: string;
  positions: readonly number[];
  detail: string;
  /** The heading over it, when it is the first of its group. */
  group: string;
  go: () => void;
}

export function StructurePalette(props: {
  request: PaletteRequest;
  windowId: string;
  /** The folder's index, asked for when the folder's symbols are. */
  folderIndex: () => FolderIndex;
  /** Goes to a place of the file with structure (its absolute path). */
  onGoInFile: (file: string, line: number, column: number) => void;
  /** Goes to a place by a path relative to the folder. */
  onGoInFolder: (relative: string, line: number, column: number) => void;
  onClose: () => void;
}) {
  const mode = () => props.request.mode;
  // A new request starts over.
  const request = computed(() => props.request.n);
  const query = linkedSignal(() => {
    request();
    return "";
  });
  const items = linkedSignal((): readonly Item[] => {
    request();
    return [];
  });
  const status = linkedSignal(() => {
    request();
    return "";
  });
  // And a new query at its best match.
  const selected = linkedSignal(() => {
    query();
    request();
    return 0;
  });

  let generation = 0;
  cleanup(() => generation++);

  const fileSymbols = async (text: string, mine: number) => {
    const structure = openStructure(props.windowId);
    if (!structure) return;
    await structure.flush();
    const [all, matches] = await Promise.all([
      Structure.outline(structure.session),
      Structure.findSymbols(structure.session, text, SYMBOL_LIMIT),
    ]);
    if (mine !== generation) return;
    let previous = "";
    items.set(
      matches.map((match) => {
        const s: OutlineSymbol = all[match.index];
        const group = kindGroup(s.kind);
        const first = group !== previous;
        previous = group;
        return {
          key: `${match.index}`,
          testID: `symbol:${s.name}`,
          kind: s.kind,
          label: s.name,
          positions: match.positions,
          detail: `${s.line + 1}`,
          group: first ? group : "",
          go: () => props.onGoInFile(structure.file, s.line, s.column),
        };
      }),
    );
    status.set(matches.length === 0 ? "No matching symbols" : "");
  };

  const folderSymbols = async (text: string, mine: number) => {
    const index = props.folderIndex();
    status.set("Indexing the folder…");
    await index.ready;
    const hits = await SymbolIndex.search(index.id, text, SYMBOL_LIMIT);
    if (mine !== generation) return;
    items.set(
      hits.map((h) => ({
        key: `${h.path}:${h.line}:${h.column}`,
        testID: `symbol:${h.name}`,
        kind: h.kind,
        label: h.name,
        positions: h.positions,
        detail: `${h.container ? `${h.container} · ` : ""}${h.path}:${h.line + 1}`,
        group: "",
        go: () => props.onGoInFolder(h.path, h.line, h.column),
      })),
    );
    status.set(hits.length === 0 ? "No matching symbols" : "");
  };

  const found = computed(() => {
    const list = locations(props.windowId);
    const text = query().trim().toLowerCase();
    if (!list) return [];
    return list.items
      .filter((item) => text === "" || `${item.path} ${item.label}`.toLowerCase().includes(text))
      .map(
        (item): Item => ({
          key: item.key,
          testID: `location:${item.path}:${item.line}`,
          kind: item.kind,
          label: item.label,
          positions: [],
          detail: `${item.path}:${item.line + 1}`,
          group: "",
          go: () => props.onGoInFolder(item.path, item.line, item.column),
        }),
      );
  });

  effect(() => {
    const text = query().trim();
    const which = mode();
    request();
    const mine = ++generation;
    if (which === "locations") return;
    // The search is a step of its own: what it says as it starts is not followed.
    untracked(() => {
      void (which === "symbols" ? fileSymbols(text, mine) : folderSymbols(text, mine)).catch((e) => {
        console.warn("symbols", e);
        if (mine === generation) status.set("The symbols could not be read");
      });
    });
  });

  const shown = computed(() => (mode() === "locations" ? found() : items()));
  const at = computed(() => Math.min(selected(), Math.max(0, shown().length - 1)));
  let list: ListRef | undefined;
  const move = (step: 1 | -1) => {
    const total = shown().length;
    if (total === 0) return;
    selected.set((at() + step + total) % total);
    list?.scrollToIndex({ index: at(), viewPosition: 0.5, animated: false });
  };
  const choose = (item: Item | undefined) => {
    if (!item) return;
    props.onClose();
    item.go();
  };

  keymap.bind(
    {
      down: () => move(1),
      up: () => move(-1),
      "ctrl+n": () => move(1),
      "ctrl+p": () => move(-1),
      enter: () => choose(shown()[at()]),
      escape: () => props.onClose(),
    },
    { when: "always", overFocused: true },
  );

  const title = () =>
    mode() === "locations"
      ? (locations(props.windowId)?.title ?? "")
      : mode() === "symbols"
        ? "Go to Symbol in File"
        : "Go to Symbol in Folder";

  return (
    <View testID="structure-palette" class="absolute inset-0 items-center bg-black/20 pt-14">
      <View class="w-[560px] overflow-hidden rounded-md border border-border bg-background shadow-lg">
        <View class="gap-1.5 border-b border-border px-3 py-2">
          <Text testID="structure-title" class="text-(length:--text-xs) leading-[1.3333] font-medium text-muted-foreground">
            {title()}
          </Text>
          <Input
            testID="structure-input"
            accessibilityLabel={title()}
            placeholder={mode() === "locations" ? "Filter" : "Type a symbol's name"}
            value={query()}
            autoFocus
            autoCapitalize="none"
            autoCorrect={false}
            submitBehavior="submit"
            onChange={(e) => {
              query.set(e.value);
              selected.set(0);
            }}
            onSubmit={() => choose(shown()[at()])}
            class="w-full rounded-sm border border-input px-2 py-1 text-(length:--text-sm) leading-[1.4286] text-foreground"
          />
        </View>
        <If
          when={shown().length > 0}
          else={
            <Text testID="structure-empty" class="px-3 py-3 text-(length:--text-sm) leading-[1.4286] text-muted-foreground">
              {status() || "Nothing matches"}
            </Text>
          }
        >
          <List
            ref={(r) => (list = r)}
            testID="structure-list"
            scrollbar={themedScrollbar()}
            each={shown()}
            keyExtractor={(item) => item.key}
            style={{ height: Math.min(VISIBLE_ROWS, shown().length + shown().filter((i) => i.group).length) * ROW_HEIGHT + 8 }}
            contentClass="py-1"
          >
            {(item, i) => (
              <View>
                <If when={item().group}>
                  <Text
                    testID={`symbol-group:${item().group}`}
                    class="px-3 pt-1.5 text-[10px] leading-[1.4] font-semibold text-muted-foreground"
                  >
                    {item().group}
                  </Text>
                </If>
                <Button
                  testID={item().testID}
                  accessibilityLabel={`${item().label} ${item().detail}`}
                  accessibilityState={{ selected: i() === at() }}
                  focusable={false}
                  onPress={() => choose(item())}
                  class={`w-full flex-row items-center gap-2 rounded-sm px-3 py-1 text-left hover:bg-accent ${
                    i() === at() ? "bg-accent" : ""
                  }`}
                >
                  <If when={item().kind !== ""}>
                    <Icon name={kindIcon(item().kind)} size={iconSize() * 0.85} />
                  </If>
                  <Highlighted
                    text={item().label}
                    positions={item().positions}
                    class="min-w-0 flex-1 line-clamp-1 text-(length:--text-sm) leading-[1.4286] text-foreground"
                  />
                  <Text class="shrink-0 line-clamp-1 max-w-[280px] text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
                    {item().detail}
                  </Text>
                </Button>
              </View>
            )}
          </List>
        </If>
        <View class="border-t border-border px-3 py-1.5">
          <Text testID="structure-hint" class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
            {mode() === "locations" ? "Found by name, not by a language server · ↑↓ move · Enter go · Esc close" : "↑↓ move · Enter go · Esc close"}
          </Text>
        </View>
      </View>
    </View>
  );
}
