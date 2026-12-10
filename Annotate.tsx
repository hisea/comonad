// The parts of the annotation UI: the actions for a selection, the form, an
// annotation's block in the editor, the bar of stale annotations and the
// panel of all of them. Text colors are set on every Text (see App.tsx).

import { computed, keymap, Scroll, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import type { FolderAnnotations } from "./annotations/folder";
import { annotationLine, firstLine, insertedLines, insertionAsChip, kindName } from "./annotations/draw";
import { type Annotation, type Kind, comparePositions } from "./annotations/model";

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

/** The actions on a selection, floating over the editor's top right corner. */
export function SelectionActions(props: { onAction: (kind: Kind) => void }) {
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
      {action("deletion", "Suggest deletion")}
      {action("insertion", "Suggest insertion")}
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

/** An annotation's block in the editor: what it says, with Edit and Delete. */
export function AnnotationCard(props: { annotation: Annotation; onEdit: () => void; onDelete: () => void }) {
  const a = () => props.annotation;
  // 1-based, for the test ids: the annotation's, which follows the text as it reloads.
  const line = () => annotationLine(a()) + 1;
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
      class={`m-1 flex-1 rounded-md border-l-4 ${CARD[a().kind].border} ${lines() ? "bg-green-500/10 dark:bg-green-400/10" : "bg-muted/60"} px-2 py-1`}
    >
      <View class="flex-row items-center gap-2">
        <Text class={`flex-1 text-xs font-medium ${CARD[a().kind].title}`}>
          {a().status === "pending" ? kindName(a()) : `${kindName(a())} (${a().status})`}
        </Text>
        <SmallButton testID={`edit:${line()}`} label="Edit" accessibilityLabel={`Edit ${kindName(a()).toLowerCase()}`} onPress={props.onEdit} />
        <SmallButton testID={`delete:${line()}`} label="Delete" accessibilityLabel={`Delete ${kindName(a()).toLowerCase()}`} onPress={props.onDelete} />
      </View>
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

/** The panel of every annotation of the open folder, by file, with how many are pending. */
export function AnnotationsPanel(props: { notes: FolderAnnotations; onSelect: (a: Annotation) => void }) {
  const groups = computed(() => {
    const byPath = new Map<string, Annotation[]>();
    for (const a of props.notes.all()) {
      const list = byPath.get(a.path);
      if (list) list.push(a);
      else byPath.set(a.path, [a]);
    }
    return [...byPath.keys()].sort().map((path) => ({
      path,
      list: byPath.get(path)!.slice().sort((a, b) => comparePositions(a.range.start, b.range.start)),
    }));
  });
  const pending = computed(() => props.notes.all().filter((a) => a.status === "pending").length);
  return (
    <View testID="annotations-panel" class="flex-1">
      <View class="flex-row items-center gap-2 border-b border-border px-3 py-1.5">
        <Text class="flex-1 text-sm font-medium text-foreground">Annotations</Text>
        <Text testID="pending-count" class="text-xs text-muted-foreground">{`${pending()} pending`}</Text>
      </View>
      <If when={props.notes.error()}>
        {(error) => <Text class="px-3 py-1.5 text-xs text-red-700 dark:text-red-300">{error()}</Text>}
      </If>
      <If when={groups().length > 0} else={<Text class="px-3 py-2 text-sm text-muted-foreground">No annotations yet</Text>}>
        <Scroll class="flex-1">
          <Each of={groups()}>
            {(g) => (
              <View class="pb-1">
                <Text class="px-3 pt-2 pb-0.5 text-xs font-medium text-muted-foreground">{g().path}</Text>
                <Each of={g().list}>
                  {(a) => (
                    <Button
                      testID={`panel:${a().path}:${a().range.start.line + 1}`}
                      onPress={() => props.onSelect(a())}
                      class="mx-1 gap-0.5 rounded-sm px-2 py-1 hover:bg-accent"
                    >
                      <View class="flex-row gap-1.5">
                        <Text class="text-xs text-muted-foreground">{`${a().range.start.line + 1}`}</Text>
                        <Text class="text-xs text-foreground">{kindName(a())}</Text>
                        <If when={props.notes.stale().has(a().id)}>
                          <Text class="text-xs text-orange-700 dark:text-orange-300">no longer matches</Text>
                        </If>
                      </View>
                      <Text class="line-clamp-1 text-xs text-muted-foreground">
                        {summary(a()) || `“${firstLine(a().quote)}”`}
                      </Text>
                    </Button>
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
