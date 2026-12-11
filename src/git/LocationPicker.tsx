// The worktree and branch picker: one Quick Open style popover over the
// window, opened by the location pill, Command+Shift+B or the palette. The
// list is read by the native module; this only groups and filters it.

import { computed, effect, keymap, Scroll, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { QuickOpen } from "comonad-native";
import path from "path";
import {
  type BranchInfo,
  isAgentWorktree,
  placeRecency,
  readRepository,
  type RepositoryOverview,
  type WorktreeInfo,
  worktreeName,
} from "./repository";
import { RESULT_LIMIT } from "../search/fuzzy";

/** The most remote rows shown before "type to filter". */
export const REMOTE_SHOWN = 6;

type Row =
  | { kind: "agent"; count: number; open: boolean }
  | { kind: "worktree"; worktree: WorktreeInfo }
  | { kind: "branch"; branch: BranchInfo }
  | { kind: "remote"; branch: BranchInfo };

interface Match {
  row: Row;
  positions: number[];
}

function recency(kind: "worktree" | "branch" | "remote", key: string): number {
  return placeRecency(kind, key);
}

function worktreeLabel(w: WorktreeInfo): string {
  return worktreeName(w.path);
}

function detailOf(w: WorktreeInfo): string {
  if (w.missing) return w.prunable ? `missing · ${w.prunable}` : "missing";
  if (w.prunable) return `prunable · ${w.prunable}`;
  return w.path;
}

/** The rows of the picker, grouped and in the order it shows them. */
export function pickerRows(
  overview: RepositoryOverview,
  agentOpen: boolean,
  remoteLimit = REMOTE_SHOWN,
): Row[] {
  const current = overview.root;
  const byRecency = <T extends { path?: string; name?: string }>(kind: "worktree" | "branch" | "remote", key: (x: T) => string) =>
    (a: T, b: T) => recency(kind, key(b)) - recency(kind, key(a));
  const worktrees = [...overview.worktrees].sort((a, b) => {
    if (a.path === current) return -1;
    if (b.path === current) return 1;
    return byRecency<WorktreeInfo>("worktree", (w) => w.path)(a, b) || a.path.localeCompare(b.path);
  });
  const normal = worktrees.filter((w) => !isAgentWorktree(w.path));
  const agent = worktrees.filter((w) => isAgentWorktree(w.path));
  const rows: Row[] = normal.map((worktree) => ({ kind: "worktree", worktree }));
  if (agent.length > 0) {
    rows.push({ kind: "agent", count: agent.length, open: agentOpen });
    if (agentOpen) for (const worktree of agent) rows.push({ kind: "worktree", worktree });
  }
  const branches = overview.branches
    .filter((b) => !b.current)
    .sort(byRecency<BranchInfo>("branch", (b) => b.name));
  const currentBranch = overview.branches.find((b) => b.current);
  if (currentBranch) branches.unshift(currentBranch);
  for (const branch of branches) rows.push({ kind: "branch", branch });
  const remotes = [...overview.remotes].sort(byRecency<BranchInfo>("remote", (b) => b.name));
  for (const branch of remotes.slice(0, remoteLimit)) rows.push({ kind: "remote", branch });
  return rows;
}

/** The text a row is fuzzy matched by, in native code. */
function rowText(row: Row): string {
  if (row.kind === "agent") return "";
  if (row.kind === "worktree") {
    const w = row.worktree;
    return `${worktreeLabel(w)} ${w.path} ${w.branch ?? ""}`;
  }
  return `${row.branch.name} ${row.branch.commit.subject} ${row.branch.commit.author}`;
}

function RowText(props: { text: string; positions: readonly number[]; class?: string }) {
  if (props.positions.length === 0) return <Text class={props.class}>{props.text}</Text>;
  const parts: { text: string; match: boolean }[] = [];
  const marked = new Set(props.positions);
  let at = 0;
  while (at < props.text.length) {
    const isMatch = marked.has(at);
    let end = at + 1;
    while (end < props.text.length && marked.has(end) === isMatch) end++;
    parts.push({ text: props.text.slice(at, end), match: isMatch });
    at = end;
  }
  return (
    <Text class={props.class}>
      <Each of={parts}>
        {(part) => (part().match ? <Text class="rounded-sm bg-find text-foreground">{part().text}</Text> : <Text>{part().text}</Text>)}
      </Each>
    </Text>
  );
}

/** The footer keys of a row, as the owner described them. */
export function footerFor(row: Row | null): string[] {
  if (!row) return [];
  if (row.kind === "agent") return [`↵ ${row.open ? "Collapse" : "Expand"} agent worktrees`];
  if (row.kind === "worktree") {
    return row.worktree.path.startsWith(path.sep) || row.worktree.path.includes("/")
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
  const overview = signal<RepositoryOverview | null>(null);
  const message = signal("");
  const agentOpen = signal(true);

  void readRepository(props.folder).then(
    (result) => {
      overview.set(result.overview);
      message.set(result.message);
      loaded.set(true);
    },
    (e) => {
      message.set(e instanceof Error ? e.message : String(e));
      loaded.set(true);
    },
  );

  const emptyRows = computed(() => {
    const o = overview();
    return o ? pickerRows(o, agentOpen(), REMOTE_SHOWN).map((row) => ({ row, positions: [] })) : [];
  });
  const allRows = computed(() => {
    const o = overview();
    return o ? pickerRows(o, true, Number.MAX_SAFE_INTEGER) : [];
  });
  // The ranked text of every row and the row each text belongs to: built when
  // the repository is read, never again while the user types. Keystrokes send
  // only the query to the native ranker and receive at most RESULT_LIMIT rows.
  const entries = computed(() => allRows().map((row) => ({ row, text: rowText(row) })));
  const byText = computed(() => {
    const map = new Map<string, Row>();
    for (const entry of entries()) if (entry.row.kind !== "agent") map.set(entry.text, entry.row);
    return map;
  });
  const rows = signal<readonly Match[]>([]);
  const session = `location-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  effect(() => {
    QuickOpen.begin(session, entries().map((entry) => entry.text));
    return () => QuickOpen.finish(session);
  });
  let filterGeneration = 0;
  effect(() => {
    const q = query().trim();
    const generation = ++filterGeneration;
    if (q === "") {
      rows.set(emptyRows());
      return;
    }
    const lookup = byText();
    void QuickOpen.rank(session, q, RESULT_LIMIT).then(
      (found) => {
        if (generation !== filterGeneration) return;
        rows.set(found.flatMap((hit) => {
          const row = lookup.get(hit.path);
          return row ? [{ row, positions: hit.positions }] : [];
        }));
      },
      () => {
        if (generation === filterGeneration) rows.set([]);
      },
    );
  });
  const at = computed(() => (rows().length === 0 ? 0 : Math.min(selected(), rows().length - 1)));

  const move = (step: 1 | -1) => {
    const count = rows().length;
    if (count === 0) return;
    selected.update((i) => (i + step + count) % count);
  };

  const choose = (index = at(), options: { newWindow?: boolean; compare?: boolean; checkout?: boolean } = {}) => {
    const match = rows()[index];
    if (!match) return;
    const row = match.row;
    if (row.kind === "agent") {
      agentOpen.update((v) => !v);
      selected.set(0);
      return;
    }
    if (row.kind === "worktree") {
      if (row.worktree.missing) return;
      props.onClose();
      props.onWorktree(row.worktree, options.newWindow === true);
      return;
    }
    props.onClose();
    if (options.checkout) props.onCheckout(row.branch);
    else props.onBranch(row.branch, { newWindow: options.newWindow === true, compare: options.compare === true });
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
            when={overview() !== null}
            else={<Text testID="location-message" class="px-3 py-4 text-(length:--text-sm) leading-[1.4286] text-muted-foreground">{message() || "This folder is not in a git repository."}</Text>}
          >
            <Scroll class="max-h-[380px]">
              <View testID="location-results" class="py-1">
                {section("WORKTREES", rows().some((m) => m.row.kind === "worktree" || m.row.kind === "agent"))}
                <Each of={rows()}>
                  {(match, i) => {
                    const row = () => match().row;
                    const isSelected = () => i() === at();
                    return (
                      <If when={row().kind !== "branch" && row().kind !== "remote"}>
                        <If when={row().kind === "agent"}>
                          {() => (
                            <Button
                              testID="location-agent-worktrees"
                              accessibilityLabel="Agent worktrees"
                              accessibilityState={{ selected: isSelected(), expanded: (row() as { open: boolean }).open }}
                              onPress={() => choose(i())}
                              class={`mx-1 w-full flex-row items-center gap-2 rounded-sm px-2 py-1 text-left hover:bg-accent ${isSelected() ? "bg-accent" : ""}`}
                            >
                              <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{(row() as { open: boolean }).open ? "▾" : "▸"}</Text>
                              <Text class="flex-1 text-(length:--text-sm) leading-[1.4286] text-foreground">Agent worktrees</Text>
                              <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{String((row() as { count: number }).count)}</Text>
                            </Button>
                          )}
                        </If>
                        <If when={row().kind === "worktree"}>
                          {() => {
                            const w = (row() as { worktree: WorktreeInfo }).worktree;
                            const commit = overview()!.branches.find((b) => b.name === w.branch)?.commit;
                            return (
                              <Button
                                testID={`location-worktree:${w.path}`}
                                accessibilityLabel={`${worktreeLabel(w)}${w.missing ? " (missing)" : ""}`}
                                accessibilityState={{ selected: isSelected(), disabled: w.missing }}
                                disabled={w.missing}
                                onPress={() => choose(i())}
                                class={`mx-1 w-full flex-row items-center gap-2 rounded-sm px-2 py-1 text-left hover:bg-accent ${isSelected() ? "bg-accent" : ""} ${w.missing ? "opacity-50" : ""}`}
                              >
                                <Text class="w-3 text-(length:--text-xs) text-foreground">{w.path === overview()!.root ? "✓" : ""}</Text>
                                <Text class={`line-clamp-1 text-(length:--text-sm) leading-[1.4286] font-medium ${w.missing ? "text-muted-foreground" : "text-foreground"}`}>
                                  {worktreeLabel(w)}
                                </Text>
                                <If when={!w.missing && w.dirty > 0}>
                                  <Text testID={`location-dirty:${w.path}`} class="rounded-sm bg-muted px-1.5 py-0.5 text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
                                    {`${w.dirty} uncommitted`}
                                  </Text>
                                </If>
                                <Text class="line-clamp-1 flex-1 text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
                                  {w.missing ? detailOf(w) : w.path}
                                </Text>
                                <Text class="line-clamp-1 max-w-[180px] text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
                                  {w.missing ? "" : commit?.subject ?? (w.branch ?? `detached at ${w.short}`)}
                                </Text>
                                <Text class="line-clamp-1 max-w-[120px] text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
                                  {w.missing ? "" : commit?.date ?? ""}
                                </Text>
                                <Text class="line-clamp-1 max-w-[110px] text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
                                  {w.missing ? "" : commit?.author ?? ""}
                                </Text>
                              </Button>
                            );
                          }}
                        </If>
                      </If>
                    );
                  }}
                </Each>
                {section(
                  "BRANCHES",
                  rows().some((m) => m.row.kind === "branch"),
                )}
                <Each of={rows()}>
                  {(match, i) => {
                    const row = () => match().row;
                    const branch = () => (row().kind === "branch" ? (row() as { branch: BranchInfo }).branch : null);
                    const isSelected = () => i() === at();
                    return (
                      <If when={branch()}>
                        {(b) => (
                          <Button
                            testID={`location-branch:${b().name}`}
                            accessibilityLabel={b().name}
                            accessibilityState={{ selected: isSelected() }}
                            onPress={() => choose(i())}
                            class={`mx-1 w-full flex-row items-center gap-2 rounded-sm px-2 py-1 text-left hover:bg-accent ${isSelected() ? "bg-accent" : ""}`}
                          >
                            <Text class="w-3 text-(length:--text-xs) text-foreground">{b().current ? "✓" : ""}</Text>
                            <Text class="line-clamp-1 text-(length:--text-sm) leading-[1.4286] font-medium text-foreground">{b().name}</Text>
                            <Text class="line-clamp-1 flex-1 text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{b().commit.subject}</Text>
                            <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{b().commit.date}</Text>
                            <Text class="line-clamp-1 max-w-[120px] text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{b().commit.author}</Text>
                          </Button>
                        )}
                      </If>
                    );
                  }}
                </Each>
                {section(
                  "REMOTE",
                  rows().some((m) => m.row.kind === "remote") || (overview()?.remotes.length ?? 0) > 0,
                )}
                <Each of={rows()}>
                  {(match, i) => {
                    const row = () => match().row;
                    const branch = () => (row().kind === "remote" ? (row() as { branch: BranchInfo }).branch : null);
                    const isSelected = () => i() === at();
                    return (
                      <If when={branch()}>
                        {(b) => (
                          <Button
                            testID={`location-remote:${b().name}`}
                            accessibilityLabel={b().name}
                            accessibilityState={{ selected: isSelected() }}
                            onPress={() => choose(i())}
                            class={`mx-1 w-full flex-row items-center gap-2 rounded-sm px-2 py-1 text-left hover:bg-accent ${isSelected() ? "bg-accent" : ""}`}
                          >
                            <Text class="w-3 text-(length:--text-xs) text-foreground" />
                            <Text class="line-clamp-1 text-(length:--text-sm) leading-[1.4286] font-medium text-foreground">{b().name}</Text>
                            <Text class="line-clamp-1 flex-1 text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{b().commit.subject}</Text>
                            <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{b().commit.date}</Text>
                            <Text class="line-clamp-1 max-w-[120px] text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{b().commit.author}</Text>
                          </Button>
                        )}
                      </If>
                    );
                  }}
                </Each>
                <If when={query().trim() === "" && (overview()?.remotes.length ?? 0) > REMOTE_SHOWN}>
                  <Text testID="location-remote-more" class="px-3 py-1 text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
                    {`${(overview()!.remotes.length - REMOTE_SHOWN).toLocaleString("en-US")} more · type to filter`}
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
            {footerFor(rows()[at()]?.row ?? null).join(" · ") || "↑↓ move · Esc close"}
          </Text>
        </View>
      </View>
    </View>
  );
}
