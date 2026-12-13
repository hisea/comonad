// The Changes panel: the files changed in the open folder against a base,
// and the choice of that base. Text colors are set on every Text (see App.tsx).

import { computed, List, Scroll, signal, Text, View } from "nsh";
import { themedScrollbar } from "../app/scrollbars";
import { Button, Input } from "nsh/base";
import { Icon, iconSize } from "../app/Icon";
import { IconButton } from "../app/IconButton";
import { SidebarTitle } from "../app/SidebarTitle";
import { type Base, baseLabel, type Branch, type Change, type ChangeKind, type Commit, HEAD_BASE, readBaseChoices, sameBase } from "./changes";
import { FileIcon } from "../files/FileIcon";
import type { FolderChanges } from "./folderChanges";
import type { Git } from "./git";

/** The letter and color that mark a change, in the panel and the tree. */
export const KIND_MARK: Record<ChangeKind, { letter: string; label: string; class: string }> = {
  added: { letter: "A", label: "Added", class: "text-change-added" },
  untracked: { letter: "U", label: "Untracked", class: "text-change-untracked" },
  modified: { letter: "M", label: "Modified", class: "text-change-modified" },
  deleted: { letter: "D", label: "Deleted", class: "text-change-deleted" },
  renamed: { letter: "R", label: "Renamed", class: "text-change-renamed" },
};

function fileName(p: string): string {
  return p.slice(p.lastIndexOf("/") + 1);
}

function dirName(p: string): string {
  const at = p.lastIndexOf("/");
  return at < 0 ? "" : p.slice(0, at);
}

function ChoiceButton(props: { testID: string; label: string; detail?: string; chosen: boolean; onPress: () => void }) {
  return (
    <Button
      testID={props.testID}
      onPress={props.onPress}
      class={`mx-1 h-7 flex-row items-center gap-1.5 rounded-sm px-2 py-0 hover:bg-accent ${props.chosen ? "bg-accent" : ""}`}
    >
      <Text class="min-w-0 flex-1 line-clamp-1 text-(length:--text-xs) leading-[1.3333] text-foreground">{props.label}</Text>
      <If when={props.detail}>
        {(d) => <Text class="min-w-0 flex-1 line-clamp-1 text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{d()}</Text>}
      </If>
    </Button>
  );
}

/** The choices of base: HEAD, a branch, a recent commit or any commit by name. */
function BaseChooser(props: { git: Git; base: Base; onChoose: (base: Base) => void }) {
  const branches = signal<Branch[]>([]);
  const commits = signal<Commit[]>([]);
  const rev = signal("");
  void readBaseChoices(props.git).then((c) => {
    branches.set(c.branches);
    commits.set(c.commits);
  });
  const useRev = () => {
    const r = rev().trim();
    if (r) props.onChoose({ kind: "commit", rev: r });
  };
  return (
    <View testID="base-chooser" class="max-h-80 border-b border-border">
      <Scroll scrollbar={themedScrollbar()} class="py-1">
        <ChoiceButton
          testID="base:head"
          label={baseLabel(HEAD_BASE)}
          chosen={props.base.kind === "head"}
          onPress={() => props.onChoose(HEAD_BASE)}
        />
        <If when={branches().length > 0}>
          <Text class="px-3 pt-1.5 pb-0.5 text-(length:--text-xs) leading-[1.3333] font-medium text-muted-foreground">Branch (since the merge base)</Text>
          <Each of={branches()}>
            {(b) => (
              <ChoiceButton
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
          <Text class="px-3 pt-1.5 pb-0.5 text-(length:--text-xs) leading-[1.3333] font-medium text-muted-foreground">Commit</Text>
          <Each of={commits()}>
            {(c) => (
              <ChoiceButton
                testID={`base:commit:${c().short}`}
                label={c().short}
                detail={c().subject}
                chosen={sameBase(props.base, { kind: "commit", rev: c().short })}
                onPress={() => props.onChoose({ kind: "commit", rev: c().short })}
              />
            )}
          </Each>
        </If>
      </Scroll>
      <View class="flex-row items-center gap-1.5 px-3 py-1.5">
        <Input
          testID="base-rev"
          accessibilityLabel="Commit or ref"
          class="flex-1 rounded-sm border border-input px-2 py-0.5 text-(length:--text-xs) leading-[1.3333] text-foreground"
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
    </View>
  );
}

function ChangeRow(props: { change: Change; current: boolean; onOpen: (path: string) => void }) {
  const mark = () => KIND_MARK[props.change.kind];
  const gone = () => props.change.kind === "deleted";
  return (
    <Button
      testID={`change:${props.change.path}`}
      accessibilityLabel={`${mark().label}: ${props.change.path}`}
      accessibilityState={{ selected: props.current }}
      onPress={() => props.onOpen(props.change.path)}
      class={`mx-1 h-7 flex-row items-center gap-1.5 rounded-sm px-2 py-0 hover:bg-accent ${props.current ? "bg-accent" : ""}`}
    >
      <FileIcon testID={`change-icon:${props.change.path}`} name={fileName(props.change.path)} />
      <Text class={`w-3 text-(length:--text-xs) leading-[1.3333] font-medium aria-selected:text-accent-foreground ${mark().class}`}>{mark().letter}</Text>
      <Text class={`min-w-0 flex-1 line-clamp-1 text-(length:--text-xs) leading-[1.3333] text-foreground ${gone() ? "line-through" : ""}`}>{fileName(props.change.path)}</Text>
      <Text class="min-w-0 flex-1 line-clamp-1 text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
        {props.change.from !== undefined ? `← ${props.change.from}` : dirName(props.change.path)}
      </Text>
    </Button>
  );
}

/**
 * The files changed in the open folder against the base, which can be
 * switched. Pressing a file, a deleted one too, reports its path in the
 * folder with `onOpen`; `current` is the path of the file shown, if any.
 */
export function ChangesPanel(props: {
  changes: FolderChanges;
  git: Git;
  current?: string | null;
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
          class="flex-row items-center gap-1.5 border-b border-border px-3 py-1 hover:bg-accent"
        >
          <Text class="flex-none text-(length:--text-xs) leading-[1.3333] text-muted-foreground">Against</Text>
          <Text testID="base-label" style={{ numberOfLines: 1, textOverflow: "ellipsis-middle" }} class="min-w-0 flex-1 text-(length:--text-xs) leading-[1.3333] text-foreground">
            {baseLabel(props.changes.base())}
          </Text>
          <Icon name="chevron-down" size={iconSize() * 0.75} class={`flex-none ${choosing() ? "rotate-180" : ""}`} />
        </Button>
        <If when={choosing()}>
          <BaseChooser git={props.git} base={props.changes.base()} onChoose={choose} />
        </If>
      </If>
      <If when={result()} else={<Text class="px-3 py-2 text-(length:--text-sm) leading-[1.4286] text-muted-foreground">Reading changes…</Text>}>
        {(r) => (
          <If when={r().state === "ok"} else={<Problem result={r()} />}>
            <If
              when={list().length > 0}
              else={<Text testID="no-changes" class="px-3 py-2 text-(length:--text-sm) leading-[1.4286] text-muted-foreground">No changes</Text>}
            >
              {/* Virtualized: a change can touch thousands of files. */}
              <List
                testID="changes-list"
                scrollbar={themedScrollbar()}
                each={list()}
                keyExtractor={(c) => c.path}
                class="flex-1"
                contentClass="py-1"
              >
                {(c) => <ChangeRow change={c()} current={c().path === props.current} onOpen={props.onOpen} />}
              </List>
            </If>
          </If>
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
