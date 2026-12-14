// The Changes panel: the files changed in the open folder against a base,
// and the choice of that base. Text colors are set on every Text (see App.tsx).

import { cleanup, computed, effect, List, Scroll, signal, Text, untracked, View } from "nsh";
import { themedScrollbar } from "../app/scrollbars";
import { isImage } from "../images/image";
import { Button, Input, Tooltip } from "nsh/base";
import { Icon, iconSize } from "../app/Icon";
import { IconButton } from "../app/IconButton";
import { SidebarTitle } from "../app/SidebarTitle";
import { type ChangeEntry, groupChanges } from "./changeGroups";
import type { ChangeStats } from "./changeStats";
import { type Base, type Branch, type Change, type ChangeKind, type Commit, HEAD_BASE, readBaseChoices, sameBase } from "./changes";
import type { FolderChanges } from "./folderChanges";
import type { Git } from "./git";
import { NUL } from "../app/nulChar";

/** The letter and color that mark a change, in the panel and the tree. */
export const KIND_MARK: Record<ChangeKind, { letter: string; label: string; class: string }> = {
  added: { letter: "A", label: "Added", class: "text-change-added" },
  untracked: { letter: "U", label: "Untracked", class: "text-change-untracked" },
  modified: { letter: "M", label: "Modified", class: "text-change-modified" },
  deleted: { letter: "D", label: "Deleted", class: "text-change-deleted" },
  renamed: { letter: "R", label: "Renamed", class: "text-change-renamed" },
};

const SMALL = "text-(length:--text-xs) leading-[1.3333]";

function MenuRow(props: { testID: string; label: string; detail?: string | null; chosen: boolean; onPress: () => void }) {
  return (
    <Button
      testID={props.testID}
      accessibilityState={{ selected: props.chosen }}
      onPress={props.onPress}
      class={`mx-1 h-[30px] flex-row items-center gap-1.5 rounded-md px-2 py-0 hover:bg-accent ${props.chosen ? "bg-accent" : ""}`}
    >
      <Text class="min-w-0 flex-1 line-clamp-1 text-(length:--text-sm) leading-[1.4286] text-foreground">{props.label}</Text>
      <If when={props.detail}>
        {(d) => <Text class={`flex-none max-w-[140px] line-clamp-1 ${SMALL} text-muted-foreground`}>{d()}</Text>}
      </If>
      <If when={props.chosen}>
        <Icon name="check" tone="primary" size={iconSize() * 0.875} />
      </If>
    </Button>
  );
}

/**
 * The bases to compare with: HEAD, the main branch's merge base, the last
 * commit, and any branch or commit behind the last row.
 */
function BaseMenu(props: { git: Git; base: Base; onChoose: (base: Base) => void }) {
  const branches = signal<Branch[]>([]);
  const commits = signal<Commit[]>([]);
  const mergeBase = signal<string | null>(null);
  const more = signal(false);
  const rev = signal("");
  const main = () => branches().find((b) => b.name === "main") ?? branches().find((b) => b.name === "master");
  void readBaseChoices(props.git).then(async (c) => {
    branches.set(c.branches);
    commits.set(c.commits);
    const name = main()?.name;
    if (!name) return;
    const out = await props.git(["merge-base", "HEAD", name]);
    if (out.code === 0) mergeBase.set(out.stdout.trim().slice(0, 7));
  });
  const useRev = () => {
    const r = rev().trim();
    if (r) props.onChoose({ kind: "commit", rev: r });
  };
  const last: Base = { kind: "commit", rev: "HEAD~1" };
  return (
    <View testID="base-chooser" class="mx-2 mt-1 max-h-96 overflow-hidden rounded-lg border border-border bg-popover py-1 shadow-lg">
      <Scroll scrollbar={themedScrollbar()}>
        <MenuRow testID="base:head" label="HEAD · uncommitted" chosen={props.base.kind === "head"} onPress={() => props.onChoose(HEAD_BASE)} />
        <If when={main()}>
          {(b) => (
            <MenuRow
              testID="base:main"
              label={`${b().name} · merge base`}
              detail={mergeBase()}
              chosen={sameBase(props.base, { kind: "branch", name: b().name })}
              onPress={() => props.onChoose({ kind: "branch", name: b().name })}
            />
          )}
        </If>
        <If when={commits().length > 1}>
          <MenuRow testID="base:last" label="Last commit" detail={commits()[1]?.short} chosen={sameBase(props.base, last)} onPress={() => props.onChoose(last)} />
        </If>
        <View class="mx-2 my-1 h-px bg-border" />
        <MenuRow testID="base:more" label="A branch or commit…" chosen={false} onPress={() => more.update((v) => !v)} />
        <If when={more()}>
          <View class="flex-row items-center gap-1.5 px-3 py-1.5">
            <Input
              testID="base-rev"
              accessibilityLabel="Commit or ref"
              class={`flex-1 rounded-sm border border-input px-2 py-0.5 ${SMALL} text-foreground`}
              placeholder="Any commit or ref"
              value={rev()}
              autoCapitalize="none"
              autoCorrect={false}
              submitBehavior="submit"
              onChange={(e) => rev.set(e.value)}
              onSubmit={useRev}
            />
            <IconButton testID="base-rev-use" name="check" label="Use this commit or ref" onPress={useRev} />
          </View>
          <If when={branches().length > 0}>
            <Text class={`px-3 pt-1.5 pb-0.5 ${SMALL} text-muted-foreground`}>Branch, since the merge base</Text>
            <Each of={branches()}>
              {(b) => (
                <MenuRow
                  testID={`base:branch:${b().name}`}
                  label={b().name}
                  detail={b().current ? "current" : undefined}
                  chosen={sameBase(props.base, { kind: "branch", name: b().name })}
                  onPress={() => props.onChoose({ kind: "branch", name: b().name })}
                />
              )}
            </Each>
          </If>
          <If when={commits().length > 0}>
            <Text class={`px-3 pt-1.5 pb-0.5 ${SMALL} text-muted-foreground`}>Commit</Text>
            <Each of={commits()}>
              {(c) => (
                <MenuRow
                  testID={`base:commit:${c().short}`}
                  label={c().subject}
                  detail={c().short}
                  chosen={sameBase(props.base, { kind: "commit", rev: c().short })}
                  onPress={() => props.onChoose({ kind: "commit", rev: c().short })}
                />
              )}
            </Each>
          </If>
        </If>
      </Scroll>
    </View>
  );
}

/** A file's added and removed lines, in the change colors. */
function Counts(props: { stat: { added: number; removed: number } | undefined; image: boolean }) {
  return (
    <If when={props.stat}>
      {(s) => (
        <If when={s().added >= 0} else={<Text class={`flex-none ${SMALL} text-muted-foreground`}>{props.image ? "image" : "binary"}</Text>}>
          <If when={s().added > 0}>
            <Text class="flex-none font-mono text-[11px] leading-[14px] tabular-nums text-change-added">{`+${s().added}`}</Text>
          </If>
          <If when={s().removed > 0}>
            <Text class="flex-none font-mono text-[11px] leading-[14px] tabular-nums text-change-deleted">{`−${s().removed}`}</Text>
          </If>
        </If>
      )}
    </If>
  );
}

function ChangeRow(props: {
  entry: ChangeEntry;
  stat: { added: number; removed: number } | undefined;
  current: boolean;
  onOpen: (path: string) => void;
}) {
  const change = () => props.entry.change;
  const mark = () => KIND_MARK[change().kind];
  const gone = () => change().kind === "deleted";
  return (
    <Button
      testID={`change:${change().path}`}
      accessibilityLabel={`${mark().label}: ${change().path}`}
      accessibilityState={{ selected: props.current }}
      onPress={() => props.onOpen(change().path)}
      tooltip={
        change().from === undefined ? undefined : (
          <Tooltip delay={300}>
            <View class="rounded-md border border-border bg-popover px-2 py-1 shadow-lg">
              <Text class={`${SMALL} text-popover-foreground`}>{`Renamed from ${change().from}`}</Text>
            </View>
          </Tooltip>
        )
      }
      class={`h-7 w-full flex-row items-baseline gap-2 px-3.5 py-0 text-left hover:bg-accent ${props.current ? "bg-accent" : ""}`}
    >
      <Text
        testID={`change-name:${change().path}`}
        style={{ textOverflow: "ellipsis-middle" }}
        class={`min-w-0 flex-1 line-clamp-1 text-(length:--text-sm) leading-[1.4286] ${gone() ? "line-through text-muted-foreground" : "text-foreground"}`}
      >
        {props.entry.name}
      </Text>
      <Counts stat={props.stat} image={isImage(change().path)} />
      <Text testID={`change-mark:${change().path}`} class={`w-3 flex-none text-right text-[11px] leading-[14px] font-semibold ${mark().class}`}>
        {mark().letter}
      </Text>
    </Button>
  );
}

/** The compare row's words after "Against". */
function againstParts(base: Base, commit: string | null | undefined): { name: string; note: string } {
  if (base.kind === "head") return { name: "HEAD", note: "uncommitted" };
  if (base.kind === "branch") return { name: base.name, note: commit ? `merge base ${commit.slice(0, 7)}` : "merge base" };
  return { name: base.rev === "HEAD~1" ? "Last commit" : base.rev, note: base.rev === "HEAD~1" && commit ? commit.slice(0, 7) : "" };
}

/** How long after one count of lines the next one starts. */
const STATS_EVERY_MS = 1500;

/**
 * The files changed in the open folder against the base, which can be
 * switched. Pressing a file, a deleted one too, reports its path in the
 * folder with `onOpen`; `current` is the path of the file shown, if any.
 */
export function ChangesPanel(props: {
  changes: FolderChanges;
  git: Git;
  current?: string | null;
  /** Counts the lines of the files listed; asked again while the panel is open. */
  stats?: (changes: readonly Change[]) => Promise<ChangeStats | null>;
  onOpen: (path: string) => void;
  /** Closes the sidebar, from the title row's button. */
  onClose: () => void;
}) {
  const choosing = signal(false);
  const result = computed(() => props.changes.result());
  const list = computed(() => {
    const r = result();
    return r?.state === "ok" ? r.changes : [];
  });
  const choose = (base: Base) => {
    props.changes.setBase(base);
    choosing.set(false);
  };
  const stats = signal<ChangeStats | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;
  let closed = false;
  const count = async () => {
    clearTimeout(timer);
    const mine = ++generation;
    const next = await props.stats?.(untracked(list));
    if (closed || mine !== generation) return;
    stats.set(next ?? null);
    timer = setTimeout(() => void count(), STATS_EVERY_MS);
  };
  // A new list or base is counted at once; after that, on the clock.
  effect(() => {
    list();
    props.changes.base();
    untracked(() => void count());
  });
  cleanup(() => {
    closed = true;
    clearTimeout(timer);
  });
  // Each group's heading and its files, one row each, for the virtualized list.
  const rows = computed(() =>
    groupChanges(list()).flatMap(({ folder, entries }): { key: string; folder: string; entry: ChangeEntry | null }[] => [
      // No path holds a NUL, so a heading's key is no file's.
      { key: `${NUL}${folder}`, folder, entry: null },
      ...entries.map((entry) => ({ key: entry.change.path, folder, entry })),
    ]),
  );
  const against = computed(() => againstParts(props.changes.base(), stats()?.commit));
  return (
    <View testID="changes-panel" class="flex-1">
      <SidebarTitle
        testID="changes-header"
        title="Changes"
        badge={result()?.state === "ok" ? (list().length === 1 ? "1 file" : `${list().length} files`) : null}
        badgeTestID="changes-count"
        onClose={props.onClose}
      />
      <If when={result()?.state !== "not-repo"}>
        <Button
          testID="base-toggle"
          accessibilityLabel="Choose the base"
          onPress={() => choosing.update((v) => !v)}
          class="h-9 w-full flex-row items-center gap-1.5 border-b border-border px-3.5 py-0 text-left hover:bg-accent"
        >
          <Text class={`flex-none ${SMALL} text-muted-foreground`}>Against</Text>
          <Text testID="base-label" style={{ textOverflow: "ellipsis-middle" }} class={`flex-none max-w-[140px] line-clamp-1 ${SMALL} font-semibold text-foreground`}>
            {against().name}
          </Text>
          <Text testID="base-note" class={`min-w-0 flex-1 line-clamp-1 ${SMALL} text-muted-foreground`}>
            {against().note ? `· ${against().note}` : ""}
          </Text>
          <Icon name={choosing() ? "chevron-up" : "chevron-down"} size={iconSize() * 0.75} />
        </Button>
        <If when={choosing()}>
          <BaseMenu git={props.git} base={props.changes.base()} onChoose={choose} />
        </If>
      </If>
      <If when={result()} else={<Text class="px-3.5 py-2 text-(length:--text-sm) leading-[1.4286] text-muted-foreground">Reading changes…</Text>}>
        {(r) => (
          <If when={r().state === "ok"} else={<Problem result={r()} />}>
            <If
              when={list().length > 0}
              else={
                <Text testID="no-changes" class="px-3.5 py-2 text-(length:--text-sm) leading-[1.4286] text-muted-foreground">
                  {`No changes against ${against().name}.`}
                </Text>
              }
            >
              {/* Virtualized: a change can touch thousands of files. */}
              <List testID="changes-list" scrollbar={themedScrollbar()} each={rows()} keyExtractor={(row) => row.key} class="flex-1">
                {(row) => (
                  <If
                    when={row().entry}
                    else={
                      <Text
                        testID={`change-group:${row().folder}`}
                        style={{ textOverflow: "ellipsis-middle" }}
                        class={`line-clamp-1 px-3.5 pt-3 pb-1 ${SMALL} text-muted-foreground`}
                      >
                        {row().folder || "Root"}
                      </Text>
                    }
                  >
                    {(entry) => (
                      <ChangeRow
                        entry={entry()}
                        stat={stats()?.lines.get(entry().change.path)}
                        current={entry().change.path === props.current}
                        onOpen={props.onOpen}
                      />
                    )}
                  </If>
                )}
              </List>
            </If>
          </If>
        )}
      </If>
      <If when={props.changes.base().kind === "branch" && ((stats()?.ahead ?? null) !== null || (stats()?.added ?? 0) + (stats()?.removed ?? 0) > 0) && stats()}>
        {(s) => (
          <View testID="changes-footer" class="mt-auto h-9 flex-row items-center gap-2 border-t border-border px-3.5">
            <Text class={`min-w-0 flex-1 line-clamp-1 ${SMALL} text-muted-foreground`}>
              {(s() as ChangeStats).ahead === null
                ? ""
                : `${(s() as ChangeStats).ahead} ${(s() as ChangeStats).ahead === 1 ? "commit" : "commits"} ahead of ${against().name}`}
            </Text>
            <Text class={`flex-none ${SMALL} tabular-nums text-muted-foreground`}>{`+${(s() as ChangeStats).added} −${(s() as ChangeStats).removed}`}</Text>
          </View>
        )}
      </If>
    </View>
  );
}

function Problem(props: { result: Exclude<ReturnType<FolderChanges["result"]>, null> }) {
  return (
    <If
      when={props.result.state === "not-repo"}
      else={
        <Text testID="changes-error" class="px-3 py-2 text-(length:--text-sm) leading-[1.4286] text-red-700 dark:text-red-300">
          {props.result.state === "error" ? props.result.message : ""}
        </Text>
      }
    >
      <Text testID="not-repo" class="px-3 py-2 text-(length:--text-sm) leading-[1.4286] text-muted-foreground">
        This folder is not in a git repository.
      </Text>
    </If>
  );
}
