// The parts of the annotation UI: the actions for a selection, the form, an
// annotation's block in the editor, the bar of stale annotations and the
// panel of all of them. Text colors are set on every Text (see App.tsx).

import { computed, keymap, Scroll, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { COPY_HINT } from "./copy";
import type { FolderAnnotations } from "./annotations/folder";
import { annotationLine, firstLine, insertedLines, insertionAsChip, kindName } from "./annotations/draw";
import { type Annotation, type Kind, comparePositions, isRemoved } from "./annotations/model";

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

/**
 * An annotation's block in the editor or the diff: what it says, with Edit and
 * Delete. A comment on removed code shows the removed lines, unless
 * `hideRemoved` (the diff shows them right above).
 */
export function AnnotationCard(props: { annotation: Annotation; onEdit: () => void; onDelete: () => void; hideRemoved?: boolean }) {
  const a = () => props.annotation;
  // 1-based, for the test ids: the annotation's, which follows the text as it reloads.
  const line = () => annotationLine(a()) + 1;
  const removed = () => (isRemoved(a()) && !props.hideRemoved ? a().quote.replace(/\n$/, "") : "");
  const lines = () => a().kind === "insertion" && !insertionAsChip(a() as never);
  const body = () => {
    const x = a();
    if (x.kind === "comment") return x.text;
    if (x.kind === "deletion") return x.note ?? "";
    return insertedLines(x);
  };
  return (
    <View
      testID={`annotation:${line()}`}
      class={`m-1 flex-1 rounded-md border-l-4 ${CARD[a().kind].border} ${lines() ? "bg-green-500/10 dark:bg-green-400/10" : "bg-muted/60"} ${a().status === "sent" ? "opacity-60" : ""} px-2 py-1`}
    >
      <View class="flex-row items-center gap-2">
        <Text class={`flex-1 text-xs font-medium ${CARD[a().kind].title}`}>
          {a().status === "pending" ? kindName(a()) : `${kindName(a())} (${a().status})`}
        </Text>
        <SmallButton testID={`edit:${line()}`} label="Edit" accessibilityLabel={`Edit ${kindName(a()).toLowerCase()}`} onPress={props.onEdit} />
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
                ? "font-mono text-[13px] text-green-800 dark:text-green-200"
                : "text-sm text-foreground"
            }
          >
            {body()}
          </Text>
        </View>
      </If>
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

/**
 * The panel of every annotation of the open folder, by file, with how many are
 * pending and "Copy for agent". The sent ones can be set back to pending or
 * resolved; the resolved ones are kept in a "Resolved" group, collapsed, where
 * they can be deleted.
 */
export function AnnotationsPanel(props: {
  notes: FolderAnnotations;
  onSelect: (a: Annotation) => void;
  onCopy: () => void;
}) {
  const groups = computed(() => byFile(props.notes.all().filter((a) => a.status !== "resolved")));
  const resolved = computed(() => byFile(props.notes.all().filter((a) => a.status === "resolved")));
  const resolvedCount = computed(() => resolved().reduce((n, g) => n + g.list.length, 0));
  const showResolved = signal(false);
  const pending = computed(() => props.notes.all().filter((a) => a.status === "pending").length);
  const empty = () => groups().length === 0 && resolved().length === 0;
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
      <If when={props.notes.error()}>
        {(error) => <Text class="px-3 py-1.5 text-xs text-red-700 dark:text-red-300">{error()}</Text>}
      </If>
      <If when={!empty()} else={<Text class="px-3 py-2 text-sm text-muted-foreground">No annotations yet</Text>}>
        <Scroll class="flex-1">
          <Each of={groups()}>
            {(g) => (
              <View class="pb-1">
                <Text class="px-3 pt-2 pb-0.5 text-xs font-medium text-muted-foreground">{g().path}</Text>
                <Each of={g().list}>
                  {(a) => (
                    <View class={`mx-1 flex-row items-center rounded-sm ${a().status === "sent" ? "opacity-60" : ""}`}>
                      <Button
                        testID={`panel:${rowId(a())}`}
                        onPress={() => props.onSelect(a())}
                        class="flex-1 gap-0.5 rounded-sm px-2 py-1 hover:bg-accent"
                      >
                        <View class="flex-row gap-1.5">
                          <Text class="text-xs text-muted-foreground">{`${a().range.start.line + 1}`}</Text>
                          <Text class="text-xs text-foreground">{kindName(a())}</Text>
                          <If when={a().status === "sent"}>
                            <Text testID={`sent:${rowId(a())}`} class="text-xs text-muted-foreground">sent</Text>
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
                          label="Resolve"
                          accessibilityLabel="Mark resolved"
                          onPress={() => props.notes.setStatus([a().id], "resolved")}
                        />
                      </If>
                    </View>
                  )}
                </Each>
              </View>
            )}
          </Each>
          <If when={resolved().length > 0}>
            <View class="border-t border-border pb-1">
              <Button
                testID="resolved-toggle"
                accessibilityLabel={showResolved() ? "Hide resolved annotations" : "Show resolved annotations"}
                onPress={() => showResolved.update((v) => !v)}
                class="mx-1 mt-1 flex-row items-center gap-1.5 rounded-sm px-2 py-1 hover:bg-accent"
              >
                <Text class="text-xs text-muted-foreground">{showResolved() ? "▾" : "▸"}</Text>
                <Text class="text-xs font-medium text-muted-foreground">{`Resolved (${resolvedCount()})`}</Text>
              </Button>
              <If when={showResolved()}>
                <Each of={resolved()}>
                  {(g) => (
                    <View>
                      <Text class="px-3 pt-1 pb-0.5 text-xs text-muted-foreground">{g().path}</Text>
                      <Each of={g().list}>
                        {(a) => (
                          <View>
                            <View testID={`resolved:${rowId(a())}`} class="mx-1 flex-row items-center gap-1.5 px-2 py-0.5">
                              <Text class="text-xs text-muted-foreground">{`${a().range.start.line + 1}`}</Text>
                              <Text class="line-clamp-1 flex-1 text-xs text-muted-foreground">
                                {`${kindName(a())}: ${summary(a()) || `“${firstLine(a().quote)}”`}`}
                              </Text>
                              <SmallButton
                                testID={`resolved-delete:${rowId(a())}`}
                                label="Delete"
                                accessibilityLabel="Delete resolved annotation"
                                onPress={() => props.notes.remove(a().id)}
                              />
                            </View>
                            {/* What the agent said it did, when it marked the annotation handled over MCP. */}
                            <If when={a().reply}>
                              {(reply) => (
                                <Text testID={`reply:${rowId(a())}`} class="mx-1 px-2 pb-1 pl-6 text-xs text-foreground">
                                  {`Agent: ${reply()}`}
                                </Text>
                              )}
                            </If>
                          </View>
                        )}
                      </Each>
                    </View>
                  )}
                </Each>
              </If>
            </View>
          </If>
        </Scroll>
      </If>
    </View>
  );
}
