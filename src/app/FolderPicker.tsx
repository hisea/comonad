// Switch Folder: a Quick Open style popover over the window that lists the
// recent folders and switches to one. Opened by Command+R (Ctrl+Shift+R off
// macOS) or the palette.

import { cleanup, computed, effect, keymap, Scroll, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { openPathRanker } from "../search/pathRank";
import { storeDir } from "./folder";
import { Icon } from "./Icon";
import { CARD_CLASS, PALETTE_ROW_CLASS, PaletteFooter } from "./PaletteParts";
import {
  forgetFolder,
  loadRecentFolders,
  RECENT_HISTORY,
  recentFolders,
  type RecentFolder,
  shortenHome,
} from "./recentFolders";
import { themedScrollbar } from "./scrollbars";

const SUB_CLASS = "text-(length:--text-xs) leading-[1.3333] text-muted-foreground";
const NAME_CLASS = "text-(length:--text-sm) leading-[1.4286] text-foreground";
const keys = (keystroke: string) => keymap.label(keystroke).replace("↩", "↵");

/**
 * The picker over the window showing `folder`, which is left out.
 * `onFolder(path, newWindow)` switches to a folder, `onOpenFolder` asks for
 * another one.
 */
export function FolderPicker(props: {
  folder: string;
  onClose: () => void;
  onFolder: (folder: string, newWindow: boolean) => void;
  onOpenFolder: () => void;
}) {
  const query = signal("");
  const selected = signal(0);
  const loaded = signal(false);
  // What the ranker found, and for which query.
  const ranked = signal<{ query: string; texts: readonly string[] }>({ query: "", texts: [] });

  const others = computed(() => (loaded() ? recentFolders().filter((item) => item.folder !== props.folder) : []));
  // What the ranker is asked for. It ranks whole paths, so that the home
  // directory's parts are found and two users' folders stay two; a leading "~",
  // as the rows write a home directory, keeps the folders under one.
  const asked = computed(() => {
    const text = query().trim();
    const home = /^~(?=\/|$)/.test(text);
    return { needle: home ? text.slice(1) : text, home };
  });
  const rows = computed<readonly RecentFolder[]>(() => {
    const { needle, home } = asked();
    const byPath = new Map(others().map((item) => [item.folder, item]));
    const found = needle === "" ? others() : ranked().texts.flatMap((text) => byPath.get(text) ?? []);
    return home ? found.filter((item) => shortenHome(item.folder) !== item.folder) : found;
  });
  // The row after the folders is "Open Folder…".
  const at = computed(() => Math.min(selected(), rows().length));

  // The list is read again, so a folder that is gone is not offered. Quick
  // Open's native matcher then ranks the paths, whose last part is the name.
  let closed = false;
  const ranker = loadRecentFolders(storeDir()).then(() => {
    loaded.set(true);
    return openPathRanker(others().map((item) => item.folder));
  });
  cleanup(() => {
    closed = true;
    void ranker.then((r) => r.dispose());
  });

  /** Settles once the rows are those of the current query. */
  let pending: Promise<unknown> = ranker;
  effect(() => {
    const { needle } = asked();
    if (needle === "") return;
    pending = ranker.then(async (r) => {
      if (closed || needle !== asked().needle) return;
      const found = await r.rank(needle, RECENT_HISTORY);
      if (!closed && needle === asked().needle) ranked.set({ query: needle, texts: found.map((entry) => entry.path) });
    });
  });
  const current = () => loaded() && (asked().needle === "" || ranked().query === asked().needle);

  const move = (step: 1 | -1) => {
    const count = rows().length + 1;
    selected.set((at() + step + count) % count);
  };

  /** Switches to the row at `index`, by default the selected one. */
  const choose = (newWindow: boolean, index?: number) => {
    if (closed) return;
    // A key that came before the rows it asks for waits for them.
    if (!current()) {
      void pending.then(() => choose(newWindow, index));
      return;
    }
    const item = rows()[index ?? at()];
    closed = true;
    props.onClose();
    if (item) props.onFolder(item.folder, newWindow);
    else props.onOpenFolder();
  };

  const remove = () => {
    const item = current() ? rows()[at()] : undefined;
    if (item) void forgetFolder(item.folder, storeDir());
  };

  keymap.bind(
    {
      down: () => move(1),
      up: () => move(-1),
      "ctrl+n": () => move(1),
      "ctrl+p": () => move(-1),
      enter: () => choose(false),
      "mod+enter": () => choose(true),
      "mod+backspace": remove,
      escape: () => props.onClose(),
    },
    { when: "always", overFocused: true },
  );

  return (
    <View testID="folder-picker" class="absolute inset-0 items-center bg-black/20 pt-[76px]">
      <View class={`w-[540px] ${CARD_CLASS}`}>
        <View class="h-12 flex-row items-center gap-2.5 border-b border-border px-3.5">
          <Icon name="search" tone="muted" class="flex-none" />
          <Input
            testID="folder-input"
            accessibilityLabel="Switch folder"
            class="min-w-0 flex-1 rounded-none border-0 bg-transparent px-0 py-1 text-[15px] leading-[20px] text-foreground focus:ring-0 focus-visible:ring-0"
            placeholder="Recent folder"
            value={query()}
            autoFocus
            autoCapitalize="none"
            autoCorrect={false}
            submitBehavior="submit"
            onChange={(e) => {
              query.set(e.value);
              selected.set(0);
            }}
            onSubmit={() => choose(false)}
          />
        </View>
        <Scroll scrollbar={themedScrollbar()} class="max-h-[420px]">
          <View testID="folder-results">
            <Each of={rows()} key={(item) => item.folder}>
              {(item, i) => (
                <Button
                  testID={`switch-folder:${item().folder}`}
                  accessibilityLabel={item().name}
                  accessibilityState={{ selected: i() === at() }}
                  tooltip={item().folder}
                  onPress={() => choose(false, i())}
                  class={`h-[34px] ${PALETTE_ROW_CLASS} ${i() === at() ? "bg-accent" : ""}`}
                >
                  <Icon name={item().vault ? "book" : "folder"} tone="muted" class="flex-none" />
                  <Text class={`line-clamp-1 flex-none max-w-[280px] ${NAME_CLASS}`}>{item().name}</Text>
                  <Text class={`min-w-0 flex-1 line-clamp-1 text-right ${SUB_CLASS}`}>{item().detail}</Text>
                </Button>
              )}
            </Each>
            <If when={current() && rows().length === 0}>
              <Text testID="folder-empty" class={`px-3.5 py-2 ${SUB_CLASS}`}>
                {query().trim() ? "No matching folders" : "No other recent folders"}
              </Text>
            </If>
            <Button
              testID="switch-folder-open"
              accessibilityLabel="Open Folder…"
              accessibilityState={{ selected: at() === rows().length }}
              onPress={() => choose(false, rows().length)}
              class={`h-[34px] ${PALETTE_ROW_CLASS} ${at() === rows().length ? "bg-accent" : ""}`}
            >
              <Icon name="folder" tone="muted" class="flex-none" />
              <Text class={NAME_CLASS}>Open Folder…</Text>
            </Button>
          </View>
        </Scroll>
        <PaletteFooter
          testID="folder-footer"
          hints={[
            { key: keys("enter"), label: "switch" },
            { key: keys("mod+enter"), label: "new window" },
            { key: keys("mod+backspace"), label: "remove" },
          ]}
        />
      </View>
    </View>
  );
}
