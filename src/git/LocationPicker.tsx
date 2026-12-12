// The worktree and branch picker: one Quick Open style popover over the
// window, opened by the location pill, Command+Shift+B or the palette. The
// native module reads, groups, orders and ranks the rows off the UI thread;
// this file draws the rows it hands back and runs the chosen action.

import { cleanup, computed, effect, keymap, Scroll, signal, Text, View } from "nsh";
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

function detailOf(row: Row): string {
  if (row.missing) return row.prunable ? `missing · ${row.prunable}` : "missing";
  if (row.prunable) return `prunable · ${row.prunable}`;
  return row.key;
}

/** The section a row belongs to; the picker draws one header per change. */
function groupOf(row: Row): string {
  if (row.kind === "branch" || (row.kind === "more" && row.key === "branches")) return "BRANCHES";
  if (row.kind === "remote" || (row.kind === "more" && row.key === "remotes")) return "REMOTE";
  return "WORKTREES";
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

/** The footer keys of a row, as the owner described them. */
export function footerFor(row: Row | null): string[] {
  if (!row) return [];
  if (row.kind === "more") return [];
  if (row.kind === "agent") return [`↵ ${row.open ? "Collapse" : "Expand"} agent worktrees`];
  if (row.kind === "worktree") {
    if (unusableWorktree(row)) return [];
    return row.key.startsWith(path.sep) || row.key.includes("/")
      ? ["↵ Switch here", "⌘↵ New window"]
      : ["↵ Switch here"];
  }
  return ["↵ Browse (read-only)", "⌘↵ New window", "⌥↵ Compare with current", "⇧⌘↵ Checkout…"];
}

/**
 * One row of the picker, drawn the same whether it was filtered or not. It
 * reads its row from the `Each` item, so a keystroke, a cursor move or a
 * count that arrives later updates the row it belongs to instead of making
 * every row again.
 */
function RowView(props: { item: () => DisplayItem; selected: () => boolean; onPress: () => void }) {
  const row = () => props.item().row!;
  const selected = () => props.selected();
  if (row().kind === "agent") {
    return (
      <Button
        testID="location-agent-worktrees"
        accessibilityLabel="Agent worktrees"
        accessibilityState={{ selected: selected(), expanded: row().open }}
        onPress={props.onPress}
        class={`mx-1 w-full flex-row items-center gap-2 rounded-sm px-2 py-1 text-left hover:bg-accent ${selected() ? "bg-accent" : ""}`}
      >
        <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{row().open ? "▾" : "▸"}</Text>
        <Text class="flex-1 text-(length:--text-sm) leading-[1.4286] text-foreground">{row().name}</Text>
        <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{String(row().count)}</Text>
      </Button>
    );
  }
  if (row().kind === "worktree") {
    const unusable = unusableWorktree(row());
    return (
      <Button
        testID={`location-worktree:${row().key}`}
        accessibilityLabel={`${row().name}${row().missing ? " (missing)" : row().prunable ? " (prunable)" : ""}`}
        accessibilityState={{ selected: selected(), disabled: unusable }}
        disabled={unusable}
        onPress={props.onPress}
        class={`mx-1 w-full flex-row items-center gap-2 rounded-sm px-2 py-1 text-left hover:bg-accent ${selected() ? "bg-accent" : ""} ${unusable ? "opacity-50" : ""}`}
      >
        <Text class="w-3 text-(length:--text-xs) text-foreground">{row().current ? "✓" : ""}</Text>
        <Text class={`line-clamp-1 text-(length:--text-sm) leading-[1.4286] font-medium ${unusable ? "text-muted-foreground" : "text-foreground"}`}>
          {row().name}
        </Text>
        <If when={!unusable && row().dirty > 0}>
          <Text testID={`location-dirty:${row().key}`} class="rounded-sm bg-muted px-1.5 py-0.5 text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
            {`${row().dirty} uncommitted`}
          </Text>
        </If>
        <Text class="line-clamp-1 flex-1 text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
          {detailOf(row())}
        </Text>
        <Text class="line-clamp-1 max-w-[180px] text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
          {row().missing ? "" : row().subject || (row().branch ?? `detached at ${row().short}`)}
        </Text>
        <Text class="line-clamp-1 max-w-[120px] text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
          {row().missing ? "" : row().date}
        </Text>
        <Text class="line-clamp-1 max-w-[110px] text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
          {row().missing ? "" : row().author}
        </Text>
      </Button>
    );
  }
  if (row().kind === "branch") {
    return (
      <Button
        testID={`location-branch:${row().key}`}
        accessibilityLabel={row().key}
        accessibilityState={{ selected: selected() }}
        onPress={props.onPress}
        class={`mx-1 w-full flex-row items-center gap-2 rounded-sm px-2 py-1 text-left hover:bg-accent ${selected() ? "bg-accent" : ""}`}
      >
        <Text class="w-3 text-(length:--text-xs) text-foreground">{row().current ? "✓" : ""}</Text>
        <Text class="line-clamp-1 text-(length:--text-sm) leading-[1.4286] font-medium text-foreground">{row().name}</Text>
        <Text class="line-clamp-1 flex-1 text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{row().subject}</Text>
        <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{row().date}</Text>
        <Text class="line-clamp-1 max-w-[120px] text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{row().author}</Text>
      </Button>
    );
  }
  if (row().kind === "remote") {
    return (
      <Button
        testID={`location-remote:${row().key}`}
        accessibilityLabel={row().key}
        accessibilityState={{ selected: selected() }}
        onPress={props.onPress}
        class={`mx-1 w-full flex-row items-center gap-2 rounded-sm px-2 py-1 text-left hover:bg-accent ${selected() ? "bg-accent" : ""}`}
      >
        <Text class="w-3 text-(length:--text-xs) text-foreground" />
        <Text class="line-clamp-1 text-(length:--text-sm) leading-[1.4286] font-medium text-foreground">{row().name}</Text>
        <Text class="line-clamp-1 flex-1 text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{row().subject}</Text>
        <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{row().date}</Text>
        <Text class="line-clamp-1 max-w-[120px] text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{row().author}</Text>
      </Button>
    );
  }
  return (
    <Text testID={moreTestID(row())} class="px-3 py-1 text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
      {`${row().count.toLocaleString("en-US")} more · type to filter`}
    </Text>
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
  const message = signal("");
  const agentOpen = signal(true);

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
    <View testID="location-picker" class="absolute inset-0 items-center bg-black/20 pt-14">
      <View class="w-[620px] overflow-hidden rounded-md border border-border bg-background shadow-lg">
        <View class="border-b border-border px-3 py-2">
          <Input
            testID="location-input"
            accessibilityLabel="Switch branch or worktree"
            class="w-full rounded-sm border border-input px-2 py-1 text-(length:--text-sm) leading-[1.4286] text-foreground"
            placeholder="Switch branch or worktree"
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
        <If when={loaded()} else={<Text class="px-3 py-4 text-(length:--text-sm) text-muted-foreground">Reading branches…</Text>}>
          <If
            when={failure() === ""}
            else={<Text testID="location-message" class="px-3 py-4 text-(length:--text-sm) leading-[1.4286] text-muted-foreground">{failure()}</Text>}
          >
            <Scroll scrollbar={themedScrollbar()} class="max-h-[380px]">
              <View testID="location-results" class="py-1">
                <Each of={display()} key={(item) => (item.row ? `${item.row.kind}:${item.row.key}` : `header:${item.header}`)}>
                  {(item) => {
                    return item().row ? (
                      <RowView item={item} selected={() => item().index === at()} onPress={() => choose(item().index)} />
                    ) : (
                      <Text class="px-3 pb-0.5 pt-1.5 text-(length:--text-xs) leading-[1.3333] font-medium text-muted-foreground">{item().header}</Text>
                    );
                  }}
                </Each>
                <If when={loaded() && rows().length === 0}>
                  <Text testID="location-empty" class="px-3 py-4 text-(length:--text-sm) leading-[1.4286] text-muted-foreground">
                    {query().trim() ? "No matching branches or worktrees" : "No branches or worktrees"}
                  </Text>
                </If>
              </View>
            </Scroll>
          </If>
        </If>
        <View testID="location-footer" class="border-t border-border px-3 py-1.5">
          <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
            {footerFor(rows()[at()] ?? null).join(" · ") || "↑↓ move · Esc close"}
          </Text>
        </View>
      </View>
    </View>
  );
}
