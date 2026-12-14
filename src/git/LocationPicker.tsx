// The worktree and branch picker: one Quick Open style popover over the
// window, opened by the location pill, Command+Shift+B or the palette. The
// native module reads, groups, orders and ranks the rows off the UI thread;
// this file draws the rows it hands back and runs the chosen action.

import { cleanup, computed, effect, keymap, Scroll, signal, Text, View } from "nsh";
import { shortAge, shortGitAge } from "../app/age";
import { Icon, iconSize } from "../app/Icon";
import { CARD_CLASS, PaletteFooter, SectionCaption } from "../app/PaletteParts";
import { themedScrollbar } from "../app/scrollbars";
import { Button, Input } from "nsh/base";
import { Picker } from "comonad-native";
import path from "path";
import { RESULT_LIMIT } from "../search/fuzzy";
import {
  type BranchInfo,
  recentPlacesOf,
  type WorktreeInfo,
} from "./repository";

/** The most remote rows shown before "type to filter". */
export const REMOTE_SHOWN = 6;

/** How often the picker takes in the dirty counts read in the background. */
export const DIRTY_POLL_MS = 120;

/** The rows the native picker returns for one query. */
type Listing = Awaited<ReturnType<typeof Picker.begin>>;
type Row = Listing["rows"][number];

/** One line drawn in the popover: a section header or a row. */
interface DisplayItem {
  header: string | null;
  row: Row | null;
  /** The row's place in the native list, for choosing it. */
  index: number;
}

function worktreeOf(row: Row): WorktreeInfo {
  return {
    path: row.key,
    branch: row.branch ?? null,
    detached: row.detached,
    bare: row.bare,
    head: row.head,
    short: row.short,
    missing: row.missing,
    prunable: row.prunable,
    dirty: row.dirty,
  };
}

function branchOf(row: Row): BranchInfo {
  return {
    name: row.key,
    remote: row.remote,
    current: row.current,
    commit: {
      subject: row.subject,
      author: row.author,
      date: row.date,
      sha: row.sha,
      short: row.short,
    },
  };
}

/** Where the folders of a listing are shortened from. */
interface Places {
  mainRoot: string;
  home: string;
}

/** A worktree's folder as the row writes it: from the repository, else from home. */
function shortFolder(folder: string, places: Places): string {
  if (places.mainRoot && folder.startsWith(places.mainRoot + path.sep)) return folder.slice(places.mainRoot.length + 1);
  if (places.home && folder.startsWith(places.home + path.sep)) return `~${folder.slice(places.home.length)}`;
  return folder;
}

function detailOf(row: Row, places: Places): string {
  if (row.missing) return row.prunable ? `missing · ${row.prunable}` : "missing";
  if (row.prunable) return `prunable · ${row.prunable}`;
  return shortFolder(row.key, places);
}

/** What a worktree row is called: its branch, or the folder's name without one. */
function worktreeName(row: Row): string {
  return row.branch ?? row.name;
}

/** The section a row belongs to; the picker draws one header per change. */
function groupOf(row: Row): string {
  if (row.kind === "branch" || row.kind === "remote") return "Branches";
  if (row.kind === "more" && (row.key === "branches" || row.key === "remotes")) return "Branches";
  return "Worktrees";
}

/** A worktree whose folder is gone, or whose git link is broken: choosing it would not reach a usable worktree. */
function unusableWorktree(row: Row): boolean {
  return row.missing || row.prunable !== "";
}

/** The test id of a truncated group's summary row. */
function moreTestID(row: Row): string {
  if (row.key === "branches") return "location-branch-more";
  if (row.key === "remotes") return "location-remote-more";
  if (row.key === "agent") return "location-agent-more";
  return "location-worktree-more";
}

const ROW_CLASS = "min-h-10 flex-row items-center gap-2.5 self-stretch px-3.5 py-1 text-left hover:bg-accent";
const SUB_CLASS = "text-(length:--text-xs) leading-[15px] text-muted-foreground";
/** A keystroke as the picker writes it, with Return drawn as the mocks draw it. */
const keys = (keystroke: string) => keymap.label(keystroke).replace("↩", "↵");

/**
 * One row of the picker, drawn the same whether it was filtered or not. It
 * reads its row from the `Each` item, so a keystroke, a cursor move or a
 * count that arrives later updates the row it belongs to instead of making
 * every row again.
 */
function RowView(props: { item: () => DisplayItem; places: () => Places; selected: () => boolean; onPress: () => void }) {
  const row = () => props.item().row!;
  const selected = () => props.selected();
  if (row().kind === "agent") {
    return (
      <Button
        testID="location-agent-worktrees"
        accessibilityLabel="Agent worktrees"
        accessibilityState={{ selected: selected(), expanded: row().open }}
        onPress={props.onPress}
        class={`${ROW_CLASS} ${selected() ? "bg-accent" : ""}`}
      >
        <Icon name={row().open ? "chevron-down" : "chevron-right"} tone="muted" size={iconSize() * 0.75} class="flex-none" />
        <Text class="flex-1 text-(length:--text-sm) leading-[1.4286] text-foreground">{row().name}</Text>
        <Text class={SUB_CLASS}>{String(row().count)}</Text>
      </Button>
    );
  }
  if (row().kind === "worktree") {
    const unusable = unusableWorktree(row());
    return (
      <Button
        testID={`location-worktree:${row().key}`}
        accessibilityLabel={`${worktreeName(row())}${row().missing ? " (missing)" : row().prunable ? " (prunable)" : ""}`}
        accessibilityState={{ selected: selected(), disabled: unusable }}
        disabled={unusable}
        onPress={props.onPress}
        class={`${ROW_CLASS} ${selected() ? "bg-accent" : ""} ${unusable ? "opacity-50" : ""}`}
      >
        <Icon name="folder" tone={row().current ? "primary" : "muted"} class="flex-none" />
        <View class="min-w-0 flex-1 gap-px">
          <View class="min-w-0 flex-row items-baseline gap-1.5 overflow-hidden">
            <Text
              class={`line-clamp-1 flex-none max-w-[280px] text-(length:--text-sm) leading-[16px] ${row().current ? "font-semibold" : "font-medium"} ${unusable ? "text-muted-foreground" : "text-foreground"}`}
            >
              {worktreeName(row())}
            </Text>
            <Text class={`min-w-0 flex-1 line-clamp-1 ${SUB_CLASS}`} style={{ textOverflow: "ellipsis-middle" }}>
              {detailOf(row(), props.places())}
            </Text>
          </View>
          <If when={!row().missing}>
            <View class="min-w-0 flex-row items-center overflow-hidden">
              <Text class={`min-w-0 line-clamp-1 ${SUB_CLASS}`} style={{ flexShrink: 1 }}>
                {row().subject || (row().branch ?? `detached at ${row().short}`)}
              </Text>
              <If when={row().date}>
                <Text class={`flex-none ${SUB_CLASS}`}>{` · ${shortGitAge(row().date)}`}</Text>
              </If>
            </View>
          </If>
        </View>
        <If when={!unusable && row().dirty > 0}>
          <View
            testID={`location-dirty:${row().key}`}
            accessibilityLabel="Uncommitted changes"
            class="h-1.5 w-1.5 flex-none rounded-full bg-change-modified"
          />
        </If>
        <If when={row().current}>
          <Text class="flex-none text-(length:--text-xs) leading-[1.3333] text-primary">current</Text>
        </If>
      </Button>
    );
  }
  if (row().kind === "branch" || row().kind === "remote") {
    const remote = row().kind === "remote";
    return (
      <Button
        testID={remote ? `location-remote:${row().key}` : `location-branch:${row().key}`}
        accessibilityLabel={row().key}
        accessibilityState={{ selected: selected() }}
        onPress={props.onPress}
        class={`${ROW_CLASS} ${selected() ? "bg-accent" : ""}`}
      >
        <Icon name="git-branch" tone={row().current ? "primary" : "muted"} class="flex-none" />
        <Text class={`min-w-0 flex-1 line-clamp-1 text-(length:--text-sm) leading-[1.4286] ${remote ? "text-muted-foreground" : "text-foreground"}`}>
          {row().name}
        </Text>
        <If when={row().track}>
          <Text class={`flex-none tabular-nums ${SUB_CLASS}`}>{row().track}</Text>
        </If>
        <If when={row().current}>
          <Text class="flex-none text-(length:--text-xs) leading-[1.3333] text-primary">current</Text>
        </If>
        <Text class={`flex-none ${SUB_CLASS}`}>{remote ? "remote" : shortGitAge(row().date)}</Text>
      </Button>
    );
  }
  return (
    <Text testID={moreTestID(row())} class={`px-3.5 py-1 ${SUB_CLASS}`}>
      {`${row().count.toLocaleString("en-US")} more · type to filter`}
    </Text>
  );
}

/** A section's heading, with what Return and its modifiers do to a row of it. */
function Heading(props: { group: string; first: boolean }) {
  const hint = () =>
    props.group === "Worktrees"
      ? `open here ${keys("enter")} · new window ${keys("mod+enter")}`
      : `browse read-only ${keys("enter")} · check out ${keys("mod+shift+enter")}`;
  return (
    <View class={props.first ? "self-stretch" : "mt-1 self-stretch border-t border-input pt-0.5"}>
      <SectionCaption title={props.group} hint={hint()} />
    </View>
  );
}

/**
 * The picker. `onWorktree(path, newWindow)` switches to a worktree,
 * `onBranch(branch, options)` browses a branch (or compares it), and
 * `onCheckout` asks for a real checkout.
 */
export function LocationPicker(props: {
  folder: string;
  onClose: () => void;
  onWorktree: (worktree: WorktreeInfo, newWindow: boolean) => void;
  onBranch: (branch: BranchInfo, options: { newWindow: boolean; compare: boolean }) => void;
  onCheckout: (branch: BranchInfo) => void;
}) {
  const query = signal("");
  const selected = signal(0);
  const loaded = signal(false);
  const listing = signal<Listing | null>(null);
  const rows = signal<readonly Row[]>([]);
  const places = computed<Places>(() => ({ mainRoot: listing()?.mainRoot ?? "", home: listing()?.home ?? "" }));
  const fetched = computed(() => {
    const at = listing()?.fetched ?? 0;
    return at > 0 ? `Fetched ${shortAge(Date.now() - at)}` : "";
  });
  const message = signal("");
  const agentOpen = signal(false);

  const session = `location-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  cleanup(() => Picker.finish(session));
  void Picker.begin(
    session,
    props.folder,
    recentPlacesOf("worktree"),
    recentPlacesOf("branch"),
    recentPlacesOf("remote"),
  ).then(
    (result) => {
      agentOpen.set(result.agentOpen);
      listing.set(result);
      rows.set(result.rows);
      message.set(result.message);
      loaded.set(true);
    },
    (e) => {
      message.set(e instanceof Error ? e.message : String(e));
      loaded.set(true);
    },
  );

  // Keystrokes send only the query to the native ranker, which holds the
  // rows. Nothing loops over every ref here: at most RESULT_LIMIT rows come
  // back to draw, and the empty search field draws the native group's cap.
  // The rows `begin` returned are already the empty query's, so the first
  // effect run skips a redundant reload that would replace them mid-interaction.
  let initialRows = true;
  let filterGeneration = 0;
  effect(() => {
    const text = query().trim();
    const open = agentOpen();
    const current = listing();
    if (!current) return;
    if (initialRows) {
      initialRows = false;
      if (text === "" && open === current.agentOpen && current.dirtyReady) return;
    }
    const generation = ++filterGeneration;
    void Picker.query(session, text, open, RESULT_LIMIT).then(
      (found) => {
        if (generation === filterGeneration) rows.set(found);
      },
      () => {
        if (generation === filterGeneration) rows.set([]);
      },
    );
  });

  // The worktrees' dirty counts are read by the native picker in the
  // background: the rows came at once with the counts already known, and the
  // ones that arrive later are put into the rows they belong to, so typing
  // and expanding never wait for a `git status`. Only the rows whose count
  // changed are made again.
  const pollDirty = () => {
    const updates = Picker.dirty(session);
    if (updates.length === 0) return;
    const known = new Map(updates.map((update) => [update.path, update.dirty]));
    let changed = false;
    const next = rows().map((row) => {
      if (row.kind !== "worktree") return row;
      const dirty = known.get(row.key);
      if (dirty === undefined || dirty === row.dirty) return row;
      changed = true;
      return { ...row, dirty };
    });
    if (changed) rows.set(next);
  };
  const dirtyTimer = setInterval(pollDirty, DIRTY_POLL_MS);
  cleanup(() => clearInterval(dirtyTimer));

  const at = computed(() => (rows().length === 0 ? 0 : Math.min(selected(), rows().length - 1)));
  // Why there is nothing to draw: the folder is not a repository, or reading
  // it failed. Without this, a non-repository folder would say it has no
  // branches instead of saying why.
  const failure = computed(() => {
    const current = listing();
    if (!current) return message() || "This folder is not in a git repository.";
    if (current.state === "ok") return "";
    if (current.notRepo) return current.message || "This folder is not in a git repository.";
    return current.message || "Cannot read this repository.";
  });
  // One pass over the rows the native picker returned; a section header is
  // inserted whenever the group changes.
  const display = computed(() => {
    const items: DisplayItem[] = [];
    let group = "";
    rows().forEach((row, index) => {
      const next = groupOf(row);
      if (next !== group) {
        items.push({ header: next, row: null, index: -1 });
        group = next;
      }
      items.push({ header: null, row, index });
    });
    return items;
  });

  const move = (step: 1 | -1) => {
    const count = rows().length;
    if (count === 0) return;
    selected.update((i) => (i + step + count) % count);
  };

  const choose = (index = at(), options: { newWindow?: boolean; compare?: boolean; checkout?: boolean } = {}) => {
    const row = rows()[index];
    if (!row || row.kind === "more") return;
    if (row.kind === "agent") {
      agentOpen.update((v) => !v);
      selected.set(0);
      return;
    }
    if (row.kind === "worktree") {
      if (unusableWorktree(row)) return;
      props.onClose();
      props.onWorktree(worktreeOf(row), options.newWindow === true);
      return;
    }
    props.onClose();
    if (options.checkout) props.onCheckout(branchOf(row));
    else props.onBranch(branchOf(row), { newWindow: options.newWindow === true, compare: options.compare === true });
  };

  keymap.bind(
    {
      down: () => move(1),
      up: () => move(-1),
      "ctrl+n": () => move(1),
      "ctrl+p": () => move(-1),
      enter: () => choose(),
      "mod+enter": () => choose(at(), { newWindow: true }),
      "alt+enter": () => choose(at(), { compare: true }),
      "mod+shift+enter": () => choose(at(), { checkout: true }),
      escape: () => props.onClose(),
    },
    { when: "always", overFocused: true },
  );

  return (
    // Under the pill that opens it; the toolbar stays as it is.
    <View testID="location-picker" class="absolute inset-x-0 bottom-0 top-10 bg-black/20">
      <View class={`absolute left-[58px] top-1.5 w-[520px] ${CARD_CLASS}`}>
        <View class="h-11 flex-row items-center gap-2.5 border-b border-input px-3.5">
          <Icon name="search" tone="muted" class="flex-none" />
          <Input
            testID="location-input"
            accessibilityLabel="Switch branch or worktree"
            class="min-w-0 flex-1 rounded-none border-0 bg-transparent px-0 py-1 text-[14px] leading-[20px] text-foreground focus:ring-0 focus-visible:ring-0"
            placeholder="Branch or worktree"
            value={query()}
            autoFocus
            selectTextOnFocus
            autoCapitalize="none"
            autoCorrect={false}
            submitBehavior="submit"
            onChange={(e) => {
              query.set(e.value);
              selected.set(0);
            }}
            onSubmit={() => choose()}
          />
        </View>
        <If when={loaded()} else={<Text class="px-3.5 py-4 text-(length:--text-sm) text-muted-foreground">Reading branches…</Text>}>
          <If
            when={failure() === ""}
            else={<Text testID="location-message" class="px-3.5 py-4 text-(length:--text-sm) leading-[1.4286] text-muted-foreground">{failure()}</Text>}
          >
            <Scroll scrollbar={themedScrollbar()} class="max-h-[520px]">
              <View testID="location-results">
                <Each of={display()} key={(item) => (item.row ? `${item.row.kind}:${item.row.key}` : `header:${item.header}`)}>
                  {(item, i) => {
                    return item().row ? (
                      <RowView item={item} places={places} selected={() => item().index === at()} onPress={() => choose(item().index)} />
                    ) : (
                      <Heading group={item().header!} first={i() === 0} />
                    );
                  }}
                </Each>
                <If when={loaded() && rows().length === 0}>
                  <Text testID="location-empty" class="px-3.5 py-4 text-(length:--text-sm) leading-[1.4286] text-muted-foreground">
                    {query().trim() ? "No matching branches or worktrees" : "No branches or worktrees"}
                  </Text>
                </If>
              </View>
            </Scroll>
          </If>
        </If>
        <PaletteFooter
          testID="location-footer"
          hints={[
            { key: keys("enter"), label: "open" },
            { key: keys("mod+enter"), label: "new window" },
            { key: keys("mod+shift+enter"), label: "check out" },
          ]}
          note={fetched()}
        />
      </View>
    </View>
  );
}
