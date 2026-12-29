// The parts of the annotation UI: the actions for a selection, the form, an
// annotation's block in the editor, the bar of stale annotations and the
// panel of all of them. Text colors are set on every Text (see App.tsx).

import type { Intent } from "./model";
import { batch, Clipboard, cleanup, computed, effect, keymap, Scroll, signal, Text, View } from "nsh";
import { Button, Input, Tooltip } from "nsh/base";
import { Icon, iconSize, type IconTone } from "../app/Icon";
import { IconButton } from "../app/IconButton";
import { SidebarTitle } from "../app/SidebarTitle";
import type { AgentConfig } from "./connect";
import { COPY_KEY } from "./copy";
import { anchor, anchorAll } from "./anchor";
import type { FolderAnnotations } from "./folder";
import { agentReply, annotationLine, firstLine, insertedLines, insertionAsChip, kindName } from "./draw";
import { scopeKey, scopeLabel } from "./scope";
import { lineSpan } from "./export";
import { themedScrollbar } from "../app/scrollbars";
import { reserveKeys } from "../keybindings/reserved";
import {
  type Annotation,
  type Filter,
  type Kind,
  type Range,
  comparePositions,
  createAnnotation,
  draftContent,
  editableText,
  FILTERS,
  isHandled,
  isRemoved,
  shownBy,
  withEditedText,
} from "./model";
import { UI_FAMILY } from "../app/uiFonts";
import { writeClipboard } from "../app/clipboard";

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
      <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">{props.label}</Text>
    </Button>
  );
}

/**
 * The actions on a selection, floating over the editor's top right corner;
 * only a comment with `commentOnly`. `onHover` hears the pointer come onto
 * them and leave.
 */
export function SelectionActions(props: {
  onAction: (kind: Kind) => void;
  commentOnly?: boolean;
  onHover?: (inside: boolean) => void;
}) {
  const action = (kind: Kind, label: string) => (
    <Button
      testID={`annotate-${kind}`}
      accessibilityLabel={label}
      onPress={() => props.onAction(kind)}
      class="flex-row items-center gap-1.5 rounded-sm px-2 py-1 hover:bg-accent"
    >
      <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">{label}</Text>
      <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{ACTION_HINTS[kind]}</Text>
    </Button>
  );
  return (
    <View
      testID="selection-actions"
      class="absolute right-5 top-2 flex-row gap-0.5 rounded-md border border-border bg-background p-0.5 shadow-md"
      onMouseEnter={() => props.onHover?.(true)}
      onMouseLeave={() => props.onHover?.(false)}
    >
      {action("comment", "Comment")}
      <If when={!props.commentOnly}>
        {action("deletion", "Suggest deletion")}
        {action("insertion", "Suggest insertion")}
      </If>
    </View>
  );
}

const INTENT_CHOICES: { intent: Intent | null; label: string }[] = [
  { intent: null, label: "Comment" },
  { intent: "question", label: "Question" },
  { intent: "change", label: "Change request" },
];

/** The form to write or change an annotation: Save (cmd+Enter) and Cancel (Escape). */
export function AnnotationForm(props: {
  title: string;
  value: string;
  placeholder: string;
  code: boolean;
  canSave: boolean;
  /** A comment's kind, chosen in its form; absent for a suggestion's. */
  intent?: Intent | null;
  onIntent?: (intent: Intent | null) => void;
  onChange: (value: string) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  // The form is an input over the code: the editor's keys stay out of it.
  cleanup(reserveKeys(["escape", "mod+enter", "mod+a", "backspace", "delete"]));
  // "always" and over the focused input: the input has the focus, and keeps these keys otherwise.
  keymap.bind("escape", () => props.onCancel(), { when: "always", overFocused: true });
  keymap.bind("mod+enter", () => props.canSave && props.onSave(), { when: "always", overFocused: true });
  return (
    <View testID="annotation-form" class="m-1 flex-1 gap-1.5 rounded-md border border-sky-500 bg-background p-2">
      {/* Each text of the form keeps to one line: its block's height counts on it (`HEIGHTS.form`). */}
      <Text class="line-clamp-1 text-(length:--text-xs) leading-[1.3333] font-medium text-sky-700 dark:text-sky-300">{props.title}</Text>
      <If when={props.onIntent}>
        {(choose) => (
          <View class="flex-row gap-1">
            <Each of={INTENT_CHOICES}>
              {(choice) => (
                <Button
                  testID={`annotation-intent:${choice().intent ?? "comment"}`}
                  accessibilityState={{ selected: (props.intent ?? null) === choice().intent }}
                  onPress={() => choose()(choice().intent)}
                  class={`rounded-sm px-2 py-0.5 ${(props.intent ?? null) === choice().intent ? "bg-accent" : "hover:bg-accent"}`}
                >
                  <Text class="line-clamp-1 text-(length:--text-xs) leading-[1.3333] text-foreground">{choice().label}</Text>
                </Button>
              )}
            </Each>
          </View>
        )}
      </If>
      <Input
        testID="annotation-input"
        accessibilityLabel={props.title}
        class={`h-16 rounded-sm border border-input px-2 py-1 text-(length:--text-sm) leading-[1.4286] text-foreground ${props.code ? "font-mono" : ""}`}
        scrollbar={themedScrollbar()}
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
          class="rounded-sm bg-primary-fill px-3 py-1 active:bg-primary-fill/90 disabled:opacity-50"
        >
          <Text class="text-(length:--text-xs) leading-[1.3333] text-primary-fill-foreground">Save</Text>
        </Button>
        <SmallButton testID="annotation-cancel" label="Cancel" onPress={props.onCancel} />
        <Text class="line-clamp-1 min-w-0 flex-1 text-(length:--text-xs) leading-[1.3333] text-muted-foreground">⌘↩ to save, Esc to cancel</Text>
      </View>
    </View>
  );
}

/** The tint of each kind's mark on its card. */
const CARD_TONE: Record<Kind, IconTone> = { comment: "primary", deletion: "destructive", insertion: "added" };

/** "Comment · line 7 · pending": the kind, bold, and where and how it stands, quiet. */
function cardMeta(a: Annotation, lineName: string): string {
  const state = isHandled(a) ? "handled" : a.status;
  return ` · ${lineName} ${annotationLine(a) + 1} · ${state}`;
}

/** What the status of `a` adds to its kind's name: nothing while pending. */
function statusName(a: Annotation): string {
  return a.status === "pending" ? kindName(a) : `${kindName(a)} (${isHandled(a) ? "handled" : a.status})`;
}

const CARD_SMALL = "text-(length:--text-xs) leading-[1.3333]";

/** The agent's reply under a handled annotation, in the editor and in the panel. */
function Reply(props: { testID: string; reply: string; class?: string }) {
  return (
    <View testID={props.testID} class={`flex-row gap-1.5 ${props.class ?? ""}`} selectable>
      <Text class="text-(length:--text-xs) leading-[1.3333] font-medium text-sky-700 dark:text-sky-300">Agent</Text>
      <Text class="flex-1 text-(length:--text-xs) leading-[1.3333] text-foreground">{props.reply}</Text>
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
  /** What the line is called: a diff says which side it is of. */
  lineName?: string;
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
    // In the interface font: inside an editor the block would take the code's.
    <View testID={`annotation:${line()}`} class="group/card min-w-0 flex-1 flex-row pt-1 pr-10 pb-2">
      <View
        class={`max-w-[666px] flex-1 flex-row gap-2.5 rounded-lg border border-border px-3 py-[9px] ${lines() && !handled() ? "bg-diff-added" : "bg-chrome"}`}
      >
        <View class={`mt-px flex-none ${a().status === "pending" ? "" : "opacity-60"}`}>
          <Icon name="message-square" tone={handled() ? "muted" : CARD_TONE[a().kind]} />
        </View>
        <View class="min-w-0 flex-1 gap-[3px]">
          <View class={`h-[18px] flex-row items-center gap-0 ${a().status === "pending" ? "" : "opacity-60"}`}>
            <Text
              testID={handled() ? `handled:${line()}` : undefined}
              style={{ fontFamily: UI_FAMILY }}
              class={`flex-none ${CARD_SMALL} font-semibold ${handled() ? "text-muted-foreground" : "text-foreground"}`}
            >
              {kindName(a())}
            </Text>
            <Text class={`min-w-0 flex-1 line-clamp-1 ${CARD_SMALL} text-muted-foreground`} style={{ fontFamily: UI_FAMILY }}>{cardMeta(a(), props.lineName ?? "line")}</Text>
            <View class="flex-row items-center opacity-0 group-hover/card:opacity-100">
            <If
              when={handled()}
              else={
                <IconButton
                  testID={`edit:${line()}`}
                  name="pencil"
                  label={`Edit ${kindName(a()).toLowerCase()}`}
                  size={iconSize() * 0.875}
                  small
                  onPress={props.onEdit}
                />
              }
            >
              <If when={props.onReopen}>
                {(reopen) => (
                  <SmallButton testID={`reopen:${line()}`} label="Reopen" accessibilityLabel={`Reopen ${kindName(a()).toLowerCase()}`} onPress={reopen()} />
                )}
              </If>
            </If>
            <IconButton
              testID={`delete:${line()}`}
              name="x"
              label={`Delete ${kindName(a()).toLowerCase()}`}
              size={iconSize() * 0.875}
              small
              onPress={props.onDelete}
            />
            </View>
          </View>
          <View class={`gap-0 ${a().status === "pending" ? "" : "opacity-60"}`}>
            <If when={removed()}>
              <View selectable>
                <Text testID={`removed:${line()}`} class="font-mono text-(length:--text-code-small) text-change-deleted line-through">
                  {removed()}
                </Text>
              </View>
            </If>
            <If when={body()}>
              <View selectable>
                <Text
                  style={lines() ? undefined : { fontFamily: UI_FAMILY }}
                  class={
                    lines()
                      ? `font-mono text-(length:--text-code-small) ${handled() ? "text-muted-foreground" : "text-foreground"}`
                      : `text-(length:--text-sm) leading-[1.5] ${handled() ? "text-muted-foreground" : "text-foreground"}`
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
      </View>
    </View>
  );
}

/** What a view of one file draws its annotations from. */
export interface FileNotes {
  notes: FolderAnnotations | null;
  /** The file's path relative to the folder. */
  path: string;
  /** The file's text: annotations are found in it. */
  text: string;
  /** Which annotations are drawn. */
  filter: Filter;
  /** Made on a branch view: what new annotations record. */
  branch?: string | null;
  commit?: string | null;
}

/**
 * The annotations of a file that the filter shows, found in its text as it
 * is now: `live` where they are, `stale` those whose quote is gone. A handled
 * one whose quote is gone (the agent changed that text) is not a problem: it
 * is listed in the panel only.
 */
export function fileAnnotations(props: FileNotes) {
  const mine = computed(() =>
    props.notes ? props.notes.all().filter((a) => a.path === props.path && shownBy(props.filter, a)) : [],
  );
  // Anchoring runs in Rust: its answer arrives a moment after the text or the list changes.
  const anchored = signal<Awaited<ReturnType<typeof anchorAll>>>([]);
  effect(() => {
    const list = mine();
    const text = props.text;
    let live = true;
    void anchorAll(list, text).then((next) => {
      if (live) anchored.set(next);
    });
    return () => {
      live = false;
    };
  });
  const live = computed(() => anchored().filter((r) => !r.stale).map((r) => r.annotation));
  const stale = computed(() => anchored().filter((r) => r.stale && !isHandled(r.annotation)).map((r) => r.annotation));
  return { live, stale };
}

/**
 * What an annotation being written starts from: its kind, its place (an
 * annotation without content, to find it again after a reload) and, for an
 * insertion, what goes before its text.
 */
interface Draft {
  kind: Kind;
  base: Annotation;
  prefix: string;
}

/**
 * Writing annotations in a view of one file: the draft of a new one, and the
 * one being edited, with their form. `onEnd` runs as a form closes.
 */
export function annotationForms(props: FileNotes, live: () => readonly Annotation[], onEnd: () => void) {
  const draft = signal<Draft | null>(null);
  const editing = signal<string | null>(null);
  const body = signal("");
  const intent = signal<Intent | null>(null);

  // Where the draft is in the text as it is now.
  const draftRange = computed(() => {
    const d = draft();
    return d ? anchor(d.base, props.text).annotation.range : null;
  });

  const end = () => {
    batch(() => {
      draft.set(null);
      editing.set(null);
      body.set("");
    });
    onEnd();
  };

  /** Starts a draft of `kind` on `range` (an empty one for an insertion), `prefix` before an insertion's text. */
  const start = (kind: Kind, range: Range, prefix = "") => {
    if (!props.notes) return;
    const base = createAnnotation({
      path: props.path,
      text: props.text,
      range,
      content: { kind: "comment", text: "" },
      branch: props.branch ?? undefined,
      commit: props.commit ?? undefined,
    });
    batch(() => {
      editing.set(null);
      body.set("");
      intent.set(null);
      draft.set({ kind, base, prefix });
    });
  };

  const saveDraft = () => {
    const d = draft();
    const notes = props.notes;
    if (!d || !notes) return;
    const content = draftContent(d.kind, body(), d.prefix, intent() ?? undefined);
    const found = anchor(d.base, props.text);
    // Gone from the text while it was written: it is kept, and listed as stale.
    const made = found.stale
      ? ({ ...d.base, ...content } as Annotation)
      : createAnnotation({
          path: props.path,
          text: props.text,
          range: found.annotation.range,
          content,
          id: d.base.id,
          branch: props.branch ?? undefined,
          commit: props.commit ?? undefined,
        });
    notes.add(made);
    end();
  };

  const startEdit = (a: Annotation) => {
    batch(() => {
      draft.set(null);
      body.set(editableText(a));
      intent.set(a.kind === "comment" ? (a.intent ?? null) : null);
      editing.set(a.id);
    });
  };

  const saveEdit = () => {
    const notes = props.notes;
    const a = live().find((x) => x.id === editing());
    if (!notes || !a) return end();
    let next = withEditedText(a, body());
    if (next.kind === "comment") {
      const { intent: _, ...rest } = next;
      next = { ...rest, ...(intent() ? { intent: intent()! } : {}) };
    }
    // Changed after it was sent: the agent has not seen it as it is now.
    const changed = JSON.stringify(next) !== JSON.stringify(a);
    if (changed) notes.replace(a.status === "sent" ? { ...next, status: "pending" } : next);
    end();
  };

  const remove = (id: string) => {
    if (editing() === id) end();
    props.notes?.remove(id);
  };

  const form = (kind: Kind, title: string, onSave: () => void) => (
    <AnnotationForm
      title={title}
      value={body()}
      placeholder={kind === "comment" ? "Write a comment" : kind === "deletion" ? "Why (optional)" : "The text to insert"}
      code={kind === "insertion"}
      canSave={kind === "deletion" || body().trim().length > 0}
      intent={intent()}
      onIntent={kind === "comment" ? (next) => intent.set(next) : undefined}
      onChange={(v) => body.set(v)}
      onSave={onSave}
      onCancel={end}
    />
  );

  return {
    draft,
    draftRange,
    editing,
    start,
    startEdit,
    remove,
    end,
    /** The draft's form. */
    draftForm: () => <If when={draft()}>{(d) => form(d().kind, kindName(d().kind), saveDraft)}</If>,
    /** `a`'s card, or its form while it is edited. */
    card: (a: () => Annotation) => (
      <If
        when={editing() === a().id}
        else={
          <AnnotationCard
            annotation={a()}
            onEdit={() => startEdit(a())}
            onDelete={() => remove(a().id)}
            onReopen={() => props.notes?.reopen(a().id)}
          />
        }
      >
        {form(a().kind, `Edit ${kindName(a()).toLowerCase()}`, saveEdit)}
      </If>
    ),
  };
}

/** The annotations of the open file whose quote is no longer in it, above the editor. */
export function StaleBar(props: { stale: readonly Annotation[]; onDelete: (id: string) => void }) {
  const count = () => props.stale.length;
  return (
    <View testID="stale-bar" class="max-h-40 border-b border-border bg-orange-500/10">
      <Text class="px-3 pt-1.5 text-(length:--text-xs) leading-[1.3333] font-medium text-orange-800 dark:text-orange-300">
        {count() === 1
          ? "1 annotation no longer matches the file"
          : `${count()} annotations no longer match the file`}
      </Text>
      <Scroll testID="stale-list" scrollbar={themedScrollbar()} class="min-h-0 shrink px-3 pb-1.5">
        <Each of={props.stale}>
          {(a, i) => (
            <View testID={`stale:${i()}`} class="flex-row items-center gap-2 py-0.5">
              <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{kindName(a())}</Text>
              <Text class="line-clamp-1 font-mono text-(length:--text-xs) leading-[1.3333] text-foreground">{`“${firstLine(a().quote) || "…"}”`}</Text>
              <Text class="line-clamp-1 flex-1 text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{summary(a())}</Text>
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
  // The row clamps it to its lines: enough characters to fill them.
  if (a.kind === "comment") return firstLine(a.text, 200);
  if (a.kind === "deletion") return firstLine(a.note ?? "", 200);
  return firstLine(insertedLines(a), 200);
}

/** "line 7", or "lines 10–14" for more; a comment on removed code names where it was. */
function rowLines(a: Annotation): string {
  return isRemoved(a) ? `line ${a.range.start.line + 1}` : lineSpan(a.range).label;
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
/** "sent 14:02", with the day for one of an earlier day. */
function sentLabel(at: string | undefined): string {
  const date = at ? new Date(at) : null;
  if (!date || Number.isNaN(date.getTime())) return "sent";
  const two = (n: number) => String(n).padStart(2, "0");
  const day = date.toDateString() === new Date().toDateString() ? "" : `${date.getMonth() + 1}/${date.getDate()} `;
  return `sent ${day}${two(date.getHours())}:${two(date.getMinutes())}`;
}

const rowId = (a: Annotation) => `${a.path}:${a.range.start.line + 1}`;

const FILTER_NAMES: Record<Filter, string> = { pending: "Pending", handled: "Done", all: "All" };

const NONE_SHOWN: Record<Filter, string> = {
  pending: "No pending annotations",
  handled: "No handled annotations",
  all: "No annotations yet",
};

/** Pending / Done / All: which annotations the panel and the code view show. */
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
            <Text class={`text-(length:--text-xs) leading-[1.3333] ${props.filter === f() ? "text-foreground" : "text-muted-foreground"}`}>
              {f() === "handled" && props.handled > 0 ? `Done · ${props.handled}` : FILTER_NAMES[f()]}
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
      said = (await writeClipboard(props.config.snippet)) === "failed" ? "Cannot copy" : "Copied";
    } catch {
      said = "Cannot copy";
    }
    clearTimeout(timer);
    copied.set(said);
    timer = setTimeout(() => copied.set(null), 2000);
  };
  return (
    <View testID="agent-config" class="gap-1.5 border-b border-border bg-muted/40 px-3 py-2">
      <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
        Let a coding agent working in this folder fetch these annotations and reply to them over MCP: install
        comonad-mcp (see the README), then save this as
      </Text>
      <View selectable>
        <Text testID="agent-config-file" class="font-mono text-(length:--text-xs) leading-[1.3333] text-foreground">{props.config.file}</Text>
      </View>
      <View selectable class="rounded-sm border border-border bg-background px-2 py-1">
        <Text testID="agent-config-snippet" class="font-mono text-(length:--text-xs) leading-[1.3333] text-foreground">{props.config.snippet.trimEnd()}</Text>
      </View>
      <View class="flex-row items-center gap-2">
        <IconButton testID="copy-agent-config" name="copy" label="Copy the MCP configuration" onPress={() => void copy()} />
        <If when={copied()}>{(text) => <Text testID="agent-config-copied" class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{text()}</Text>}</If>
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
  /** The MCP configuration for the folder. */
  agent: AgentConfig;
  /** Whether the instructions for connecting an agent show. */
  showConnect: boolean;
  onShowConnect: (open: boolean) => void;
  onSelect: (a: Annotation) => void;
  onCopy: () => void;
  /** Closes the sidebar, from the title row's button. */
  onClose: () => void;
}) {
  const groups = computed(() => byFile(props.notes.all().filter((a) => shownBy(props.filter, a))));
  const handled = computed(() => props.notes.all().filter(isHandled).length);
  // Pending: neither sent nor handled, what "Copy for agent" copies.
  const pending = computed(() => props.notes.all().filter((a) => a.status === "pending").length);
  const sent = computed(() => groups().flatMap((g) => g.list.filter((a) => a.status === "sent")));
  const row = (a: () => Annotation) => (
                    <View class="mx-1.5 mb-1.5 rounded-lg border border-border">
                      <View class="flex-row items-center rounded-lg">
                        <Button
                          testID={`panel:${rowId(a())}`}
                          onPress={() => props.onSelect(a())}
                          class={`min-w-0 flex-1 gap-1 overflow-hidden rounded-lg px-2 py-2 hover:bg-accent ${a().status === "pending" ? "" : "opacity-60"}`}
                        >
                          <View class="min-w-0 flex-row items-center gap-1.5 overflow-hidden">
                            <Text class={`min-w-0 line-clamp-1 text-(length:--text-xs) leading-[1.3333] font-semibold ${isHandled(a()) ? "text-muted-foreground" : "text-foreground"}`}>{kindName(a())}</Text>
                            <Text class="min-w-0 line-clamp-1 text-(length:--text-xs) leading-[1.3333] text-muted-foreground" style={{ flexShrink: 100 }}>{a().status === "sent" ? `· ${a().path.slice(a().path.lastIndexOf("/") + 1)} ${rowLines(a())}` : `· ${rowLines(a())}`}</Text>
                            <If when={a().status === "sent"}>
                              <Text class="flex-none text-(length:--text-xs) leading-[1.3333] text-muted-foreground">·</Text>
                              <Text testID={`sent:${rowId(a())}`} class="flex-none text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{sentLabel(a().sentAt)}</Text>
                            </If>
                            <If when={isHandled(a())}>
                              <Text testID={`handled:${rowId(a())}`} class="flex-none text-(length:--text-xs) leading-[1.3333] text-muted-foreground">handled</Text>
                            </If>
                            <If when={props.notes.stale().has(a().id)}>
                              <Text class="min-w-0 line-clamp-1 text-(length:--text-xs) leading-[1.3333] text-orange-700 dark:text-orange-300">no longer matches</Text>
                            </If>
                          </View>
                          <Text class={`${a().status === "sent" ? "line-clamp-2" : "line-clamp-3"} text-(length:--text-sm) leading-[1.4286] text-foreground`}>
                            {summary(a()) || `“${firstLine(a().quote)}”`}
                          </Text>
                        </Button>
                        <If when={a().status === "sent"}>
                          <IconButton
                            testID={`unsend:${rowId(a())}`}
                            small
                            name="arrow-left"
                            label="Set back to pending"
                            onPress={() => props.notes.setStatus([a().id], "pending")}
                          />
                          <IconButton
                            testID={`resolve:${rowId(a())}`}
                            small
                            name="check"
                            label="Mark handled"
                            onPress={() => props.notes.setStatus([a().id], "resolved")}
                          />
                        </If>
                        <If when={isHandled(a())}>
                          <IconButton
                            testID={`panel-reopen:${rowId(a())}`}
                            small
                            name="refresh-cw"
                            label="Reopen handled annotation"
                            onPress={() => props.notes.reopen(a().id)}
                          />
                          <IconButton
                            testID={`panel-delete:${rowId(a())}`}
                            small
                            name="x"
                            label="Delete handled annotation"
                            onPress={() => props.notes.remove(a().id)}
                          />
                        </If>
                      </View>
                      <If when={agentReply(a())}>
                        {(reply) => <Reply testID={`panel-reply:${rowId(a())}`} reply={reply()} class="px-2 pb-1 pl-6" />}
                      </If>
                    </View>
  );
  const sentOpen = signal(false);
  const scopeMenu = signal(false);
  const shownScope = computed(() => props.notes.scope());
  const scopeName = computed(() => (shownScope() ? scopeLabel(shownScope()!) : "the folder"));
  const currentName = computed(() => {
    const s = props.notes.currentScope();
    return s ? scopeLabel(s) : "the folder";
  });
  /** The scope's kind, as the row's icon: a branch, or a commit on a detached HEAD. */
  const scopeIcon = computed(() => (shownScope()?.branch ? "git-branch" : "circle-dot"));
  return (
    <View testID="annotations-panel" class="flex-1">
      <SidebarTitle
        testID="annotations-header"
        title="Annotations"
        badge={pending() > 0 ? `${pending()} pending` : null}
        badgeTestID="pending-count"
        onClose={props.onClose}
      />
      <View testID="annotations-scope" class="border-b border-border px-3 py-1.5">
        <Button
          testID="scope-pill"
          accessibilityLabel={`Annotations of ${scopeName()}`}
          tooltip={
            <Tooltip delay={300}>
              <View class="max-w-[360px] rounded-md border border-border bg-popover px-2 py-1 shadow-md">
                <Text testID="scope-name-full" class="text-(length:--text-xs) leading-[1.3333] text-popover-foreground">
                  {scopeName()}
                </Text>
              </View>
            </Tooltip>
          }
          onPress={() => {
            const open = !scopeMenu();
            scopeMenu.set(open);
            if (open) void props.notes.loadScopes();
          }}
          class="w-full min-w-0 flex-row items-center gap-1.5 overflow-hidden rounded-md border border-border px-2 py-1 hover:bg-accent"
        >
          <Icon testID="scope-kind" name={scopeIcon()} size={iconSize() * 0.75} class="flex-none" />
          <Text
            testID="scope-name"
            style={{ numberOfLines: 1, textOverflow: "ellipsis-middle" }}
            class="min-w-0 flex-1 text-(length:--text-sm) leading-[1.4286] font-semibold text-foreground"
          >
            {scopeName()}
          </Text>
          <If when={shownScope()?.branch ? shownScope()!.short : null}>
            {(short) => (
              <Text testID="scope-short" class="flex-none font-mono text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{short()}</Text>
            )}
          </If>
          <If when={!props.notes.viewingCurrent()}>
            <Text testID="scope-older" class="flex-none text-(length:--text-xs) leading-[1.3333] text-muted-foreground">older</Text>
          </If>
          <Icon testID="scope-chevron" name="chevron-down" size={iconSize() * 0.75} class="flex-none" />
        </Button>
      </View>
      <If when={scopeMenu()}>
        <View testID="scope-menu" class="border-b border-border bg-muted/30 px-2 py-1">
          <Button
            testID="scope-current"
            onPress={() => {
              scopeMenu.set(false);
              void props.notes.showCurrent();
            }}
            class="w-full min-w-0 flex-row items-center gap-2 rounded-sm px-2 py-1 hover:bg-accent"
          >
            <Text class="flex-none text-(length:--text-xs) leading-[1.3333] text-muted-foreground">Now</Text>
            <Text style={{ numberOfLines: 1, textOverflow: "ellipsis-middle" }} class="min-w-0 flex-1 text-(length:--text-xs) leading-[1.3333] text-foreground">{currentName()}</Text>
          </Button>
          <Each of={props.notes.scopes()}>
            {(s) => (
              <View class="flex-row items-center rounded-sm">
                <Button
                  testID={`scope-entry:${scopeLabel(s().scope)}`}
                  onPress={() => {
                    if (shownScope() && scopeKey(shownScope()!) === scopeKey(s().scope)) return;
                    void props.notes.viewScope(s().scope);
                  }}
                  class={`min-w-0 flex-1 flex-row items-center gap-2 rounded-sm px-2 py-1 hover:bg-accent ${
                    shownScope() && scopeKey(shownScope()!) === scopeKey(s().scope) ? "bg-accent" : ""
                  }`}
                >
                  <Text style={{ numberOfLines: 1, textOverflow: "ellipsis-middle" }} class="min-w-0 flex-1 text-(length:--text-xs) leading-[1.3333] text-foreground">{scopeLabel(s().scope)}</Text>
                  <Text class="flex-none text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
                    {`${s().scope.short} · ${s().pending} pending`}
                  </Text>
                </Button>
                <SmallButton
                  testID={`scope-remove:${scopeLabel(s().scope)}`}
                  label="Remove"
                  accessibilityLabel={`Remove the annotations of ${scopeLabel(s().scope)}`}
                  onPress={() => void props.notes.removeStoredScope(s().scope)}
                />
              </View>
            )}
          </Each>
        </View>
      </If>
      <If when={props.notes.renameOffer()}>
        {(offered) => (
          <View testID="rename-offer" class="flex-row items-center gap-2 border-b border-border bg-muted/40 px-3 py-1.5">
            <Text class="flex-1 text-(length:--text-xs) leading-[1.3333] text-foreground">
              {`This worktree was on ${scopeLabel(offered().scope)}; use its annotations for ${currentName()}?`}
            </Text>
            <SmallButton testID="rename-use" label="Use" accessibilityLabel="Use these annotations" onPress={() => void props.notes.acceptRename()} />
            <SmallButton testID="rename-dismiss" label="Not now" accessibilityLabel="Keep them where they are" onPress={() => props.notes.dismissRename()} />
          </View>
        )}
      </If>
      <View testID="annotation-actions" class="h-9 flex-row items-center gap-2 border-b border-border px-3">
        <IconButton
          testID="copy-for-agent"
          name="clipboard-copy"
          label="Copy for agent"
          showLabel
          labelClass="text-primary-fill-foreground"
          shortcut={COPY_KEY}
          tooltip={pending() === 0 ? "No pending annotations to copy" : undefined}
          disabled={pending() === 0}
          tone="on-primary"
          class="min-w-0 flex-row gap-1.5 rounded-md bg-primary-fill px-2 py-1 hover:bg-primary-fill/90"
          onPress={props.onCopy}
        />
        <View class="flex-1" />
        <IconButton
          testID="connect-agent"
          name="plug"
          label={props.showConnect ? "Hide how to connect an agent" : "Connect an agent"}
          pressed={props.showConnect}
          onPress={() => props.onShowConnect(!props.showConnect)}
        />
      </View>
      <If when={props.showConnect}>
        <ConnectAgent config={props.agent} />
      </If>
      <View class="flex-row border-b border-border px-3 py-1.5">
        <FilterBar filter={props.filter} handled={handled()} onFilter={props.onFilter} />
      </View>
      <If when={props.notes.error()}>
        {(error) => <Text class="px-3 py-1.5 text-(length:--text-xs) leading-[1.3333] text-red-700 dark:text-red-300">{error()}</Text>}
      </If>
      <If
        when={groups().length > 0}
        else={
          <View testID="no-annotations" class="flex-1 items-center justify-center gap-1 px-4 py-6">
            <Text class="text-center text-(length:--text-sm) leading-[1.4286] text-foreground">{NONE_SHOWN[props.filter]}</Text>
            <Text testID="no-annotations-hint" class="text-center text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
              Select code, then choose Comment, Suggest deletion or Suggest insertion.
            </Text>
          </View>
        }
      >
        <Scroll scrollbar={themedScrollbar()} class="flex-1">
          <Each of={groups()}>
            {(g) => (
              <View class="pb-1">
                <View testID={`panel-file:${g().path}`} class={g().list.every((a) => a.status === "sent") ? "hidden" : "flex-row items-baseline gap-1.5 px-3 pt-2.5 pb-1"}>
                  <Text class="flex-none text-(length:--text-xs) leading-[1.3333] font-semibold text-foreground">
                    {g().path.slice(g().path.lastIndexOf("/") + 1)}
                  </Text>
                  <Text class="min-w-0 flex-1 line-clamp-1 text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
                    {g().path.slice(0, Math.max(0, g().path.lastIndexOf("/")))}
                  </Text>
                </View>
                <Each of={g().list.filter((a) => a.status !== "sent")}>{(a) => row(a)}</Each>
              </View>
            )}
          </Each>
          <If when={sent().length > 0}>
            {/* The agent has these: folded to their count until asked for. */}
            <Button
              testID="sent-section"
              accessibilityLabel={`Sent to agent · ${sent().length}`}
              accessibilityState={{ expanded: sentOpen() }}
              onPress={() => sentOpen.update((open) => !open)}
              class="flex-row items-center gap-1 px-3 pt-3 pb-1.5 hover:bg-accent"
            >
              <Icon name={sentOpen() ? "chevron-down" : "chevron-right"} size={iconSize() * 0.75} />
              <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
                {`Sent to agent · ${sent().length}`}
              </Text>
            </Button>
            <If when={sentOpen()}>
              <Each of={sent()}>{(a) => row(a)}</Each>
            </If>
          </If>
        </Scroll>
      </If>
    </View>
  );
}

