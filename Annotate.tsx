// The parts of the annotation UI: the actions for a selection, the form, an
// annotation's block in the editor, the bar of stale annotations and the
// panel of all of them. Text colors are set on every Text (see App.tsx).

import { Clipboard, cleanup, computed, keymap, Scroll, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import type { AgentConfig } from "./connect";
import { COPY_HINT } from "./copy";
import type { FolderAnnotations } from "./annotations/folder";
import { agentReply, annotationLine, firstLine, insertedLines, insertionAsChip, kindName } from "./annotations/draw";
import { type Annotation, type Filter, type Kind, comparePositions, FILTERS, isHandled, isRemoved, shownBy } from "./annotations/model";

/** The keys of the three actions. */
export const ACTION_KEYS: Record<Kind, string> = {
  comment: "mod+alt+m",
  deletion: "mod+alt+d",
  insertion: "mod+alt+i",
};

const ACTION_HINTS: Record<Kind, string> = { comment: "⌘⌥M", deletion: "⌘⌥D", insertion: "⌘⌥I" };

function SmallButton(props: { testID?: string; label: string; accessibilityLabel?: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Button
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      disabled={props.disabled}
      onPress={props.onPress}
      class="rounded-sm px-2 py-0.5 hover:bg-accent disabled:opacity-50"
    >
      <Text class="text-xs text-foreground">{props.label}</Text>
    </Button>
  );
}

/** The actions on a selection, floating over the editor's top right corner; only a comment with `commentOnly`. */
export function SelectionActions(props: { onAction: (kind: Kind) => void; commentOnly?: boolean }) {
  const action = (kind: Kind, label: string) => (
    <Button
      testID={`annotate-${kind}`}
      accessibilityLabel={label}
      onPress={() => props.onAction(kind)}
      class="flex-row items-center gap-1.5 rounded-sm px-2 py-1 hover:bg-accent"
    >
      <Text class="text-xs text-foreground">{label}</Text>
      <Text class="text-xs text-muted-foreground">{ACTION_HINTS[kind]}</Text>
    </Button>
  );
  return (
    <View
      testID="selection-actions"
      class="absolute right-5 top-2 flex-row gap-0.5 rounded-md border border-border bg-background p-0.5 shadow-md"
    >
      {action("comment", "Comment")}
      <If when={!props.commentOnly}>
        {action("deletion", "Suggest deletion")}
        {action("insertion", "Suggest insertion")}
      </If>
    </View>
  );
}

/** The form to write or change an annotation: Save (cmd+Enter) and Cancel (Escape). */
export function AnnotationForm(props: {
  title: string;
  value: string;
  placeholder: string;
  code: boolean;
  canSave: boolean;
  onChange: (value: string) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  // "always" and over the focused input: the input has the focus, and keeps these keys otherwise.
  keymap.bind("escape", () => props.onCancel(), { when: "always", overFocused: true });
  keymap.bind("mod+enter", () => props.canSave && props.onSave(), { when: "always", overFocused: true });
  return (
    <View testID="annotation-form" class="m-1 flex-1 gap-1.5 rounded-md border border-sky-500 bg-background p-2">
      <Text class="text-xs font-medium text-sky-700 dark:text-sky-300">{props.title}</Text>
      <Input
        testID="annotation-input"
        accessibilityLabel={props.title}
        class={`h-16 rounded-sm border border-input px-2 py-1 text-sm text-foreground ${props.code ? "font-mono" : ""}`}
        multiline
        autoFocus
        autoCapitalize="none"
        autoCorrect={false}
        placeholder={props.placeholder}
        value={props.value}
        onChange={(e) => props.onChange(e.value)}
      />
      <View class="flex-row items-center gap-2">
        <Button
          testID="annotation-save"
          disabled={!props.canSave}
          onPress={props.onSave}
          class="rounded-sm bg-primary px-3 py-1 active:bg-primary/90 disabled:opacity-50"
        >
          <Text class="text-xs text-primary-foreground">Save</Text>
        </Button>
        <SmallButton testID="annotation-cancel" label="Cancel" onPress={props.onCancel} />
        <Text class="text-xs text-muted-foreground">⌘↩ to save, Esc to cancel</Text>
      </View>
    </View>
  );
}

const CARD: Record<Kind, { border: string; title: string }> = {
  comment: { border: "border-yellow-500", title: "text-yellow-800 dark:text-yellow-300" },
  deletion: { border: "border-red-500", title: "text-red-700 dark:text-red-300" },
  insertion: { border: "border-green-600", title: "text-green-800 dark:text-green-300" },
};

/** What the status of `a` adds to its kind's name: nothing while pending. */
function statusName(a: Annotation): string {
  return a.status === "pending" ? kindName(a) : `${kindName(a)} (${isHandled(a) ? "handled" : a.status})`;
}

/** The agent's reply under a handled annotation, in the editor and in the panel. */
function Reply(props: { testID: string; reply: string; class?: string }) {
  return (
    <View testID={props.testID} class={`flex-row gap-1.5 ${props.class ?? ""}`} selectable>
      <Text class="text-xs font-medium text-sky-700 dark:text-sky-300">Agent</Text>
      <Text class="flex-1 text-xs text-foreground">{props.reply}</Text>
    </View>
  );
}

/**
 * An annotation's block in the editor or the diff: what it says, with Edit and
 * Delete. A comment on removed code shows the removed lines, unless
 * `hideRemoved` (the diff shows them right above). A handled one is muted,
 * with the agent's reply under it, and is reopened rather than edited.
 */
export function AnnotationCard(props: {
  annotation: Annotation;
  onEdit: () => void;
  onDelete: () => void;
  onReopen?: () => void;
  hideRemoved?: boolean;
}) {
  const a = () => props.annotation;
  // 1-based, for the test ids: the annotation's, which follows the text as it reloads.
  const line = () => annotationLine(a()) + 1;
  const removed = () => (isRemoved(a()) && !props.hideRemoved ? a().quote.replace(/\n$/, "") : "");
  const lines = () => a().kind === "insertion" && !insertionAsChip(a() as never);
  const handled = () => isHandled(a());
  const body = () => {
    const x = a();
    if (x.kind === "comment") return x.text;
    if (x.kind === "deletion") return x.note ?? "";
    return insertedLines(x);
  };
  return (
    <View
      testID={`annotation:${line()}`}
      class={`m-1 flex-1 rounded-md border-l-4 ${handled() ? "border-muted-foreground/40" : CARD[a().kind].border} ${lines() && !handled() ? "bg-green-500/10 dark:bg-green-400/10" : "bg-muted/60"} px-2 py-1`}
    >
      <View class={`gap-0 ${a().status === "pending" ? "" : "opacity-60"}`}>
        <View class="flex-row items-center gap-2">
          <Text
            testID={handled() ? `handled:${line()}` : undefined}
            class={`flex-1 text-xs font-medium ${handled() ? "text-muted-foreground" : CARD[a().kind].title}`}
          >
            {statusName(a())}
          </Text>
          <If
            when={handled()}
            else={
              <SmallButton testID={`edit:${line()}`} label="Edit" accessibilityLabel={`Edit ${kindName(a()).toLowerCase()}`} onPress={props.onEdit} />
            }
          >
            <If when={props.onReopen}>
              {(reopen) => (
                <SmallButton testID={`reopen:${line()}`} label="Reopen" accessibilityLabel={`Reopen ${kindName(a()).toLowerCase()}`} onPress={reopen()} />
              )}
            </If>
          </If>
          <SmallButton testID={`delete:${line()}`} label="Delete" accessibilityLabel={`Delete ${kindName(a()).toLowerCase()}`} onPress={props.onDelete} />
        </View>
        <If when={removed()}>
          <View selectable>
            <Text testID={`removed:${line()}`} class="font-mono text-[13px] text-red-700 line-through dark:text-red-300">
              {removed()}
            </Text>
          </View>
        </If>
        <If when={body()}>
          <View selectable>
            <Text
              class={
                lines()
                  ? `font-mono text-[13px] ${handled() ? "text-muted-foreground" : "text-green-800 dark:text-green-200"}`
                  : `text-sm ${handled() ? "text-muted-foreground" : "text-foreground"}`
              }
            >
              {body()}
            </Text>
          </View>
        </If>
      </View>
      {/* Not muted: it is what there is to read. */}
      <If when={agentReply(a())}>{(reply) => <Reply testID={`reply:${line()}`} reply={reply()} class="pt-1" />}</If>
    </View>
  );
}

/** The annotations of the open file whose quote is no longer in it, above the editor. */
export function StaleBar(props: { stale: readonly Annotation[]; onDelete: (id: string) => void }) {
  const count = () => props.stale.length;
  return (
    <View testID="stale-bar" class="max-h-40 border-b border-border bg-orange-500/10">
      <Text class="px-3 pt-1.5 text-xs font-medium text-orange-800 dark:text-orange-300">
        {count() === 1
          ? "1 annotation no longer matches the file"
          : `${count()} annotations no longer match the file`}
      </Text>
      <Scroll class="px-3 pb-1.5">
        <Each of={props.stale}>
          {(a, i) => (
            <View testID={`stale:${i()}`} class="flex-row items-center gap-2 py-0.5">
              <Text class="text-xs text-muted-foreground">{kindName(a())}</Text>
              <Text class="line-clamp-1 font-mono text-xs text-foreground">{`“${firstLine(a().quote) || "…"}”`}</Text>
              <Text class="line-clamp-1 flex-1 text-xs text-muted-foreground">{summary(a())}</Text>
              <SmallButton testID={`stale-delete:${i()}`} label="Delete" accessibilityLabel="Delete stale annotation" onPress={() => props.onDelete(a().id)} />
            </View>
          )}
        </Each>
      </Scroll>
    </View>
  );
}

/** What an annotation says, on one line. */
function summary(a: Annotation): string {
  if (a.kind === "comment") return firstLine(a.text);
  if (a.kind === "deletion") return firstLine(a.note ?? "");
  return firstLine(insertedLines(a));
}

/** `annotations` by file, files in path order, annotations in line order. */
function byFile(annotations: readonly Annotation[]): { path: string; list: Annotation[] }[] {
  const byPath = new Map<string, Annotation[]>();
  for (const a of annotations) {
    const list = byPath.get(a.path);
    if (list) list.push(a);
    else byPath.set(a.path, [a]);
  }
  return [...byPath.keys()].sort().map((path) => ({
    path,
    list: byPath.get(path)!.slice().sort((a, b) => comparePositions(a.range.start, b.range.start)),
  }));
}

/** An annotation's id in the panel's test ids: its file and its 1-based line. */
const rowId = (a: Annotation) => `${a.path}:${a.range.start.line + 1}`;

const FILTER_NAMES: Record<Filter, string> = { pending: "Pending", handled: "Handled", all: "All" };

const NONE_SHOWN: Record<Filter, string> = {
  pending: "No pending annotations",
  handled: "No handled annotations",
  all: "No annotations yet",
};

/** Pending / Handled / All: which annotations the panel and the code view show. */
function FilterBar(props: { filter: Filter; handled: number; onFilter: (f: Filter) => void }) {
  return (
    <View testID="annotation-filter" class="flex-row gap-0.5 rounded-md bg-muted p-0.5">
      <Each of={FILTERS}>
        {(f) => (
          <Button
            testID={`filter:${f()}`}
            accessibilityLabel={`Show ${FILTER_NAMES[f()].toLowerCase()} annotations`}
            onPress={() => props.onFilter(f())}
            class={`rounded-sm px-2 py-0.5 ${props.filter === f() ? "bg-background shadow-sm" : "hover:bg-accent"}`}
          >
            <Text class={`text-xs ${props.filter === f() ? "text-foreground" : "text-muted-foreground"}`}>
              {f() === "handled" && props.handled > 0 ? `Handled · ${props.handled}` : FILTER_NAMES[f()]}
            </Text>
          </Button>
        )}
      </Each>
    </View>
  );
}

/** "Connect an agent": the MCP configuration for the open folder, and a button that copies it. */
function ConnectAgent(props: { config: AgentConfig }) {
  const copied = signal<string | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(timer));
  const copy = async () => {
    let said: string;
    try {
      said = (await Clipboard.writeText(props.config.snippet)) === "failed" ? "Cannot copy" : "Copied";
    } catch {
      said = "Cannot copy";
    }
    clearTimeout(timer);
    copied.set(said);
    timer = setTimeout(() => copied.set(null), 2000);
  };
  return (
    <View testID="agent-config" class="gap-1.5 border-b border-border bg-muted/40 px-3 py-2">
      <Text class="text-xs text-muted-foreground">
        Let a coding agent working in this folder fetch these annotations and reply to them over MCP: install
        comonad-mcp (see the README), then save this as
      </Text>
      <View selectable>
        <Text testID="agent-config-file" class="font-mono text-xs text-foreground">{props.config.file}</Text>
      </View>
      <View selectable class="rounded-sm border border-border bg-background px-2 py-1">
        <Text testID="agent-config-snippet" class="font-mono text-xs text-foreground">{props.config.snippet.trimEnd()}</Text>
      </View>
      <View class="flex-row items-center gap-2">
        <Button
          testID="copy-agent-config"
          accessibilityLabel="Copy the MCP configuration"
          onPress={() => void copy()}
          class="rounded-sm bg-primary px-2 py-1 active:bg-primary/90"
        >
          <Text class="text-xs text-primary-foreground">Copy</Text>
        </Button>
        <If when={copied()}>{(text) => <Text testID="agent-config-copied" class="text-xs text-muted-foreground">{text()}</Text>}</If>
      </View>
    </View>
  );
}

/**
 * The panel of the annotations of the open folder, by file, as `filter` picks
 * them, with how many are pending and "Copy for agent". The sent ones can be
 * set back to pending or marked handled; the handled ones are muted, with the
 * agent's reply under them, and can be reopened or deleted.
 */
export function AnnotationsPanel(props: {
  notes: FolderAnnotations;
  filter: Filter;
  onFilter: (f: Filter) => void;
  /** The MCP configuration for the folder, or why there is none. */
  agent: AgentConfig | string;
  onSelect: (a: Annotation) => void;
  onCopy: () => void;
}) {
  const groups = computed(() => byFile(props.notes.all().filter((a) => shownBy(props.filter, a))));
  const handled = computed(() => props.notes.all().filter(isHandled).length);
  // Pending: neither sent nor handled, what "Copy for agent" copies.
  const pending = computed(() => props.notes.all().filter((a) => a.status === "pending").length);
  const showConnect = signal(false);
  return (
    <View testID="annotations-panel" class="flex-1">
      <View class="flex-row items-center gap-2 border-b border-border px-3 py-1.5">
        <Text class="flex-1 text-sm font-medium text-foreground">Annotations</Text>
        <Text testID="pending-count" class="text-xs text-muted-foreground">{`${pending()} pending`}</Text>
      </View>
      <View class="flex-row items-center gap-2 border-b border-border px-3 py-1.5">
        <Button
          testID="copy-for-agent"
          accessibilityLabel="Copy for agent"
          disabled={pending() === 0}
          onPress={props.onCopy}
          class="flex-row items-center gap-1.5 rounded-sm bg-primary px-2 py-1 active:bg-primary/90 disabled:opacity-50"
        >
          <Text class="text-xs text-primary-foreground">Copy for agent</Text>
          <Text class="text-xs text-primary-foreground/70">{COPY_HINT}</Text>
        </Button>
        <If when={pending() === 0}>
          <Text testID="copy-disabled-reason" class="flex-1 text-xs text-muted-foreground">
            No pending annotations to copy
          </Text>
        </If>
      </View>
      <Button
        testID="connect-agent"
        accessibilityLabel={showConnect() ? "Hide how to connect an agent" : "Connect an agent"}
        onPress={() => showConnect.update((v) => !v)}
        class="flex-row items-center gap-1.5 border-b border-border px-3 py-1 hover:bg-accent"
      >
        <Text class="text-xs text-muted-foreground">{showConnect() ? "▾" : "▸"}</Text>
        <Text class="text-xs text-foreground">Connect an agent</Text>
      </Button>
      <If when={showConnect()}>
        <If
          when={typeof props.agent === "string" ? null : props.agent}
          else={
            <Text testID="agent-config-unavailable" class="border-b border-border px-3 py-2 text-xs text-red-700 dark:text-red-300">
              {`No agent can be connected: there is no annotation store to share. ${props.agent as string}`}
            </Text>
          }
        >
          {(config) => <ConnectAgent config={config()} />}
        </If>
      </If>
      <View class="flex-row border-b border-border px-3 py-1.5">
        <FilterBar filter={props.filter} handled={handled()} onFilter={props.onFilter} />
      </View>
      <If when={props.notes.error()}>
        {(error) => <Text class="px-3 py-1.5 text-xs text-red-700 dark:text-red-300">{error()}</Text>}
      </If>
      <If
        when={groups().length > 0}
        else={<Text testID="no-annotations" class="px-3 py-2 text-sm text-muted-foreground">{NONE_SHOWN[props.filter]}</Text>}
      >
        <Scroll class="flex-1">
          <Each of={groups()}>
            {(g) => (
              <View class="pb-1">
                <Text class="px-3 pt-2 pb-0.5 text-xs font-medium text-muted-foreground">{g().path}</Text>
                <Each of={g().list}>
                  {(a) => (
                    <View class="mx-1">
                      <View class="flex-row items-center rounded-sm">
                        <Button
                          testID={`panel:${rowId(a())}`}
                          onPress={() => props.onSelect(a())}
                          class={`flex-1 gap-0.5 rounded-sm px-2 py-1 hover:bg-accent ${a().status === "pending" ? "" : "opacity-60"}`}
                        >
                          <View class="flex-row gap-1.5">
                            <Text class="text-xs text-muted-foreground">{`${a().range.start.line + 1}`}</Text>
                            <Text class={`text-xs ${isHandled(a()) ? "text-muted-foreground" : "text-foreground"}`}>{kindName(a())}</Text>
                            <If when={a().status === "sent"}>
                              <Text testID={`sent:${rowId(a())}`} class="text-xs text-muted-foreground">sent</Text>
                            </If>
                            <If when={isHandled(a())}>
                              <Text testID={`handled:${rowId(a())}`} class="text-xs text-muted-foreground">handled</Text>
                            </If>
                            <If when={props.notes.stale().has(a().id)}>
                              <Text class="text-xs text-orange-700 dark:text-orange-300">no longer matches</Text>
                            </If>
                          </View>
                          <Text class="line-clamp-1 text-xs text-muted-foreground">
                            {summary(a()) || `“${firstLine(a().quote)}”`}
                          </Text>
                        </Button>
                        <If when={a().status === "sent"}>
                          <SmallButton
                            testID={`unsend:${rowId(a())}`}
                            label="Pending"
                            accessibilityLabel="Set back to pending"
                            onPress={() => props.notes.setStatus([a().id], "pending")}
                          />
                          <SmallButton
                            testID={`resolve:${rowId(a())}`}
                            label="Handled"
                            accessibilityLabel="Mark handled"
                            onPress={() => props.notes.setStatus([a().id], "resolved")}
                          />
                        </If>
                        <If when={isHandled(a())}>
                          <SmallButton
                            testID={`panel-reopen:${rowId(a())}`}
                            label="Reopen"
                            accessibilityLabel="Reopen handled annotation"
                            onPress={() => props.notes.reopen(a().id)}
                          />
                          <SmallButton
                            testID={`panel-delete:${rowId(a())}`}
                            label="Delete"
                            accessibilityLabel="Delete handled annotation"
                            onPress={() => props.notes.remove(a().id)}
                          />
                        </If>
                      </View>
                      <If when={agentReply(a())}>
                        {(reply) => <Reply testID={`panel-reply:${rowId(a())}`} reply={reply()} class="px-2 pb-1 pl-6" />}
                      </If>
                    </View>
                  )}
                </Each>
              </View>
            )}
          </Each>
        </Scroll>
      </If>
    </View>
  );
}

