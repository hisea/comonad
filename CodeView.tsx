import { batch, cleanup, computed, effect, keymap, signal, Text, untracked, View } from "nsh";
import {
  Button,
  Editor,
  type EditorBlock,
  type EditorDecoration,
  type EditorRef,
  type EditorSearchResult,
  Input,
} from "nsh/base";
import { currentWindow } from "nsh/desktop";
import path from "path";
import { ACTION_KEYS, AnnotationCard, AnnotationForm, SelectionActions, StaleBar } from "./Annotate";
import { anchor, anchorAll } from "./annotations/anchor";
import {
  annotationBlocks,
  annotationDecorations,
  annotationsAt,
  DRAFT,
  insertedLines,
  insertionPoint,
  kindName,
  ordered,
} from "./annotations/draw";
import type { FolderAnnotations } from "./annotations/folder";
import { type Annotation, type Content, type Kind, type Range, comparePositions, createAnnotation } from "./annotations/model";
import { relativeTo } from "./annotations/paths";
import type { LineChange } from "./diff";
import { editorText, lineEnding, setUnsaved, withLineEnding } from "./edit";
import { type FileContent, READ_LIMIT } from "./file";
import { type AnchorRequest, MarkdownView } from "./MarkdownView";
import { type DiskState, openFile } from "./openFile";

/** A plain message in place of the editor. */
function Message(props: { text: string }) {
  return (
    <View class="flex-1 items-center justify-center bg-background p-6">
      <Text testID="code-message" class="text-sm text-muted-foreground">
        {props.text}
      </Text>
    </View>
  );
}

function describe(content: FileContent): string {
  switch (content.kind) {
    case "binary":
      return "This file is not text.";
    case "tooLarge":
      return `This file is too large to show (over ${READ_LIMIT / 1024 / 1024} MiB).`;
    case "error":
      return `Cannot read this file: ${content.message}`;
    default:
      return "";
  }
}

function matchCount(result: EditorSearchResult | null, query: string): string {
  if (!query) return "";
  if (!result) return "";
  if (result.error) return "Invalid search";
  if (result.count === 0) return "No matches";
  const of = result.count >= 10_000 ? "10,000+" : String(result.count);
  return result.current == null ? `${of} matches` : `${result.current + 1} of ${of}`;
}

/** The find bar over the editor: next / previous and a match count. Escape closes it. */
function FindBar(props: {
  query: string;
  result: EditorSearchResult | null;
  onQuery: (query: string) => void;
  onNext: () => void;
  onPrevious: () => void;
  onClose: () => void;
}) {
  // "always": the find field has the focus, and a text input keeps Escape otherwise.
  keymap.bind("escape", () => props.onClose(), { when: "always" });
  return (
    <View testID="find-bar" class="flex-row items-center gap-2 border-b border-border bg-background px-3 py-1.5">
      <Input
        testID="find-input"
        accessibilityLabel="Find"
        class="w-64 rounded-sm border border-input px-2 py-1 text-sm text-foreground"
        placeholder="Find"
        value={props.query}
        autoFocus
        selectTextOnFocus
        autoCapitalize="none"
        autoCorrect={false}
        submitBehavior="submit"
        onChange={(e) => props.onQuery(e.value)}
        onSubmit={() => props.onNext()}
      />
      <Text testID="find-count" class="min-w-20 text-xs text-muted-foreground">
        {matchCount(props.result, props.query)}
      </Text>
      <Button testID="find-previous" accessibilityLabel="Previous match" onPress={props.onPrevious} class="rounded-sm px-2 py-1 hover:bg-accent">
        <Text class="text-sm text-foreground">↑</Text>
      </Button>
      <Button testID="find-next" accessibilityLabel="Next match" onPress={props.onNext} class="rounded-sm px-2 py-1 hover:bg-accent">
        <Text class="text-sm text-foreground">↓</Text>
      </Button>
      <View class="flex-1" />
      <Button testID="find-close" accessibilityLabel="Close find" onPress={props.onClose} class="rounded-sm px-2 py-1 hover:bg-accent">
        <Text class="text-sm text-foreground">×</Text>
      </Button>
    </View>
  );
}

/** The editor's marks for the lines a reload changed: a tint, a gutter bar and a mark on the overview ruler. */
function changeDecorations(changes: readonly LineChange[], text: string): EditorDecoration[] {
  if (changes.length === 0) return [];
  const lines = text.split("\n");
  const last = lines.length - 1;
  return changes.map(({ from, to }) => {
    if (from === to) {
      // Lines deleted here: a mark between two lines.
      const at = { line: Math.min(from, last), column: 0 };
      return {
        range: { start: at, end: at },
        gutter: { class: "bg-amber-500" },
        overviewRuler: { class: "bg-amber-500" },
      };
    }
    const end = Math.min(to, lines.length) - 1;
    return {
      range: { start: { line: from, column: 0 }, end: { line: end, column: lines[end].length } },
      lineClass: "bg-amber-400/15",
      gutter: { class: "bg-amber-500" },
      overviewRuler: { class: "bg-amber-500" },
    };
  });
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

/** Asks the code view to scroll to an annotation (`n` tells two asks for the same one apart). */
export interface Reveal {
  id: string;
  n: number;
}

const NO_SELECTION: Range = { start: { line: 0, column: 0 }, end: { line: 0, column: 0 } };

/** The keys that make the open file editable, or read-only again. */
export const EDIT_KEY = "mod+shift+e";
/** The keys that save the open file. */
export const SAVE_KEY = "mod+s";

/**
 * One file, with find (cmd+f) and annotations; read-only unless `editable`.
 * `value` is the editor's text, `text` the same in the file's line endings:
 * annotations are found in it.
 */
function TextView(props: {
  file: string;
  path: string;
  value: string;
  text: string;
  editable: boolean;
  onEdit: (value: string) => void;
  decorations: EditorDecoration[];
  notes: FolderAnnotations | null;
  reveal: Reveal | null;
  /** The editor, once there is one. */
  onEditor?: (editor: EditorRef) => void;
}) {
  let editor: EditorRef | undefined;
  const finding = signal(false);
  const query = signal("");
  const result = signal<EditorSearchResult | null>(null);

  keymap.bind("mod+f", () => finding.set(true));
  const close = () => {
    finding.set(false);
    editor?.focus();
  };
  // Made editable: typing goes to the editor.
  effect(() => {
    if (props.editable) setTimeout(() => editor?.focus(), 0);
  });

  // This file's annotations, found in its text as it is now; resolved ones are not shown.
  const lines = computed(() => props.text.split("\n"));
  const mine = computed(() =>
    props.notes ? props.notes.all().filter((a) => a.path === props.path && a.status !== "resolved") : [],
  );
  const anchored = computed(() => anchorAll(mine(), props.text));
  const live = computed(() => anchored().filter((r) => !r.stale).map((r) => r.annotation));
  const stale = computed(() => anchored().filter((r) => r.stale).map((r) => r.annotation));

  const selection = signal<Range>(NO_SELECTION);
  const selected = computed(() => comparePositions(selection().start, selection().end) !== 0);
  const draft = signal<Draft | null>(null);
  const editing = signal<string | null>(null);
  const body = signal("");
  const revealed = signal<string | null>(null);

  // Where the draft is in the text as it is now.
  const draftRange = computed(() => {
    const d = draft();
    return d ? anchor(d.base, props.text).annotation.range : null;
  });
  // An annotation without a block of its own gets one while the caret touches it, or when it is revealed.
  const open = computed(() => {
    const ids = new Set<string>();
    const s = selection();
    if (comparePositions(s.start, s.end) === 0) for (const a of annotationsAt(live(), s.end)) ids.add(a.id);
    const r = revealed();
    if (r) ids.add(r);
    return ids;
  });
  const decorations = computed(() => [...props.decorations, ...annotationDecorations(live(), lines(), draftRange())]);
  const blocks = computed(() => {
    const d = draft();
    const r = draftRange();
    return annotationBlocks(live(), open(), editing(), d && r ? { kind: d.kind, range: r } : null);
  });

  const startDraft = (kind: Kind) => {
    if (!props.notes) return;
    const s = ordered(selection());
    const empty = comparePositions(s.start, s.end) === 0;
    if (kind !== "insertion" && empty) return;
    let range = s;
    let prefix = "";
    if (kind === "insertion") {
      const point = insertionPoint(lines(), s);
      range = { start: point.at, end: point.at };
      prefix = point.prefix;
    }
    const base = createAnnotation({ path: props.path, text: props.text, range, content: { kind: "comment", text: "" } });
    batch(() => {
      editing.set(null);
      body.set("");
      draft.set({ kind, base, prefix });
    });
  };

  const endForm = () => {
    batch(() => {
      draft.set(null);
      editing.set(null);
      body.set("");
    });
    editor?.focus();
  };

  const saveDraft = () => {
    const d = draft();
    const notes = props.notes;
    if (!d || !notes) return;
    const text = body();
    const content: Content =
      d.kind === "comment"
        ? { kind: "comment", text }
        : d.kind === "deletion"
          ? text.trim()
            ? { kind: "deletion", note: text }
            : { kind: "deletion" }
          : { kind: "insertion", text: d.prefix + text };
    const found = anchor(d.base, props.text);
    // Gone from the text while it was written: it is kept, and listed as stale.
    const made = found.stale
      ? ({ ...d.base, ...content } as Annotation)
      : createAnnotation({ path: props.path, text: props.text, range: found.annotation.range, content, id: d.base.id });
    notes.add(made);
    endForm();
  };

  const startEdit = (a: Annotation) => {
    batch(() => {
      draft.set(null);
      body.set(a.kind === "comment" ? a.text : a.kind === "deletion" ? (a.note ?? "") : insertedLines(a));
      editing.set(a.id);
    });
  };

  const saveEdit = () => {
    const notes = props.notes;
    const a = live().find((x) => x.id === editing());
    if (!notes || !a) return endForm();
    const text = body();
    let next: Annotation;
    if (a.kind === "comment") next = { ...a, text };
    else if (a.kind === "deletion") {
      const { note: _, ...rest } = a;
      next = text.trim() ? { ...rest, note: text } : rest;
    } else next = { ...a, text: (a.text.startsWith("\n") ? "\n" : "") + text };
    // Changed after it was sent: the agent has not seen it as it is now.
    const changed = JSON.stringify(next) !== JSON.stringify(a);
    if (changed) notes.replace(a.status === "sent" ? { ...next, status: "pending" } : next);
    endForm();
  };

  const remove = (id: string) => {
    if (editing() === id) endForm();
    if (revealed() === id) revealed.set(null);
    props.notes?.remove(id);
  };

  if (props.notes) {
    keymap.bind(ACTION_KEYS.comment, () => startDraft("comment"));
    keymap.bind(ACTION_KEYS.deletion, () => startDraft("deletion"));
    keymap.bind(ACTION_KEYS.insertion, () => startDraft("insertion"));
  }

  // Scrolls to an annotation chosen in the panel, once it is found in the text.
  let revealedN = -1;
  effect(() => {
    const r = props.reveal;
    if (!r || r.n === revealedN) return;
    const a = live().find((x) => x.id === r.id);
    if (!a) return;
    revealedN = r.n;
    revealed.set(a.id);
    setTimeout(() => editor?.revealPosition(a.range.start, true), 0);
  });

  const form = (kind: Kind, title: string, onSave: () => void) => (
    <AnnotationForm
      title={title}
      value={body()}
      placeholder={kind === "comment" ? "Write a comment" : kind === "deletion" ? "Why (optional)" : "The text to insert"}
      code={kind === "insertion"}
      canSave={kind === "deletion" || body().trim().length > 0}
      onChange={(v) => body.set(v)}
      onSave={onSave}
      onCancel={endForm}
    />
  );

  const renderBlock = (block: EditorBlock) => {
    if (block.id === DRAFT) {
      return <If when={draft()}>{(d) => form(d().kind, kindName(d().kind), saveDraft)}</If>;
    }
    return (
      <If when={live().find((a) => a.id === block.id)}>
        {(a) => (
          <If
            when={editing() === a().id}
            else={
              <AnnotationCard
                annotation={a()}
                onEdit={() => startEdit(a())}
                onDelete={() => remove(a().id)}
              />
            }
          >
            {form(a().kind, `Edit ${kindName(a()).toLowerCase()}`, saveEdit)}
          </If>
        )}
      </If>
    );
  };

  return (
    <View class="flex-1 bg-background">
      <If when={finding()}>
        <FindBar
          query={query()}
          result={result()}
          onQuery={(q) => query.set(q)}
          onNext={() => editor?.run("findNext")}
          onPrevious={() => editor?.run("findPrevious")}
          onClose={close}
        />
      </If>
      <If when={stale().length > 0}>
        <StaleBar stale={stale()} onDelete={remove} />
      </If>
      <View class="flex-1">
        <Editor
          testID="code-editor"
          accessibilityLabel={path.basename(props.file)}
          ref={(r) => {
            editor = r;
            props.onEditor?.(r);
          }}
          class="flex-1"
          value={props.value}
          language={path.basename(props.file)}
          readOnly={!props.editable}
          onChange={(e) => props.onEdit(e.value)}
          decorations={decorations()}
          blocks={blocks()}
          renderBlock={renderBlock}
          search={finding() && query() ? { query: query() } : null}
          onSearchChange={(e) => result.set(e.result)}
          onSelectionChange={(e) => {
            const s = e.selections[e.selections.length - 1];
            if (!s) return;
            batch(() => {
              selection.set({ start: s.anchor, end: s.head });
              if (revealed() !== null) revealed.set(null);
            });
          }}
        />
        <If when={props.notes !== null && selected() && draft() === null}>
          <SelectionActions onAction={startDraft} />
        </If>
      </View>
    </View>
  );
}

/** `file`'s path relative to `root`, with "/" separators; `file` itself when it is not in `root`. */
export function relativePath(root: string | null, file: string): string {
  return (root ? relativeTo(root, file) : null) ?? file;
}

/** Whether `file` is Markdown, shown rendered by default. */
export function isMarkdown(file: string): boolean {
  return /\.(md|markdown)$/i.test(file);
}

/** How a Markdown file is shown. */
export type MarkdownMode = "rendered" | "source";

/** Switches a Markdown file between rendered and source. */
export const MARKDOWN_TOGGLE_KEY = "mod+shift+v";

function ModeButton(props: { mode: MarkdownMode; current: MarkdownMode; label: string; onPress: () => void }) {
  const on = () => props.mode === props.current;
  return (
    <Button
      testID={`view-${props.mode}`}
      accessibilityLabel={`${props.label} (⌘⇧V)`}
      onPress={props.onPress}
      class={`rounded-sm px-2 py-0.5 ${on() ? "bg-background shadow-sm" : "hover:bg-accent"}`}
    >
      <Text class={`text-xs ${on() ? "text-foreground" : "text-muted-foreground"}`}>{props.label}</Text>
    </Button>
  );
}

/** How editing the open file stands, for its header. */
interface EditState {
  /** It is text, so it can be edited. */
  canEdit: boolean;
  editable: boolean;
  unsaved: boolean;
  /** Why the last save did not happen, if it did not. */
  notice: string | null;
  onToggle: () => void;
  onSave: () => void;
}

/** The file's header: its path, how it stands with the disk, editing it, and for Markdown, how it is shown. */
function FileHeader(props: {
  file: string;
  root: string | null;
  state: DiskState;
  edit: EditState;
  /** A Markdown file: how it is shown; `null` for other files. */
  mode: MarkdownMode | null;
  onMode: (mode: MarkdownMode) => void;
}) {
  const shown = () => relativePath(props.root, props.file);
  return (
    <View class="flex-row items-center gap-3 border-b border-border px-3 py-1.5">
      <View class="flex-1 flex-row items-center gap-2" selectable>
        <Text testID="file-path" class="line-clamp-1 text-sm text-foreground">
          {shown()}
        </Text>
        <If when={props.edit.unsaved}>
          <Text testID="unsaved-mark" accessibilityLabel="Unsaved changes" class="text-xs text-foreground">
            ● Unsaved
          </Text>
        </If>
      </View>
      <If when={props.edit.notice}>
        {(text) => (
          <Text testID="save-notice" class="rounded-sm bg-red-500/15 px-2 py-0.5 text-xs text-red-700 dark:text-red-300">
            {text()}
          </Text>
        )}
      </If>
      <If when={props.edit.unsaved}>
        <Button
          testID="save"
          accessibilityLabel="Save"
          onPress={props.edit.onSave}
          class="rounded-sm px-2 py-0.5 hover:bg-accent"
        >
          <Text class="text-xs text-foreground">Save</Text>
        </Button>
      </If>
      <If when={props.mode}>
        {(mode) => (
          <View testID="markdown-mode" class="flex-row gap-0.5 rounded-md bg-muted p-0.5">
            <ModeButton mode="rendered" current={mode()} label="Rendered" onPress={() => props.onMode("rendered")} />
            <ModeButton mode="source" current={mode()} label="Source" onPress={() => props.onMode("source")} />
          </View>
        )}
      </If>
      <If when={props.edit.canEdit}>
        <Button
          testID="toggle-edit"
          accessibilityLabel={props.edit.editable ? "Stop editing" : "Edit"}
          onPress={props.edit.onToggle}
          class={`rounded-sm px-2 py-0.5 hover:bg-accent ${props.edit.editable ? "bg-accent" : ""}`}
        >
          <Text class="text-xs text-foreground">{props.edit.editable ? "Editing" : "Edit"}</Text>
        </Button>
      </If>
      <If when={props.state === "changed"}>
        <Text testID="disk-notice" class="rounded-sm bg-amber-500/15 px-2 py-0.5 text-xs text-amber-700 dark:text-amber-300">
          Changed on disk
        </Text>
      </If>
      <If when={props.state === "gone"}>
        <Text testID="disk-notice" class="rounded-sm bg-red-500/15 px-2 py-0.5 text-xs text-red-700 dark:text-red-300">
          Deleted or moved on disk: showing the last text read
        </Text>
      </If>
    </View>
  );
}

/** One open file, following the disk until it is closed (another file opened). */
function FileView(props: {
  file: string;
  root: string | null;
  notes: FolderAnnotations | null;
  reveal: Reveal | null;
  anchor: AnchorRequest | null;
  onOpenFile?: (file: string, anchor: string | null) => void;
}) {
  const open = openFile(props.file);
  cleanup(() => open.close());
  // Changes made while the app was in the background show as it comes back.
  try {
    currentWindow().on("focusChange", (e) => {
      if (e.focused) void open.check();
    });
  } catch {
    // No window to follow (a host without one): the polls are enough.
  }

  const decorations = computed(() => changeDecorations(open.changedLines(), open.text() ?? ""));
  const relative = relativePath(props.root, props.file);

  // Editing: read-only until the user asks. `buffer` is the editor's text
  // while it differs from the file's, `base` the file's text it was edited
  // from. Nothing is written until the user saves.
  const isText = computed(() => open.content()?.kind === "text");
  const editable = signal(false);
  const buffer = signal<string | null>(null);
  const notice = signal<string | null>(null);
  let base = "";
  const unsaved = computed(() => buffer() !== null);
  const diskText = () => open.text() ?? "";
  const value = computed(() => buffer() ?? editorText(diskText()));
  // The text as it would be saved: annotations follow it, the user's edits included.
  const text = computed(() => {
    const b = buffer();
    return b === null ? diskText() : withLineEnding(b, lineEnding(diskText()));
  });

  const onEdit = (next: string) => {
    const disk = diskText();
    if (next === editorText(disk)) return buffer.set(null);
    if (buffer() === null) base = disk;
    buffer.set(next);
  };

  let saving: Promise<boolean> | null = null;
  const save = (): Promise<boolean> => {
    saving ??= (async () => {
      const b = buffer();
      if (b === null) return true;
      const written = withLineEnding(b, lineEnding(base));
      const result = await open.save(written, base);
      if (result.kind !== "saved") {
        notice.set(
          result.kind === "conflict" && !result.message
            ? "Not saved: the file changed on disk since it was opened"
            : `Not saved: ${result.message}`,
        );
        return false;
      }
      notice.set(null);
      base = written;
      // Typed on while it saved: still unsaved.
      if (buffer() === b) buffer.set(null);
      return true;
    })().finally(() => (saving = null));
    return saving;
  };

  // A Markdown file opens rendered, the edits included; its source is the
  // code view, which can be edited. The editor stays mounted (hidden) while
  // the file is rendered, so the edit history stays. Switching keeps the
  // source line at the top of the view.
  const markdown = isMarkdown(props.file);
  const mode = signal<MarkdownMode>("rendered");
  const rendered = computed(() => markdown && isText() && mode() === "rendered");
  const startLine = signal(0);
  let topLine = 0;
  let editor: EditorRef | undefined;
  const setMode = async (next: MarkdownMode) => {
    if (next === mode()) return;
    if (next === "rendered") {
      let line = topLine;
      try {
        if (editor) line = (await editor.visibleRange()).start.line;
      } catch {
        // Not laid out: the last line known is close enough.
      }
      batch(() => {
        startLine.set(line);
        mode.set("rendered");
      });
      return;
    }
    mode.set("source");
    if (editor && topLine > 0) {
      // Into view from below: the line lands at the top.
      editor.scrollToLine(Math.max(0, value().split("\n").length - 1));
      editor.scrollToLine(topLine);
    }
  };

  const toggle = () => {
    if (!isText()) return;
    // Editing is in the source.
    if (!editable()) void setMode("source");
    editable.update((v) => !v);
  };
  // "always": the editor has the focus, and counts as editing.
  keymap.bind(EDIT_KEY, toggle, { when: "always" });
  keymap.bind(SAVE_KEY, () => void save(), { when: "always" });
  if (markdown) {
    keymap.bind(MARKDOWN_TOGGLE_KEY, () => void setMode(mode() === "rendered" ? "source" : "rendered"), {
      when: "always",
    });
    // An annotation chosen in the panel shows in the source.
    effect(() => {
      const r = props.reveal;
      const notes = props.notes;
      if (r && notes && untracked(() => notes.all().some((a) => a.id === r.id && a.path === relative))) {
        void setMode("source");
      }
    });
  }

  // The app knows of the unsaved changes, to ask before they would be lost.
  effect(() => setUnsaved(props.file, unsaved() ? { file: props.file, save } : null));
  cleanup(() => setUnsaved(props.file, null));

  // As the file is read (again) or edited, its annotations are found in it again and the stale ones noted.
  effect(() => {
    const t = open.text() === null ? null : text();
    const notes = props.notes;
    if (t !== null && notes?.loaded()) notes.anchorFile(relative, t);
  });

  return (
    <View class="flex-1 bg-background">
      <FileHeader
        file={props.file}
        root={props.root}
        state={open.state()}
        edit={{
          canEdit: isText(),
          editable: editable(),
          unsaved: unsaved(),
          notice: notice(),
          onToggle: toggle,
          onSave: () => void save(),
        }}
        mode={markdown && isText() ? mode() : null}
        onMode={(m) => void setMode(m)}
      />
      <If when={open.content()}>
        {(content) => (
          // The views stay while the text changes, so a reload keeps the scroll position.
          <If when={content().kind === "text"} else={<Message text={describe(content())} />}>
            <View class={rendered() ? "hidden" : "flex-1"}>
              <TextView
                file={props.file}
                path={relative}
                value={value()}
                text={text()}
                editable={editable()}
                onEdit={onEdit}
                decorations={decorations()}
                notes={props.notes}
                reveal={props.reveal}
                onEditor={(e) => (editor = e)}
              />
            </View>
            <If when={rendered()}>
              <MarkdownView
                file={props.file}
                root={props.root}
                text={text()}
                changedLines={open.changedLines()}
                startLine={untracked(startLine)}
                anchor={props.anchor}
                onOpenFile={props.onOpenFile}
                onTopLine={(line) => (topLine = line)}
              />
            </If>
          </If>
        )}
      </If>
    </View>
  );
}

/** The open file: the editor for text, a plain message for anything else. */
export function CodeView(props: {
  file: string | null;
  root?: string | null;
  notes?: FolderAnnotations | null;
  reveal?: Reveal | null;
  /** A heading to go to in the open Markdown file (asked for by a link). */
  anchor?: (AnchorRequest & { file: string }) | null;
  /** A link in a Markdown file asks to open another file of the folder. */
  onOpenFile?: (file: string, anchor: string | null) => void;
}) {
  // Each file gets a view of its own: a fresh editor, scrolled to the top.
  return (
    <View class="flex-1">
      <If when={props.file} else={<Message text="No file open" />}>
        {(file) => (
          <Each of={[file()]}>
            {(f) => (
              <FileView
                file={f()}
                root={props.root ?? null}
                notes={props.notes ?? null}
                reveal={props.reveal ?? null}
                anchor={props.anchor?.file === f() ? props.anchor : null}
                onOpenFile={props.onOpenFile}
              />
            )}
          </Each>
        )}
      </If>
    </View>
  );
}
