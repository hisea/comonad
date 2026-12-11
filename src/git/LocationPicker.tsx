// The worktree and branch picker: one Quick Open style popover over the
// window, opened by the location pill, Command+Shift+B or the palette. The
// native module reads, groups, orders and ranks the rows off the UI thread;
// this file draws the rows it hands back and runs the chosen action.

import { cleanup, computed, effect, keymap, Scroll, signal, Text, View } from "nsh";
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

/** The rows the native picker returns for one query. */
type Listing = Awaited<ReturnType<typeof Picker.begin>>;
type Row = Listing["rows"][number];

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

/** The footer keys of a row, as the owner described them. */
export function footerFor(row: Row | null): string[] {
  if (!row) return [];
  if (row.kind === "agent") return [`↵ ${row.open ? "Collapse" : "Expand"} agent worktrees`];
  if (row.kind === "worktree") {
    return row.key.startsWith(path.sep) || row.key.includes("/")
      ? ["↵ Switch here", "⌘↵ New window"]
      : ["↵ Switch here"];
  }
  return ["↵ Browse (read-only)", "⌘↵ New window", "⌥↵ Compare with current", "⇧⌘↵ Checkout…"];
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
  let filterGeneration = 0;
  effect(() => {
    const text = query().trim();
    const open = agentOpen();
    if (!listing()) return;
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

  const at = computed(() => (rows().length === 0 ? 0 : Math.min(selected(), rows().length - 1)));

  const branchMore = computed(() => {
    const shown = rows().filter((row) => row.kind === "branch").length;
    return Math.max(0, (listing()?.branchTotal ?? 0) - shown);
  });
  const remoteMore = computed(() => {
    const shown = rows().filter((row) => row.kind === "remote").length;
    return Math.max(0, (listing()?.remoteTotal ?? 0) - shown);
  });

  const move = (step: 1 | -1) => {
    const count = rows().length;
    if (count === 0) return;
    selected.update((i) => (i + step + count) % count);
  };

  const choose = (index = at(), options: { newWindow?: boolean; compare?: boolean; checkout?: boolean } = {}) => {
    const row = rows()[index];
    if (!row) return;
    if (row.kind === "agent") {
      agentOpen.update((v) => !v);
      selected.set(0);
      return;
    }
    if (row.kind === "worktree") {
      if (row.missing) return;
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

  const section = (label: string, shown: boolean) => (
    <If when={shown}>
      <Text class="px-3 pb-0.5 pt-1.5 text-(length:--text-xs) leading-[1.3333] font-medium text-muted-foreground">{label}</Text>
    </If>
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
            when={listing() !== null}
            else={<Text testID="location-message" class="px-3 py-4 text-(length:--text-sm) leading-[1.4286] text-muted-foreground">{message() || "This folder is not in a git repository."}</Text>}
          >
            <Scroll class="max-h-[380px]">
              <View testID="location-results" class="py-1">
                {section("WORKTREES", rows().some((row) => row.kind === "worktree" || row.kind === "agent"))}
                <Each of={rows()}>
                  {(row, i) => {
                    const isSelected = () => i() === at();
                    return (
                      <If when={row().kind === "worktree" || row().kind === "agent"}>
                        <If when={row().kind === "agent"}>
                          {() => (
                            <Button
                              testID="location-agent-worktrees"
                              accessibilityLabel="Agent worktrees"
                              accessibilityState={{ selected: isSelected(), expanded: row().open }}
                              onPress={() => choose(i())}
                              class={`mx-1 w-full flex-row items-center gap-2 rounded-sm px-2 py-1 text-left hover:bg-accent ${isSelected() ? "bg-accent" : ""}`}
                            >
                              <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{row().open ? "▾" : "▸"}</Text>
                              <Text class="flex-1 text-(length:--text-sm) leading-[1.4286] text-foreground">{row().name}</Text>
                              <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{String(row().count)}</Text>
                            </Button>
                          )}
                        </If>
                        <If when={row().kind === "worktree"}>
                          {() => (
                            <Button
                              testID={`location-worktree:${row().key}`}
                              accessibilityLabel={`${row().name}${row().missing ? " (missing)" : ""}`}
                              accessibilityState={{ selected: isSelected(), disabled: row().missing }}
                              disabled={row().missing}
                              onPress={() => choose(i())}
                              class={`mx-1 w-full flex-row items-center gap-2 rounded-sm px-2 py-1 text-left hover:bg-accent ${isSelected() ? "bg-accent" : ""} ${row().missing ? "opacity-50" : ""}`}
                            >
                              <Text class="w-3 text-(length:--text-xs) text-foreground">{row().current ? "✓" : ""}</Text>
                              <Text class={`line-clamp-1 text-(length:--text-sm) leading-[1.4286] font-medium ${row().missing ? "text-muted-foreground" : "text-foreground"}`}>
                                {row().name}
                              </Text>
                              <If when={!row().missing && row().dirty > 0}>
                                <Text testID={`location-dirty:${row().key}`} class="rounded-sm bg-muted px-1.5 py-0.5 text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
                                  {`${row().dirty} uncommitted`}
                                </Text>
                              </If>
                              <Text class="line-clamp-1 flex-1 text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
                                {row().missing ? detailOf(row()) : row().key}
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
                          )}
                        </If>
                      </If>
                    );
                  }}
                </Each>
                {section(
                  "BRANCHES",
                  rows().some((row) => row.kind === "branch"),
                )}
                <Each of={rows()}>
                  {(row, i) => {
                    const isSelected = () => i() === at();
                    return (
                      <If when={row().kind === "branch"}>
                        <Button
                          testID={`location-branch:${row().key}`}
                          accessibilityLabel={row().key}
                          accessibilityState={{ selected: isSelected() }}
                          onPress={() => choose(i())}
                          class={`mx-1 w-full flex-row items-center gap-2 rounded-sm px-2 py-1 text-left hover:bg-accent ${isSelected() ? "bg-accent" : ""}`}
                        >
                          <Text class="w-3 text-(length:--text-xs) text-foreground">{row().current ? "✓" : ""}</Text>
                          <Text class="line-clamp-1 text-(length:--text-sm) leading-[1.4286] font-medium text-foreground">{row().name}</Text>
                          <Text class="line-clamp-1 flex-1 text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{row().subject}</Text>
                          <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{row().date}</Text>
                          <Text class="line-clamp-1 max-w-[120px] text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{row().author}</Text>
                        </Button>
                      </If>
                    );
                  }}
                </Each>
                <If when={query().trim() === "" && branchMore() > 0}>
                  <Text testID="location-branch-more" class="px-3 py-1 text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
                    {`${branchMore().toLocaleString("en-US")} more · type to filter`}
                  </Text>
                </If>
                {section(
                  "REMOTE",
                  rows().some((row) => row.kind === "remote") || (listing()?.remoteTotal ?? 0) > 0,
                )}
                <Each of={rows()}>
                  {(row, i) => {
                    const isSelected = () => i() === at();
                    return (
                      <If when={row().kind === "remote"}>
                        <Button
                          testID={`location-remote:${row().key}`}
                          accessibilityLabel={row().key}
                          accessibilityState={{ selected: isSelected() }}
                          onPress={() => choose(i())}
                          class={`mx-1 w-full flex-row items-center gap-2 rounded-sm px-2 py-1 text-left hover:bg-accent ${isSelected() ? "bg-accent" : ""}`}
                        >
                          <Text class="w-3 text-(length:--text-xs) text-foreground" />
                          <Text class="line-clamp-1 text-(length:--text-sm) leading-[1.4286] font-medium text-foreground">{row().name}</Text>
                          <Text class="line-clamp-1 flex-1 text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{row().subject}</Text>
                          <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{row().date}</Text>
                          <Text class="line-clamp-1 max-w-[120px] text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{row().author}</Text>
                        </Button>
                      </If>
                    );
                  }}
                </Each>
                <If when={query().trim() === "" && remoteMore() > 0}>
                  <Text testID="location-remote-more" class="px-3 py-1 text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
                    {`${remoteMore().toLocaleString("en-US")} more · type to filter`}
                  </Text>
                </If>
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
