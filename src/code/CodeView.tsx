import { batch, cleanup, Clipboard, colorScheme, computed, effect, linkedSignal, keymap, Notifications, signal, Text, untracked, View } from "nsh";
import { Files, Replace } from "comonad-native";
import {
  AlertDialog,
  Button,
  Editor,
  type EditorBlock,
  type EditorCompletionItem,
  type EditorCompletionRequest,
  type EditorDecoration,
  type EditorEdit,
  type EditorSelection,
  type EditorRange,
  type EditorRef,
  type EditorSearch,
  type EditorSearchResult,
  Tooltip,
} from "nsh/base";
import { currentWindow } from "nsh/desktop";
import path from "path";
import { ACTION_KEYS, annotationForms, fileAnnotations, SelectionActions, StaleBar } from "../annotations/Annotate";
import { annotationBlocks, annotationDecorations, annotationsAt, DRAFT, insertionPoint, ordered } from "../annotations/draw";
import type { FolderAnnotations } from "../annotations/folder";
import { type Filter, type Kind, type Range, comparePositions } from "../annotations/model";
import { relativeTo } from "../annotations/paths";
import type { LineChange } from "../diff/diff";
import { DiffText } from "../diff/DiffText";
import { type Compare, followGutterMarks, type MarkHunk } from "../diff/gutterMarks";
import { shownName } from "../markdown/title";
import { GutterMarkTargets, markDecorations, REMOVED, removedBlocks, RemovedLines } from "./GutterMarks";
import { editorText } from "../files/edit";
import type { VimFile } from "../vim/controller";
import { VimGutter } from "../vim/Gutter";
import { VimCommandLine, VimMode } from "../vim/StatusLine";
import type { VimStatus } from "../vim/host";
import { KIND_MARK } from "../diff/ChangesPanel";
import type { ChangeKind } from "../diff/changes";
import { useVim } from "../vim/useVim";
import { editSwitch } from "./editSwitch";
import type { FindQuery } from "./find";
import { type FileContent, READ_LIMIT } from "../files/file";
import { ImageView } from "../images/ImageView";
import { isImage, isSvg } from "../images/image";
import { type FileState, STATE_DOT_CLASS, stateText } from "../files/fileState";
import { Icon, iconSize, type IconTone } from "../app/Icon";
import { IconButton } from "../app/IconButton";
import type { IconName } from "../app/iconNames";
import { bindCommands } from "../app/commands";
import { type AnchorRequest, MarkdownView } from "../markdown/MarkdownView";
import { FIND_KEYS, FindBar, type FindSession } from "./FindBar";
import {
  highlightDecorations,
  highlightTextColor,
  withoutTokenStyles,
} from "./highlight";
import { colorWindow } from "./highlightWindow";
import { followHighlight } from "./useHighlight";
import { followDecorations } from "./editorDecorations";
import type { FileSession } from "../files/session";
import { blockAtLine, type MdBlock } from "../markdown/blocks";
import { completionItems, COMPLETION_TRIGGERS } from "../markdown/completion";
import { continueAfterNewline, inList, indentListLine, indentUnit, linkMarkdown, looksLikeUrl, makeTask, setTaskChecked, tableAt, tableTab, toggleTask, wrapSelection } from "../markdown/editing";
import { MarkdownSplitter } from "../markdown/split";
import { vaultFor, type VaultState } from "../markdown/vault";
import { treeHasFocus } from "../files/treeFocus";
import { highlighter, autoClose, autoIndent, stickyHeader } from "../app/settings";
import { Structure, type Span } from "comonad-native";
import { STICKY_LIMIT, StickyHeader, stickyScopes } from "../structure/StickyHeader";
import { clearOpenStructure, fileStructure, type FileStructure, type Place, setOpenStructure } from "../structure/store";
import { editorLanguage } from "../editor/language";
import { clearEditorTarget, setEditorFocus, setEditorTarget, type EditorTarget } from "../editor/target";
import { codeEditorStyles, codeFontFamily, codeFontFeatures, codeFontLine, codeFontSize, codeSelectionStyles } from "../app/fonts";

/** A plain message in place of the editor, with an optional quiet icon. */
function Message(props: { text: string; icon?: IconName; tone?: IconTone }) {
  return (
    <View class="flex-1 items-center justify-center gap-3 bg-background p-6">
      {props.icon ? <Icon name={props.icon} tone={props.tone ?? "muted"} size={24} /> : null}
      <Text testID="code-message" class="text-(length:--text-sm) leading-[1.4286] text-muted-foreground">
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
      // Drawn by lines, so that typing on the last one does not move the end.
      range: { start: { line: from, column: 0 }, end: { line: end, column: Math.min(1, lines[end].length) } },
      lineClass: "bg-amber-400/15",
      gutter: { class: "bg-amber-500" },
      overviewRuler: { class: "bg-amber-500" },
    };
  });
}

/** The find-in-selection scope, as a faint highlight over what it covers; a caret covers its line. */
function findScopeDecorations(find: FindSession, lines: readonly string[]): EditorDecoration[] {
  let range = find.selectionScope();
  if (!find.inSelection() || !range) return [];
  if (range.start.line === range.end.line && range.start.column === range.end.column) {
    const line = range.start.line;
    range = { start: { line, column: 0 }, end: { line, column: (lines[line] ?? "").length } };
  }
  return [{ range, class: "bg-sky-400/10" }];
}

/** Asks the code view to scroll to an annotation (`n` tells two asks for the same one apart). */
export interface Reveal {
  id: string;
  n: number;
}

/** Asks the code view to put the caret on a line, from 0, and scroll to it (`n` tells two asks apart). */
export interface GoTo {
  line: number;
  n: number;
  /** A Markdown file goes to its source for it (a line of the diff), not to the view it was left in. */
  source?: boolean;
  /** The match to select in the line, in UTF-16 units; omitted, the caret goes to its start. */
  selection?: { start: number; end: number };
}

/** The keys that make the open file editable, or read-only again. */
/** Room above the first line, as the screen mocks leave. */
const TOP_PADDING = 14;

export const EDIT_KEY = "mod+shift+e";
/** The keys that save the open file. */
export const SAVE_KEY = "mod+s";

/** Where a file was scrolled to when a change mark opened its diff, by the file's find, which lasts as long as it is open. */
const returnOffsets = new WeakMap<FindSession, { x: number; y: number }>();

/**
 * One file, with find (cmd+f) and annotations; read-only unless `editable`.
 * `value` is the editor's text, `text` the same in the file's line endings:
 * annotations are found in it.
 */
function TextView(props: {
  /** The window this code view belongs to. */
  scope: string;
  file: string;
  path: string;
  value: string;
  text: string;
  editable: boolean;
  /** Turns editing on, as the Edit key does; why not, when it is not allowed. */
  onUnlock: () => Promise<string | null>;
  onEdit: (value: string) => void;
  decorations: EditorDecoration[];
  /** The lines that differ from the comparison base, how it is named, and a press on a mark. */
  marks: MarkHunk[];
  markBase: string;
  onOpenMark: (mark: MarkHunk) => void;
  /** The changes are being reviewed: they show in the text, removed lines too. */
  inline: boolean;
  removedLines: (mark: MarkHunk) => string[];
  notes: FolderAnnotations | null;
  reveal: Reveal | null;
  /** Which annotations are drawn. */
  filter: Filter;
  /** A branch view: annotations made here record this branch and commit. */
  branch?: string | null;
  commit?: string | null;
  /** The editor, once there is one. */
  onEditor?: (editor: EditorRef) => void;
  goTo: GoTo | null;
  /** It is shown: the annotation keys and find are its own. */
  active: boolean;
  /** The file's find. */
  find: FindSession;
  /** The selection to keep while the file is open. */
  selection: Range;
  onSelection: (selection: Range) => void;
  /** The line at the top of the view to restore, and as it scrolls. */
  topLine: number;
  onTopLine: (line: number) => void;
  /** Undo and redo through the file's own history, which outlives this editor. */
  onUndo: () => void;
  onRedo: () => void;
  /** A Markdown file's source: its editing helpers apply, and the preview's completion is offered. */
  markdown?: boolean;
  /** The file's blocks, for the list and fence the helpers read. */
  blocksOf?: (text: string) => readonly MdBlock[];
  /** Completion is offered as text is typed (a Markdown source). */
  completion?: boolean;
  completionTriggers?: readonly string[];
  onCompletionRequest?: (event: EditorCompletionRequest) => void;
  /** The file's syntax tree: folds, the sticky header and syntax-aware selection. */
  structure: FileStructure;
  /** Mod-click or F12 on a name asks for its definition. */
  onDefinition?: (at: Place) => void;
  /** The file's session, which vim saves, undoes and reverts; `null` in a branch. */
  vimFile: VimFile | null;
  /** Vim's mode here, for the file's header; `null` while vim is off. */
  onVimStatus?: (status: VimStatus | null) => void;
}) {
  let editor: EditorRef | undefined;
  const mounted = signal<EditorRef | null>(null);
  const structured = () => props.structure.language() !== "";
  // What each expansion grew from, so shrinking goes back the way it came.
  let expansions: { before: EditorSelection[]; after: string }[] = [];
  const selectionsKey = (list: readonly EditorSelection[]) =>
    list.map((s) => `${s.anchor.line}:${s.anchor.column}-${s.head.line}:${s.head.column}`).join(",");
  /** Moves the selections over the syntax tree. */
  const syntaxSelect = async (movement: string) => {
    const ed = editor;
    if (!ed) return;
    await props.structure.flush();
    const current = await ed.selections();
    if (movement === "shrink") {
      const last = expansions[expansions.length - 1];
      if (last && last.after === selectionsKey(current)) {
        expansions.pop();
        ed.setSelections(last.before);
        ed.focus();
        return;
      }
      expansions = [];
    }
    const flat = current.flatMap((s) => [s.anchor.line, s.anchor.column, s.head.line, s.head.column]);
    const spans: Span[] = await Structure.select(props.structure.session, movement === "shrink" ? "child" : movement, flat);
    if (spans.length === 0) return;
    const next = spans.map((s) => ({
      anchor: { line: s.startLine, column: s.startColumn },
      head: { line: s.endLine, column: s.endColumn },
    }));
    if (selectionsKey(next) === selectionsKey(current)) return;
    if (movement === "expand") expansions.push({ before: current, after: selectionsKey(next) });
    ed.setSelections(next);
    // A command run from the palette or a menu leaves the focus elsewhere.
    ed.focus();
  };
  // The app's editor commands act on this editor while its file is shown, and
  // its keys are live only while it has the keyboard focus.
  effect(() => {
    if (!props.active) return;
    const target: EditorTarget = {
      active: () => props.active,
      editable: () => props.editable,
      run: (command) => {
        if (command === "undo") {
          props.onUndo();
          return;
        }
        if (command === "redo") {
          props.onRedo();
          return;
        }
        if (command === "findWithSelection") {
          props.find.show();
          return;
        }
        // With a syntax tree, expanding and shrinking go by its nodes.
        if (structured() && (command === "expandSelection" || command === "shrinkSelection")) {
          void syntaxSelect(command === "expandSelection" ? "expand" : "shrink");
          return;
        }
        editor?.run(command);
      },
    };
    setEditorTarget(props.scope, target);
    return () => clearEditorTarget(props.scope, target);
  });
  // The scroll from putting the view back where it was is not a jump.
  let ignoreScrollUntil = 0;
  let readerScrolled = false;
  let scrollTimer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(scrollTimer));
  // The editor's text follows the font settings and the zoom; the line at
  // the top stays there as its rows grow or shrink.
  const editorFont = computed(() => codeFontSize());
  const editorLine = computed(() => codeFontLine());
  let lastLineHeight = untracked(editorLine);
  effect(() => {
    const lineHeight = editorLine();
    if (lineHeight === lastLineHeight) return;
    lastLineHeight = lineHeight;
    const line = untracked(() => props.topLine);
    setTimeout(() => {
      const ed = editor;
      if (!ed) return;
      // Wrapped rows have no fixed height per line: the editor finds the line.
      if (untracked(wraps) && line > 0) return ed.scrollToLine(line);
      void ed
        .scrollOffset()
        .then((offset) => ed.setScrollOffset({ x: offset.x, y: line > 0 ? TOP_PADDING + line * lineHeight : 0 }))
        .catch(() => {});
    }, 0);
  });
  // Made editable: typing goes to the editor.
  effect(() => {
    if (props.editable) setTimeout(() => editor?.focus(), 0);
  });

  // This file's annotations that the filter shows, found in its text as it is now.
  const lines = computed(() => props.text.split("\n"));
  const { live, stale } = fileAnnotations(props);

  // giallo: the visible lines' runs, colored by the session's parse. `nsh`
  // leaves the editor's own colors on, the fallback behavior.
  const colors = colorWindow(() => editor?.visibleRange());
  const visibleTop = signal(0);
  const visibleBottom = signal(80);
  // The text's lines as the editor has them: `text`'s, unless its endings differ.
  const valueLines = computed(() => (props.value === props.text ? lines() : props.value.split("\n")));
  const highlight = followHighlight(props.file, () => props.value, valueLines, () => colors.lines());
  const colored = computed(() => {
    const info = highlight.info();
    if (!info) return [];
    return highlightDecorations(highlight.runs(), info.styles, colorScheme() === "dark");
  });

  // How many lines the sticky header covers now.
  const pinned = computed(() =>
    stickyHeader() && structured() ? stickyScopes(props.structure.symbols(), visibleTop()).length : 0,
  );

  const selection = () => props.selection;
  const selected = computed(() => comparePositions(selection().start, selection().end) !== 0);
  // The annotation chosen in the panel, from when it is found in the text until the caret moves.
  const revealing = computed(() => {
    const r = props.reveal;
    return r && live().some((x) => x.id === r.id) ? r.n : null;
  });
  const revealed = linkedSignal((): string | null => (revealing() === null ? null : untracked(() => props.reveal!.id)));
  const forms = annotationForms(props, live, () => editor?.focus());
  const { draft, draftRange, editing } = forms;
  // A comment or suggestion form is an input over the code: the editor's keys
  // stay out of its way until the form ends and gives the editor the focus back.
  effect(() => {
    if (draft() !== null || editing() !== null) setEditorFocus(props.scope, false);
  });
  // Find's field is an input over the code too: the editor's keys are off as
  // soon as the bar opens, before its field takes the focus.
  effect(() => {
    if (props.find.open()) setEditorFocus(props.scope, false);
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
  const decorations = computed(() => {
    // A deletion's red text and strike are the app's, not the highlighter's:
    // token styles there would override them, since an inline style wins over a class.
    const deletions = live()
      .filter((a) => a.kind === "deletion")
      .map((a) => a.range);
    return [
      ...withoutTokenStyles(colored(), deletions),
      ...props.decorations,
      ...markDecorations(props.marks, lines(), props.inline),
      ...findScopeDecorations(props.find, lines()),
      ...annotationDecorations(live(), lines(), draftRange()),
    ];
  });
  const blocks = computed(() => {
    const d = draft();
    const r = draftRange();
    const annotated = annotationBlocks(live(), open(), editing(), d && r ? { kind: d.kind, range: r } : null);
    if (!props.inline) return annotated;
    // Removed lines first: what is said under a line stays under it.
    return [...removedBlocks(props.marks, lines().length, editorLine()), ...annotated];
  });

  // A Markdown file's source: Return continues its list, Tab indents an item,
  // a selection is wrapped by the keys, a task's box toggles and a pasted
  // address over a selection becomes a link. The helpers only change the
  // editor's text: it is the file's unsaved edit, as any typing is.
  const markdownEditing = () => props.markdown === true && props.editable && props.active;
  const blockKindAt = (line: number): string | null => {
    const blocks = props.blocksOf?.(props.value) ?? [];
    return blocks[blockAtLine(blocks, line)]?.kind ?? null;
  };
  const lineOf = (line: number): string => props.value.split("\n")[line] ?? "";
  const replaceLine = (line: number, text: string) => {
    const old = lineOf(line);
    editor?.edit([{ range: { start: { line, column: 0 }, end: { line, column: old.length } }, text }]);
    const at = { line, column: text.length };
    editor?.setSelections([{ anchor: at, head: at }]);
  };
  // The editor's own edits, then the Markdown continuation Return needs: it
  // runs after the edit, so a completion list still accepts Return.
  const handleEdit = (next: string) => {
    if (!props.markdown || !props.editable) {
      props.onEdit(next);
      return;
    }
    const adjusted = continueAfterNewline(props.value, next, blockKindAt);
    if (!adjusted) {
      props.onEdit(next);
      return;
    }
    continued = adjusted.text;
    props.onEdit(adjusted.text);
    setTimeout(() => {
      const at = adjusted.caret;
      editor?.setSelections([{ anchor: at, head: at }]);
    }, 0);
  };
  const indentOnTab = async (back: boolean) => {
    const ed = editor;
    if (!ed) return;
    const selections = await ed.selections();
    if (selections.length === 0) return;
    const lines = props.value.split("\n");
    // One caret in a table: the table is aligned and the caret goes to the next cell.
    if (selections.length === 1 && selections[0].anchor.line === selections[0].head.line) {
      const caret = selections[0].head;
      const table = tableAt(lines, caret.line);
      const moved = table ? tableTab(lines, caret.line, caret.column, back) : null;
      if (table && moved) {
        ed.edit([
          {
            range: { start: { line: table.start, column: 0 }, end: { line: table.end, column: lines[table.end].length } },
            text: moved.lines.join("\n"),
          },
        ]);
        const at = { line: moved.line, column: moved.column };
        ed.setSelections([{ anchor: at, head: at }]);
        return;
      }
    }
    const unit = indentUnit(props.value);
    const wanted = new Set<number>();
    for (const s of selections) {
      const from = Math.min(s.anchor.line, s.head.line);
      const to = Math.max(s.anchor.line, s.head.line);
      for (let line = from; line <= to; line++) if (inList(lines, line)) wanted.add(line);
    }
    const edits: EditorEdit[] = [];
    for (const line of wanted) {
      const old = lines[line] ?? "";
      const next = indentListLine(old, back ? -1 : 1, unit);
      if (next !== null && next !== old) edits.push({ range: { start: { line, column: 0 }, end: { line, column: old.length } }, text: next });
    }
    if (edits.length > 0) ed.edit(edits);
  };
  // Tab is Markdown's in a list or a table; in other text it is the editor's.
  // A computed, so that the keys are bound again only when the answer changes.
  const tabEditing = computed(() => {
    if (!markdownEditing()) return false;
    const { start, end } = selection();
    const lines = props.value.split("\n");
    for (let line = Math.min(start.line, end.line); line <= Math.max(start.line, end.line); line++) {
      if (inList(lines, line) || tableAt(lines, line)) return true;
    }
    return false;
  });
  const wrapWith = async (before: string, after: string) => {
    const ed = editor;
    if (!ed) return;
    const selections = await ed.selections();
    const edits: EditorEdit[] = selections.map((s) => {
      const start = s.anchor.line < s.head.line || (s.anchor.line === s.head.line && s.anchor.column <= s.head.column) ? s.anchor : s.head;
      const end = start === s.anchor ? s.head : s.anchor;
      const selected = start.line === end.line && start.column === end.column ? "" : rangeText(props.value, { start, end });
      return { range: { start, end }, text: wrapSelection(selected, before, after) };
    });
    if (edits.length > 0) ed.edit(edits);
  };
  const insertLink = async (url = "") => {
    const ed = editor;
    if (!ed) return;
    const selections = await ed.selections();
    const edits: EditorEdit[] = selections.map((s) => {
      const start = s.anchor.line < s.head.line || (s.anchor.line === s.head.line && s.anchor.column <= s.head.column) ? s.anchor : s.head;
      const end = start === s.anchor ? s.head : s.anchor;
      const selected = start.line === end.line && start.column === end.column ? "" : rangeText(props.value, { start, end });
      return { range: { start, end }, text: linkMarkdown(selected, url) };
    });
    if (edits.length > 0) ed.edit(edits);
  };
  const pasteLink = async () => {
    const ed = editor;
    if (!ed) return;
    let text = "";
    try {
      text = (await Clipboard.readText()).trim();
    } catch {
      text = "";
    }
    if (!looksLikeUrl(text)) {
      ed.run("paste");
      return;
    }
    await insertLink(text);
  };
  const toggleTaskAtCaret = async () => {
    const ed = editor;
    if (!ed) return;
    const selections = await ed.selections();
    const s = selections[selections.length - 1];
    if (!s) return;
    const line = lineOf(s.head.line);
    // A task's box toggles; a list item without one gets one; other text becomes a task.
    const next = /\[[^\]\n]\]/.test(line) ? toggleTask(line) : makeTask(line);
    if (next !== null && next !== line) replaceLine(s.head.line, next);
  };
  if (props.markdown) {
    cleanup(
      bindCommands(
        [
          // Enter is not bound: the editor's completion list accepts with it,
          // and the list continuation follows the edit in `handleEdit`.
          {
            id: "markdown.list.indent",
            title: "Indent List Item",
            category: "Markdown",
            key: "tab",
            keyOptions: { when: "always", overFocused: true },
            scope: "editor",
            when: tabEditing,
            yields: true,
            run: () => void indentOnTab(false),
          },
          {
            id: "markdown.list.outdent",
            title: "Outdent List Item",
            category: "Markdown",
            key: "shift+tab",
            keyOptions: { when: "always", overFocused: true },
            scope: "editor",
            when: tabEditing,
            yields: true,
            run: () => void indentOnTab(true),
          },
          {
            id: "markdown.bold",
            title: "Bold",
            category: "Markdown",
            key: "mod+b",
            keyOptions: { when: "always", overFocused: true },
            scope: "editor",
            when: markdownEditing,
            run: () => void wrapWith("**", "**"),
          },
          {
            id: "markdown.italic",
            title: "Italic",
            category: "Markdown",
            key: "mod+i",
            keyOptions: { when: "always", overFocused: true },
            scope: "editor",
            when: markdownEditing,
            run: () => void wrapWith("*", "*"),
          },
          {
            id: "markdown.code",
            title: "Inline Code",
            category: "Markdown",
            key: "mod+e",
            keyOptions: { when: "always", overFocused: true },
            scope: "editor",
            when: markdownEditing,
            run: () => void wrapWith("`", "`"),
          },
          {
            id: "markdown.strike",
            title: "Strikethrough",
            category: "Markdown",
            key: "mod+shift+x",
            keyOptions: { when: "always", overFocused: true },
            scope: "editor",
            when: markdownEditing,
            run: () => void wrapWith("~~", "~~"),
          },
          {
            id: "markdown.link",
            title: "Insert Link",
            category: "Markdown",
            scope: "editor",
            when: () => markdownEditing() && selected(),
            run: () => void insertLink(),
          },
          {
            id: "markdown.task.toggle",
            title: "Toggle Task",
            category: "Markdown",
            key: "mod+enter",
            keyOptions: { when: "always", overFocused: true },
            scope: "editor",
            when: markdownEditing,
            run: () => void toggleTaskAtCaret(),
          },
          {
            id: "markdown.paste.link",
            title: "Paste as Link",
            category: "Markdown",
            key: "mod+v",
            keyOptions: { when: "always", overFocused: true },
            scope: "editor",
            when: () => markdownEditing() && selected(),
            run: () => void pasteLink(),
          },
        ],
        props.scope,
      ),
    );
  }

  const startDraft = (kind: Kind) => {    if (!props.notes) return;
    const s = ordered(selection());
    const empty = comparePositions(s.start, s.end) === 0;
    if (kind !== "insertion" && empty) return;
    if (kind !== "insertion") return forms.start(kind, s);
    const point = insertionPoint(lines(), s);
    forms.start(kind, { start: point.at, end: point.at }, point.prefix);
  };

  const remove = (id: string) => {
    if (revealed() === id) revealed.set(null);
    forms.remove(id);
  };

  // Only while the code is shown: a Markdown file's rendered view has commands of its own.
  effect(() => {
    if (!props.notes || !props.active) return;
    return bindCommands(
      [
        {
          id: "annotate.code.comment",
          title: "Comment",
          category: "Annotate",
          key: ACTION_KEYS.comment,
          when: () => selected(),
          run: () => startDraft("comment"),
        },
        {
          id: "annotate.code.deletion",
          title: "Suggest Deletion",
          category: "Annotate",
          key: ACTION_KEYS.deletion,
          when: () => selected(),
          run: () => startDraft("deletion"),
        },
        {
          id: "annotate.code.insertion",
          title: "Suggest Insertion",
          category: "Annotate",
          key: ACTION_KEYS.insertion,
          run: () => startDraft("insertion"),
        },
      ],
      props.scope,
    );
  });

  effect(() => {
    if (!props.active || !structured()) return;
    return bindCommands(
      (
        [
          ["syntax.parent", "Go to Parent Node", "parent"],
          ["syntax.next", "Go to Next Sibling Node", "next"],
          ["syntax.previous", "Go to Previous Sibling Node", "previous"],
          ["syntax.child", "Go to First Child Node", "child"],
          ["syntax.function", "Select Enclosing Function", "function"],
          ["syntax.class", "Select Enclosing Class", "class"],
        ] as const
      ).map(([id, title, movement]) => ({
        id,
        title,
        category: "Selection",
        run: () => void syntaxSelect(movement),
      })),
      props.scope,
    );
  });

  // Scrolls to an annotation chosen in the panel, once it is found in the text.
  let revealedN = -1;
  effect(() => {
    const r = props.reveal;
    if (!r || r.n === revealedN) return;
    const a = live().find((x) => x.id === r.id);
    if (!a) return;
    revealedN = r.n;
    setTimeout(() => editor?.revealPosition(a.range.start, true), 0);
  });

  // Goes to a line asked for (from the diff), once.
  let wentN = -1;
  effect(() => {
    const g = props.goTo;
    if (!g || g.n === wentN) return;
    wentN = g.n;
    const line = Math.max(0, Math.min(g.line, lines().length - 1));
    const text = lines()[line] ?? "";
    const startColumn = Math.max(0, Math.min(g.selection?.start ?? 0, text.length));
    const endColumn = Math.max(startColumn, Math.min(g.selection?.end ?? startColumn, text.length));
    const at = { line, column: startColumn };
    const head = { line, column: endColumn };
    ignoreScrollUntil = Date.now() + 150;
    setTimeout(() => {
      editor?.setSelections([{ anchor: at, head }]);
      editor?.revealPosition(at, true);
      editor?.focus();
    }, 0);
  });

  // The find card floats over the top of the editor. A match it would cover is
  // scrolled below it; where there is nothing left to scroll (the first lines),
  // room is made above the first line, as VS Code does, until Find closes.
  let room = 0;
  const headroom = linkedSignal(() => {
    props.find.open();
    return 0;
  });
  let clearTimer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(clearTimer));
  const clearOfFind = async () => {
    const at = editor;
    const reach = untracked(() => props.find.clearance());
    if (!at || reach === 0 || !props.active || !untracked(barSearch) || untracked(result)?.current == null) return;
    const match = (await at.selections()).at(-1);
    if (!match) return;
    const bounds = (await at.rangeBounds(ordered({ start: match.anchor, end: match.head })))[0]?.bounds;
    if (!bounds) return;
    const need = reach - bounds.origin.y;
    if (need <= 0) return;
    const offset = await at.scrollOffset();
    if (offset.y >= need) at.setScrollOffset({ x: offset.x, y: offset.y - need });
    else headroom.set((room = reach));
  };
  /** Looks after the editor has brought the match into view. */
  const keepClear = () => {
    clearTimeout(clearTimer);
    clearTimer = setTimeout(() => void clearOfFind().catch(() => {}), 30);
  };
  effect(() => {
    // The card grew (the replace row) or appeared.
    if (props.find.clearance() > 0) keepClear();
  });
  effect(() => {
    if (props.find.open() || room === 0) return;
    const added = room;
    room = 0;
    // The reader's place stays where the room was scrolled past.
    void editor?.scrollOffset().then(
      (offset) => offset.y > added && editor?.setScrollOffset({ x: offset.x, y: offset.y - added }),
      () => {},
    );
  });

  // Find: the editor finds by itself while the code is shown.
  const barSearch = computed((): EditorSearch | null => {
    const q = props.active ? props.find.active() : null;
    return q
      ? {
          query: q.text,
          caseSensitive: q.caseSensitive,
          wholeWord: q.wholeWord,
          regex: q.regex,
          inSelection: props.find.inSelection(),
        }
      : null;
  });
  const result = signal<EditorSearchResult | null>(null);
  effect(() => {
    if (!props.active) return;
    return props.find.attach({
      result: () => {
        const r = barSearch() ? result() : null;
        return r && { count: r.count, current: r.current ?? null, error: r.error };
      },
      next: () => {
        editor?.run("findNext");
        keepClear();
      },
      previous: () => {
        editor?.run("findPrevious");
        keepClear();
      },
      selectedText: () => rangeText(props.value, untracked(selection)),
      current: () => untracked(selection),
      focus: () => editor?.focus(),
    });
  });
  // As the query changes, the first match from the selection's start is selected (as one types).
  effect(() => {
    if (!barSearch()) return;
    const timer = setTimeout(() => {
      if (!editor) return;
      const at = ordered(untracked(selection)).start;
      editor.setSelections([{ anchor: at, head: at }]);
      editor.run("findNext");
    }, 0);
    return () => clearTimeout(timer);
  });

  // The editor keeps what is typed into it. Handed back as a controlled
  // `value`, its own `onChange` text can reach it after the next keys and
  // rewrite them, moving the caret (nsh 0.9.0). So `value` is only the text it
  // mounts with, and a change made elsewhere (a reload, an undo, Take disk
  // version) is pushed into it.
  const mountedValue = untracked(() => props.value);
  let held = mountedValue;
  // The text a Markdown list continuation makes of what was typed.
  let continued: string | null = null;
  effect(() => {
    const value = props.value;
    if (value === held) return;
    held = value;
    // A step of its own: what the editor and vim report back is not this effect's to follow.
    untracked(() => {
      editor?.setValue(value);
      // Its report equals `held` and is dropped: vim is told here.
      if (value === continued) vim.controller()?.changed();
      else vim.controller()?.replaced();
      continued = null;
    });
  });

  // Vim mode: what its searches highlight, and the engine over this editor.
  const vimSearch = signal<FindQuery | null>(null);
  const scrolled = signal(0);
  const vim = useVim({
    scope: props.scope,
    file: props.file,
    text: () => held,
    editable: () => props.editable,
    unlock: () => props.onUnlock(),
    show: (value) => {
      if (value === held) return;
      held = value;
      editor?.setValue(value);
    },
    history: props.vimFile,
    visibleLines: () => ({ top: untracked(visibleTop), bottom: untracked(visibleBottom) }),
    lineHeight: () => untracked(editorLine),
    highlight: (query) => {
      vimSearch.set(query);
      // The bar opens with what vim searched for. An open bar keeps its own.
      if (query) untracked(() => props.find.open() || props.find.setQuery(query));
    },
    findQuery: () => untracked(() => props.find.active()),
    dismiss: () =>
      untracked(() => {
        if (!props.find.open()) return false;
        props.find.close();
        return true;
      }),
    definition: (at) => props.onDefinition?.(at),
    jumped: () => (ignoreScrollUntil = Date.now() + 150),
    textObject: async (kind, around, at) => {
      if (!structured()) return null;
      await props.structure.flush();
      const found = await Structure.textObject(props.structure.session, kind, around, at.line, at.column);
      if (!found) return null;
      const range = { start: { line: found.startLine, column: found.startColumn }, end: { line: found.endLine, column: found.endColumn } };
      if (!found.linewise) return range;
      const last = lines()[found.endLine] ?? "";
      return { start: { line: found.startLine, column: 0 }, end: { line: found.endLine, column: last.length }, linewise: true };
    },
  });
  const vimOptionsNow = () => vim.status()?.options ?? null;
  effect(() => {
    const status = vim.status();
    untracked(() => props.onVimStatus?.(status));
  });
  cleanup(() => props.onVimStatus?.(null));
  const relativeNumbers = () => vimOptionsNow()?.relativenumber === true;
  /** Markdown's long lines wrap unless `:set nowrap`; relative numbers go by unwrapped rows. */
  const wraps = () => vimOptionsNow()?.wrap ?? (!!props.markdown && !relativeNumbers());

  const vimHighlight = (): EditorSearch | null => {
    const q = vimSearch();
    return q ? { query: q.text, caseSensitive: q.caseSensitive, wholeWord: q.wholeWord, regex: q.regex, inSelection: false } : null;
  };

  // Made after the effect that pushes a text into the editor: that text is in
  // the editor before the decorations for it are.
  const drawn = followDecorations(() => [...decorations(), ...vim.cursor()], valueLines);

  const renderBlock = (block: EditorBlock) => {
    if (block.id === DRAFT) return forms.draftForm();
    if (block.id.startsWith(REMOVED)) {
      const from = Number(block.id.slice(REMOVED.length));
      return (
        <If when={props.marks.find((mark) => mark.from === from && mark.oldLines > 0)}>
          {(mark) => (
            <RemovedLines
              lines={props.removedLines(mark())}
              lineHeight={editorLine()}
              fontFamily={codeFontFamily()}
              fontSize={editorFont()}
            />
          )}
        </If>
      );
    }
    return <If when={live().find((a) => a.id === block.id)}>{(a) => forms.card(a)}</If>;
  };

  return (
    <View class="flex-1 bg-background">
      <If when={stale().length > 0}>
        <StaleBar stale={stale()} onDelete={remove} />
      </If>
      <View class="flex-1 flex-row">
        <If when={relativeNumbers() ? vim.editor() : null}>
          {(ref) => (
            <VimGutter
              editor={ref()}
              top={visibleTop()}
              bottom={Math.min(visibleBottom(), lines().length - 1)}
              current={props.selection.end.line}
              absolute={vimOptionsNow()?.number === true}
              lineHeight={editorLine()}
              fontFamily={codeFontFamily()}
              fontSize={editorFont()}
              revision={[scrolled(), props.value, decorations()]}
            />
          )}
        </If>
        <View class="relative flex-1">
        <Editor
          testID="code-editor"
          accessibilityLabel={path.basename(props.file)}
          ref={(r) => {
            editor = r;
            mounted.set(r);
            if (held !== mountedValue) r.setValue(held);
            props.onEditor?.(r);
            vim.attach(r);
            // Back from another file: the selection and the line it was left at.
            const restore = props.selection;
            const top = props.topLine;
            const hasSelection =
              restore.start.line !== 0 ||
              restore.start.column !== 0 ||
              restore.end.line !== 0 ||
              restore.end.column !== 0;
            // Only the scroll that puts the view back is ignored: a fresh
            // file starts at the top and records its jumps from the start.
            ignoreScrollUntil = top > 0 || hasSelection ? Date.now() + 200 : 0;
            setTimeout(() => {
              const at = { line: Math.max(0, Math.min(restore.start.line, lines().length - 1)), column: restore.start.column };
              const head = { line: Math.max(0, Math.min(restore.end.line, lines().length - 1)), column: restore.end.column };
              if (at.line !== 0 || at.column !== 0 || head.line !== 0 || head.column !== 0) {
                editor?.setSelections([{ anchor: at, head }]);
              }
              if (top > 0) editor?.scrollToLine(top);
              // Back from a mark's diff: the very scroll offset the mark was pressed at.
              const offset = returnOffsets.get(props.find);
              returnOffsets.delete(props.find);
              // Unless a line was asked for meanwhile (the diff's "open at").
              if (offset !== undefined && !props.goTo) setTimeout(() => editor?.setScrollOffset(offset), 0);
              void editor
                ?.visibleRange()
                .then((r) => {
                  visibleTop.set(r.start.line);
                  visibleBottom.set(r.end.line);
                  colors.seen(r.start.line, r.end.line);
                })
                .catch(() => {});
            }, 0);
          }}
          class="flex-1"
          indentGuides={false}
          lineNumbers={vimOptionsNow() === null || (vimOptionsNow()!.number && !vimOptionsNow()!.relativenumber)}
          softWrap={wraps()}
          fontFamily={codeFontFamily()}
          fontSize={editorFont()}
          lineHeight={editorLine()}
          value={mountedValue}
          language={editorLanguage(props.file, highlight.info()?.language)}
          autoIndent={autoIndent()}
          autoClose={autoClose()}
          completion={props.completion === true}
          completionTriggerCharacters={props.completionTriggers ? [...props.completionTriggers] : undefined}
          onCompletionRequest={(e) => props.onCompletionRequest?.(e)}
          highlighting={highlighter() === "nsh" || highlight.tooLarge()}
          classes={{ lineNumber: "tabular-nums" }}
          styles={{
            ...codeEditorStyles(),
            ...codeSelectionStyles(),
            // The mocks' columns: numbers end 44 points in, the text starts at 64.
            gutter: { paddingLeft: 23, paddingRight: 0 },
            content: {
              ...codeEditorStyles().content,
              paddingLeft: 0,
              ...(highlight.info() ? { color: highlightTextColor(highlight.info()!, colorScheme() === "dark") } : {}),
              paddingTop: TOP_PADDING + headroom(),
            },
          }}
          readOnly={!props.editable}
          onChange={(e) => {
            // `setValue` reports the text it was given back.
            if (e.value === held) return;
            held = e.value;
            // Vim's own edits are exact: the Markdown helpers stay out of them.
            const controller = untracked(vim.controller);
            const own = controller?.echoing === true;
            controller?.changed();
            if (own) props.onEdit(e.value);
            else handleEdit(e.value);
          }}
          onFocus={() => {
            if (props.active) setEditorFocus(props.scope, true);
            vim.focus(true);
          }}
          onBlur={() => {
            // A field has the focus now (find, an annotation form, the
            // palette): the editor's keys must not reach the file from it.
            setEditorFocus(props.scope, false);
            vim.focus(false);
          }}
          foldRanges={props.structure.folds() ? [...props.structure.folds()!] : null}
          // Keeps the caret clear of the sticky header. The margin does not
          // follow the header's height: changing it can move the view.
          cursorSurroundingLines={stickyHeader() && structured() ? STICKY_LIMIT : null}
          onDefinitionRequest={(e) => {
            if (!structured()) return;
            if (e.trigger !== "hover") {
              props.onDefinition?.(e.position);
              return;
            }
            void Structure.lookup(props.structure.session, e.position.line, e.position.column).then((found) => {
              if (!found) return;
              editor?.presentDefinitionLink(e.id, {
                start: { line: found.span.startLine, column: found.span.startColumn },
                end: { line: found.span.endLine, column: found.span.endColumn },
              });
            });
          }}
          onScroll={(e) => {
            // The colors keep ahead of a scroll; the rest waits for it to pause.
            colors.moved(e.offset.y, editorLine());
            // A scroll that is not the reader's (putting the view back, a
            // jump) still moves what is in view, but is no visit.
            if (Date.now() >= ignoreScrollUntil) readerScrolled = true;
            clearTimeout(scrollTimer);
            scrollTimer = setTimeout(() => {
              const at = editor;
              if (!at) return;
              const record = readerScrolled;
              readerScrolled = false;
              void at
                .visibleRange()
                .then((r) => {
                  if (record) props.onTopLine(r.start.line);
                  visibleTop.set(r.start.line);
                  visibleBottom.set(r.end.line);
                  colors.seen(r.start.line, r.end.line);
                  scrolled.set(untracked(scrolled) + 1);
                })
                .catch(() => {});
            }, 40);
          }}
          decorations={drawn()}
          blocks={blocks()}
          renderBlock={renderBlock}
          search={barSearch() ?? vimHighlight()}
          onSearchChange={(e) => {
            // The editor reports as it is handed a query, inside the pass that does so.
            untracked(() => result.set(e.result));
            keepClear();
          }}
          onSelectionChange={(e) => {
            untracked(() => vim.controller()?.selectionChanged());
            const s = e.selections[e.selections.length - 1];
            if (!s) return;
            batch(() => {
              props.onSelection({ start: s.anchor, end: s.head });
              if (revealed() !== null) revealed.set(null);
            });
          }}
        />
        <If when={props.marks.length > 0 ? mounted() : null}>
          {(ref) => (
            <GutterMarkTargets
              editor={ref()}
              marks={props.marks}
              top={visibleTop()}
              bottom={visibleBottom()}
              lineCount={lines().length}
              base={props.markBase}
              revision={[scrolled(), props.value, blocks(), editorLine(), headroom()]}
              onPress={(mark) => {
                // Where the reader is, for the way back.
                void editor
                  ?.scrollOffset()
                  .then((offset) => returnOffsets.set(props.find, offset))
                  .catch(() => {})
                  .then(() => props.onOpenMark(mark));
              }}
            />
          )}
        </If>
        </View>
        <If when={pinned() > 0}>
          <StickyHeader
            symbols={props.structure.symbols()}
            topLine={visibleTop()}
            lines={lines()}
            onGo={(line, column) => {
              editor?.setSelections([{ anchor: { line, column }, head: { line, column } }]);
              editor?.revealPosition({ line, column }, true);
              editor?.focus();
            }}
          />
        </If>
        {/* A match Find selected is not a passage to annotate, and the bar would cover it. */}
        <If when={props.notes !== null && selected() && draft() === null && !props.find.open()}>
          <SelectionActions onAction={startDraft} />
        </If>
      </View>
      <If when={vim.status()}>{(status) => <VimCommandLine status={status()} />}</If>
    </View>
  );
}

/** The Markdown view control: preview, split and source, as one segmented icon control. */
function ModeSegment(props: { current: MarkdownMode; onMode: (mode: MarkdownMode) => void; split?: boolean }) {
  return (
    <View testID="markdown-mode" class="flex-row gap-0.5 rounded-[7px] bg-muted p-0.5">
      <IconButton
        testID="view-rendered"
        name="book-open"
        label="Preview"
        shortcut={MARKDOWN_TOGGLE_KEY}
        pressed={props.current === "rendered"}
        segment
        onPress={() => props.onMode("rendered")}
      />
      <If when={props.split !== false}>
        <IconButton
          testID="view-split"
          name="columns-2"
          label="Split"
          shortcutLabel={`${keymap.label("mod+k")} V`}
          pressed={props.current === "split"}
          segment
          onPress={() => props.onMode("split")}
        />
      </If>
      <IconButton
        testID="view-source"
        name="code"
        label="Source"
        shortcut={MARKDOWN_TOGGLE_KEY}
        pressed={props.current === "source"}
        segment
        onPress={() => props.onMode("source")}
      />
    </View>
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

const HEADER_SMALL = "text-(length:--text-xs) leading-[1.3333]";

/** The file's path from the folder, as breadcrumbs: a press on a segment shows it in the tree. */
function Breadcrumbs(props: { file: string; root: string | null; onReveal?: (file: string) => void }) {
  const shown = () => relativePath(props.root, props.file);
  const parts = () => shown().split("/").filter((part) => part !== "");
  const reveal = (index: number) => {
    if (!props.root || !props.onReveal) return;
    props.onReveal(path.join(props.root, ...parts().slice(0, index + 1)));
  };
  /** Folders are quiet; the file's name is the header's title. */
  const partClass = (index: number) =>
    index === parts().length - 1
      ? "line-clamp-1 text-(length:--text-sm) leading-[1.4286] font-semibold text-foreground"
      : `line-clamp-1 ${HEADER_SMALL} text-muted-foreground`;
  return (
    <If
      when={props.root !== null && props.onReveal}
      else={
        <Text testID="file-path" class="line-clamp-1 text-(length:--text-sm) leading-[1.4286] font-semibold text-foreground">
          {shown()}
        </Text>
      }
    >
      <Each of={parts()}>
        {(part, index) => (
          <>
            <If when={index() > 0}>
              <Text class={`${HEADER_SMALL} text-muted-foreground opacity-50`}>/</Text>
            </If>
            <View
              tooltip={
                shownName(props.root, part()) === part() ? undefined : (
                  <Tooltip delay={300}>
                    <View class="rounded-md border border-border bg-popover px-2 py-1 shadow-md">
                      <Text class={`${HEADER_SMALL} text-popover-foreground`}>{part()}</Text>
                    </View>
                  </Tooltip>
                )
              }
              role="link"
              accessibilityLabel={`Reveal ${parts().slice(0, index() + 1).join("/")} in the tree`}
              onPress={() => reveal(index())}
              class="hover:underline"
            >
              <Text testID={index() === parts().length - 1 ? "file-path" : undefined} class={partClass(index())}>
                {shownName(props.root, part())}
              </Text>
            </View>
          </>
        )}
      </Each>
    </If>
  );
}

/** The words after the name for a state that needs them. */
const STATE_WORDS: Partial<Record<FileState, string>> = { unsaved: "Unsaved", changed: "Reloaded", conflict: "Conflict" };

/**
 * The file's header: its path, how it stands with the disk and with git, its
 * outline, changes and editing, and for Markdown, how it is shown.
 */
function FileHeader(props: {
  file: string;
  root: string | null;
  edit: EditState;
  /** The file's state, drawn as a dot and a word with more in the tooltip; null while a branch is browsed. */
  state: FileState | null;
  gone: boolean;
  /** Image files say it differently when they are gone. */
  kind?: "text" | "image";
  /** A Markdown file: how it is shown; `null` for other files. */
  mode: MarkdownMode | null;
  onMode: (mode: MarkdownMode) => void;
  /** The mode control has a Split button (a Markdown file; an SVG preview has none). */
  split?: boolean;
  /** Vim's mode and the caret's place, while vim edits the file. */
  vim?: { status: VimStatus; place: string } | null;
  /** A read-only branch file: the line that says why it cannot be edited. */
  readOnly?: string | null;
  /** A breadcrumb was pressed: show that path in the tree. */
  onReveal?: (file: string) => void;
  /** How git says the file changed, when it did. */
  change?: ChangeKind | null;
  /** Shows the file's changes; absent when it has none. */
  onShowChanges?: () => void;
  /** Shows the file's outline; absent for a file without one. */
  onShowOutline?: () => void;
}) {
  const hint = (state: FileState) => stateText(state, props.gone, props.kind ?? "text");
  const word = (state: FileState) =>
    state === "unsaved" ? `${STATE_WORDS.unsaved} · ${keymap.label(SAVE_KEY)}` : (STATE_WORDS[state] ?? "");
  return (
    <View testID="file-header" class="h-9 flex-row items-center gap-1.5 border-b border-border/60 pl-5 pr-3">
      <View class="min-w-0 flex-1 flex-row items-center gap-1.5 overflow-hidden">
        <If when={props.readOnly}>
          <View testID="read-only-lock" accessibilityLabel="Read-only">
            <Icon name="eye" size={iconSize() * 0.875} />
          </View>
        </If>
        <Breadcrumbs file={props.file} root={props.root} onReveal={props.onReveal} />
        <If when={props.readOnly}>
          {(label) => (
            <Text testID="file-read-only" class={`line-clamp-1 ${HEADER_SMALL} text-muted-foreground`}>
              {label()}
            </Text>
          )}
        </If>
        <If when={props.state}>
          {(state) => (
            <Button
              testID={state() === "unsaved" ? "save" : undefined}
              accessibilityLabel={state() === "unsaved" ? "Save" : hint(state())}
              disabled={state() !== "unsaved"}
              focusable={state() === "unsaved"}
              onPress={props.edit.onSave}
              tooltip={
                <Tooltip delay={300}>
                  <View class="rounded-md border border-border bg-popover px-2 py-1 shadow-md">
                    <Text class={`${HEADER_SMALL} text-popover-foreground`}>{hint(state())}</Text>
                  </View>
                </Tooltip>
              }
              class={`flex-none flex-row items-center gap-1.5 rounded px-0.5 py-0 ${state() === "inStep" ? "absolute left-0 opacity-0" : "ml-1"}`}
            >
              <View
                testID={`status:${state()}`}
                accessibilityLabel={hint(state())}
                class={`h-[7px] w-[7px] flex-none rounded-full ${state() === "inStep" ? "opacity-0" : STATE_DOT_CLASS[state()]}`}
              />
              <If when={word(state()) !== ""}>
                <Text testID="state-word" class={`flex-none ${HEADER_SMALL} text-muted-foreground`}>
                  {word(state())}
                </Text>
              </If>
            </Button>
          )}
        </If>
        <If when={props.change && props.state !== "unsaved" && props.state !== "conflict" ? props.change : null}>
          {(kind) => (
            <Text testID="file-change" class={`flex-none text-[11px] leading-[14px] font-semibold ${KIND_MARK[kind()].class}`}>
              {KIND_MARK[kind()].label}
            </Text>
          )}
        </If>
        <If when={props.edit.notice}>
          {(text) => (
            <Text testID="save-notice" class={`rounded-sm bg-destructive/15 px-2 py-0.5 ${HEADER_SMALL} text-destructive`}>
              {text()}
            </Text>
          )}
        </If>
      </View>
      <If when={props.vim}>{(vim) => <VimMode status={vim().status} place={vim().place} />}</If>
      <If when={props.onShowOutline && props.mode === null}>
        <IconButton testID="file-outline" name="list" label="Outline" onPress={() => props.onShowOutline?.()} />
      </If>
      <If when={props.onShowChanges}>
        <IconButton testID="file-changes" name="diff" label="Show changes in this file" onPress={() => props.onShowChanges?.()} />
      </If>
      <If when={props.mode}>{(mode) => <ModeSegment current={mode()} onMode={props.onMode} split={props.split} />}</If>
      <If when={props.edit.canEdit && !props.readOnly}>
        <IconButton
          testID="toggle-edit"
          name="pencil"
          label={props.edit.editable ? "Stop editing" : "Edit"}
          shortcut={EDIT_KEY}
          pressed={props.edit.editable}
          onPress={props.edit.onToggle}
        />
      </If>
    </View>
  );
}

/** The text of `range` in `value` (lines split at "\n"). */
function rangeText(value: string, range: Range): string {
  const { start, end } = ordered(range);
  const lines = value.split("\n");
  if (start.line === end.line) return (lines[start.line] ?? "").slice(start.column, end.column);
  const middle = lines.slice(start.line + 1, end.line);
  return [(lines[start.line] ?? "").slice(start.column), ...middle, (lines[end.line] ?? "").slice(0, end.column)].join("\n");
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
export type MarkdownMode = "rendered" | "source" | "split";

/** Switches a Markdown file between rendered and source. */
export const MARKDOWN_TOGGLE_KEY = "mod+shift+v";

/** The bar over a file in conflict, until it is resolved: keep mine, take the disk's, or compare them. */
function ConflictBar(props: {
  gone: boolean;
  comparing: boolean;
  onKeepMine: () => void;
  onTakeDisk: () => void;
  onCompare: () => void;
}) {
  const button = (testID: string, label: string, onPress: () => void, active = false) => (
    <Button
      testID={testID}
      accessibilityLabel={label}
      onPress={onPress}
      class={`rounded-sm border border-red-500/40 px-2 py-0.5 hover:bg-red-500/15 ${active ? "bg-red-500/15" : ""}`}
    >
      <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">{label}</Text>
    </Button>
  );
  return (
    <View testID="conflict-bar" class="flex-row items-center gap-2 border-b border-red-500/40 bg-red-500/10 px-3 py-1.5">
      <Text class="flex-1 text-(length:--text-xs) leading-[1.3333] text-red-700 dark:text-red-300">
        {props.gone
          ? "This file was deleted or renamed on disk while you edited it."
          : "This file changed on disk while you edited it."}
      </Text>
      {button("keep-mine", "Keep mine", props.onKeepMine)}
      {button("take-disk", props.gone ? "Discard mine" : "Take disk version", props.onTakeDisk)}
      {button("compare", props.comparing ? "Hide comparison" : "Compare", props.onCompare, props.comparing)}
    </View>
  );
}

/** The buttons of a conflict's confirmations, by what `AlertDialog.show` reports. */
export const CONFIRM_ACTIONS = {
  keepMine: "Keep mine",
  takeDisk: "Take disk version",
  discard: "Discard mine",
  cancel: "Cancel",
} as const;

/** Asks before a conflict's resolution: whether the user confirmed it. */
async function confirm(title: string, description: string, label: string): Promise<boolean> {
  const { action } = await AlertDialog.show({
    title,
    description,
    actions: [
      { id: "confirm", label, role: "destructive" },
      { id: "cancel", label: CONFIRM_ACTIONS.cancel, role: "cancel" },
    ],
    closeOnEscape: true,
  });
  return action === "confirm";
}

/** Asks once to show notifications (of conflicts), as the user starts editing: a conflict needs edits. */
let askedNotifications = false;
function askForNotifications(): void {
  if (askedNotifications) return;
  askedNotifications = true;
  void (async () => {
    try {
      if ((await Notifications.permission()) === "default") await Notifications.requestPermission();
    } catch {
      // Not granted or not available here: conflicts still show in the app.
    }
  })();
}

/** One open file, following the disk until it is closed (another file opened). */
function FileView(props: {
  scope: string;
  session: FileSession;
  root: string | null;
  notes: FolderAnnotations | null;
  reveal: Reveal | null;
  filter: Filter;
  anchor: AnchorRequest | null;
  onOpenFile?: (file: string, anchor: string | null) => void;
  onOpenTag?: (tag: string) => void;
  /** A Markdown heading was gone to, at its source line (null: there is no such heading). */
  onAnchorLine?: (file: string, line: number | null) => void;
  goTo: GoTo | null;
  /** The line at the top of the view, as it scrolls: the folder's history follows it. */
  onTopLine?: (file: string, line: number) => void;
  /** A branch view: what annotations record, and that editing is off. */
  branch?: string | null;
  commit?: string | null;
  short?: string | null;
  /** A breadcrumb was pressed: show that path in the tree. */
  onReveal?: (file: string) => void;
  change?: ChangeKind | null;
  onShowChanges?: () => void;
  onShowOutline?: () => void;
  /** The folder's recent files, most recent first: notes come first in a vault's completion. */
  recent?: readonly string[];
  onDefinition?: (at: Place) => void;
  compare: Compare | null;
  onOpenMark?: (session: FileSession, oldStart: number) => void;
  inline?: boolean;
}) {
  const s = props.session;
  const file = s.file;
  const open = s.open;
  // Changes made while the app was in the background show as it comes back.
  try {
    currentWindow().on("focusChange", (e) => {
      if (e.focused) void open.check();
    });
  } catch {
    // No window to follow (a host without one): the polls are enough.
  }

  const decorations = computed(() => changeDecorations(open.changedLines(), open.text() ?? ""));
  const relative = relativePath(props.root, file);
  const marks = followGutterMarks(
    () => props.compare,
    relative,
    () => s.value(),
    () => {
      const content = open.content();
      // Each CR of a CRLF file, and the byte order mark's three bytes.
      return s.text().length - s.value().length + (content?.kind === "text" && content.bom ? 3 : 0);
    },
  );

  // The editor stays while there are edits, even when the file on disk is no longer text.
  const isText = computed(() => open.content()?.kind === "text");
  const showsText = computed(() => isText() || s.unsaved());
  const vimStatus = signal<VimStatus | null>(null);
  const svg = isSvg(file);
  const image = computed(() => {
    const c = open.content();
    return c?.kind === "image" ? c : null;
  });
  /** Shown by the image viewer: a bitmap, or an SVG in its rendered mode. */
  const showsImage = computed(() => image() !== null || (svg && isText() && s.mode() === "rendered"));

  // Resolving a conflict, each way after the user confirms it.
  const name = path.basename(file);
  const comparing = signal(false);
  // The width of the editor and preview together, for the find card over them.
  const panesWidth = signal(800);
  effect(() => {
    if (!s.conflict()) untracked(() => comparing() && comparing.set(false));
  });
  const keepMine = async () => {
    const recreating = s.gone();
    const ok = await confirm(
      recreating ? `Create ${name} again with your text?` : `Save your version of ${name} over the disk's?`,
      recreating
        ? "It was deleted or renamed on disk. Your text is saved at its old path."
        : "The version on disk now is replaced by yours.",
      CONFIRM_ACTIONS.keepMine,
    );
    // As confirmed: a file confirmed to be created again is never written over, should one appear meanwhile.
    if (ok && s.conflict()) await s.write(recreating ? "recreate" : "over");
  };
  const takeDisk = async () => {
    const ok = await confirm(
      `Discard your changes to ${name}?`,
      s.gone()
        ? "It was deleted or renamed on disk: the last text read stays shown, and your edits are lost."
        : "The version on disk is shown, and your edits are lost.",
      s.gone() ? CONFIRM_ACTIONS.discard : CONFIRM_ACTIONS.takeDisk,
    );
    if (!ok || !s.conflict()) return;
    s.discard();
  };

  // A Markdown file opens rendered, the edits included; its source is the
  // code view, which can be edited. The editor stays mounted (hidden) while
  // the file is rendered, or beside the preview in split. Switching keeps the
  // source line at the top of the view.
  const markdown = isMarkdown(file);
  let editor: EditorRef | undefined;
  // The source's blocks, shared by the preview: a keystroke splits only the
  // block around it, so the preview follows at once.
  const splitter = markdown ? new MarkdownSplitter() : null;
  const vault = markdown ? vaultFor(props.root, file) : null;
  cleanup(() => vault?.release());
  const blocksOf = (text: string) => splitter?.blocks(text) ?? [];
  const onCompletionRequest = (event: EditorCompletionRequest) => {
    if (!vault) return;
    const host = { file, root: props.root, vault, recent: props.recent ?? [] };
    void completionItems(host, s.value(), event)
      .then((items) => editor?.presentCompletions(event.id, items))
      .catch(() => {});
  };
  const split = computed(() => markdown && showsText() && s.mode() === "split");
  const previewing = computed(() => markdown && showsText() && (s.mode() === "rendered" || s.mode() === "split"));
  const sourceActive = computed(() => split() || (!previewing() && !comparing()));
  // The file's syntax tree, following the editor's text; the Outline panel and
  // the go-to commands read it while the file is shown.
  const structure = fileStructure(
    file,
    () => s.value(),
    () =>
      markdown && s.mode() === "rendered"
        ? { line: s.topLine(), column: 0 }
        : { line: s.selection().end.line, column: s.selection().end.column },
  );
  setOpenStructure(props.scope, structure);
  cleanup(() => clearOpenStructure(props.scope, structure));
  // Scroll sync in split: a scroll on one side brings the other to the same
  // source line; the scroll it causes is not taken as another move.
  const syncAsk = signal<{ line: number; n: number } | null>(null);
  let syncFrom: "source" | "preview" | null = null;
  let syncUntil = 0;
  let lastSourceLine = -1;
  let lastPreviewLine = -1;
  const sourceMoved = (line: number) => {
    const moved = line !== lastSourceLine;
    lastSourceLine = line;
    s.setTopLine(line);
    props.onTopLine?.(file, line);
    // An edit changes the content's height without scrolling: it is no sync.
    if (!split() || !moved) return;
    if (syncFrom === "preview" && Date.now() < syncUntil) return;
    syncFrom = "source";
    syncUntil = Date.now() + 250;
    syncAsk.update((ask) => ({ line, n: (ask?.n ?? 0) + 1 }));
  };
  const previewMoved = (line: number) => {
    const moved = line !== lastPreviewLine;
    lastPreviewLine = line;
    s.setTopLine(line);
    props.onTopLine?.(file, line);
    if (!split() || !moved) return;
    if (syncFrom === "source" && Date.now() < syncUntil) return;
    syncFrom = "preview";
    syncUntil = Date.now() + 250;
    editor?.scrollToLine(Math.max(0, line));
  };
  const setMode = async (next: MarkdownMode) => {
    if (next === s.mode()) return;
    // Split and source both show the editor: take its top line as the place.
    let line = s.topLine();
    try {
      // The editor's own top line only when it is laid out (shown, or beside the preview).
      if (editor && (s.mode() !== "rendered" || split())) line = (await editor.visibleRange()).start.line;
    } catch {
      // Not laid out: the last line known is close enough.
    }
    s.setTopLine(line);
    s.setMode(next);
    if (next !== "rendered" && editor) {
      // From the preview: into view from below, the line lands at the top.
      if (next === "split" || s.topLine() > 0) {
        editor.scrollToLine(Math.max(0, s.value().split("\n").length - 1));
        editor.scrollToLine(s.topLine());
      }
      if (next === "split") syncAsk.update((ask) => ({ line: s.topLine(), n: (ask?.n ?? 0) + 1 }));
    }
  };

  const edit = editSwitch({
    canEdit: () => s.canEdit(),
    editable: () => s.editable(),
    flip: () => {
      // Editing is in the source; a split keeps its preview beside it.
      if (!s.editable() && s.mode() === "rendered") {
        void setMode("source");
        askForNotifications();
      }
      s.setEditable(!s.editable());
    },
    writable: () => Files.writable(s.file),
  });
  const toggle = edit.toggle;
  // Vim's commands that change the text turn editing on the same way.
  const unlock = async (): Promise<string | null> =>
    props.branch ? `editing is off: at ${props.short ?? ""}` : edit.unlock();
  // Find, in the code or the rendered Markdown, whichever shows: the query stays while the file is open.
  const find = s.find;
  const replaceOptions = () => ({
    matchCase: find.query().caseSensitive,
    wholeWord: find.query().wholeWord,
    regex: find.query().regex,
    preserveCase: find.preserveCase(),
  });
  // The editor's positions of find in selection's scope; a caret scopes its whole line.
  const replaceScope = () => {
    const r = find.selectionScope();
    if (!find.inSelection() || !r) return null;
    const range = ordered(r);
    const lines = s.value().split("\n");
    const empty =
      range.start.line === range.end.line && range.start.column === range.end.column;
    if (empty) {
      return {
        startLine: range.start.line,
        startColumn: 0,
        endLine: range.start.line,
        endColumn: (lines[range.start.line] ?? "").length,
      };
    }
    return {
      startLine: range.start.line,
      startColumn: range.start.column,
      endLine: range.end.line,
      endColumn: range.end.column,
    };
  };
  const replaceOne = async () => {
    const q = find.query();
    const current = find.target()?.current();
    if (!q.text || !current) return;
    const at = ordered(current);
    try {
      const result = await Replace.at(
        s.value(),
        at.start.line,
        at.start.column,
        q.text,
        find.replacement(),
        replaceOptions(),
      );
      if (result.count === 0) return;
      s.edit(result.text);
      setTimeout(() => find.target()?.next(), 0);
    } catch (e) {
      console.warn("replace", e);
    }
  };
  const replaceAll = async () => {
    const q = find.query();
    if (!q.text) return;
    try {
      const result = await Replace.text(
        s.value(),
        q.text,
        find.replacement(),
        replaceOptions(),
        replaceScope(),
      );
      if (result.count > 0) s.edit(result.text);
    } catch (e) {
      console.warn("replace", e);
    }
  };
  // The find bar belongs to the file being shown: switching closes it, the query stays.
  cleanup(() => {
    if (find.open()) find.close();
  });
  cleanup(
    bindCommands(
      [
        {
          id: "edit.toggle",
          title: "Toggle Edit",
          category: "Edit",
          key: EDIT_KEY,
          keyOptions: { when: "always" },
          when: () => showsText() && s.canEdit(),
          run: toggle,
        },
        {
          id: "edit.undo",
          title: "Undo",
          category: "Edit",
          key: "mod+z",
          keyOptions: { when: "always", overFocused: true },
          when: () => s.editable() && !find.open() && !treeHasFocus(props.scope),
          run: () => {
            s.undo();
          },
        },
        {
          id: "edit.redo",
          title: "Redo",
          category: "Edit",
          key: "mod+shift+z",
          keyOptions: { when: "always", overFocused: true },
          when: () => s.editable() && !find.open(),
          run: () => {
            s.redo();
          },
        },
        {
          id: "file.save",
          title: "Save",
          category: "File",
          key: SAVE_KEY,
          keyOptions: { when: "always" },
          // A preview checkbox makes an unsaved edit while editing is off: Save must still work.
          when: () => showsText() && (s.editable() || s.unsaved()),
          run: () => void s.save(),
        },
        {
          id: "find.inFile",
          title: "Find in File",
          category: "Search",
          key: FIND_KEYS.open,
          keyOptions: { when: "always" },
          when: () => showsText() && !comparing(),
          run: () => find.show(),
        },
        {
          id: "find.replaceInFile",
          title: "Replace in File",
          category: "Search",
          key: FIND_KEYS.replace,
          keyOptions: { when: "always" },
          when: () => showsText() && !comparing() && s.editable(),
          run: () => find.showReplace(),
        },
        {
          id: "markdown.toggle",
          title: "Toggle Markdown View",
          category: "View",
          key: MARKDOWN_TOGGLE_KEY,
          keyOptions: { when: "always" },
          when: () => markdown || svg,
          run: () => void setMode(s.mode() === "rendered" ? "source" : "rendered"),
        },
        {
          id: "markdown.split",
          title: "Split Markdown Preview",
          category: "View",
          // Reached through the Command+K chord, as Command+K V in VS Code.
          when: () => markdown,
          run: () => void setMode("split"),
        },
      ],
      props.scope,
    ),
  );
  effect(() => {
    if (comparing()) untracked(() => find.open() && find.close());
  });

  if (markdown) {
    // An annotation chosen in the panel shows in the source.
    effect(() => {
      const r = props.reveal;
      const notes = props.notes;
      if (r && notes && untracked(() => notes.all().some((a) => a.id === r.id && a.path === relative))) {
        untracked(() => void setMode("source"));
      }
    });
    // So does a line asked for from the diff view.
    effect(() => {
      if (props.goTo?.source) untracked(() => void setMode("source"));
    });
  }

  // As the file is read (again) or edited, its annotations are found in it again and the stale ones noted.
  effect(() => {
    const t = open.text() === null ? null : s.text();
    const notes = props.notes;
    if (t !== null && notes?.loaded()) notes.anchorFile(relative, t);
  });

  return (
    <View class="flex-1 bg-background">
      <FileHeader
        file={file}
        root={props.root}
        state={props.branch ? null : s.state()}
        vim={vimStatus() && { status: vimStatus()!, place: `${s.selection().end.line + 1}:${s.selection().end.column + 1}` }}
        gone={s.gone()}
        kind={showsImage() ? "image" : "text"}
        edit={{
          canEdit: showsText(),
          editable: s.editable(),
          unsaved: s.unsaved(),
          notice: s.notice(),
          onToggle: toggle,
          onSave: () => void s.save(),
        }}
        mode={markdown || svg ? (showsText() ? s.mode() : null) : null}
        onMode={(m) => void setMode(m)}
        split={markdown}
        readOnly={props.branch ? `at ${props.short ?? ""} · editing is off` : null}
        onReveal={props.onReveal}
        change={props.change}
        onShowChanges={props.change ? props.onShowChanges : undefined}
        onShowOutline={structure.language() !== "" ? props.onShowOutline : undefined}
      />
      <If when={open.content()}>
        {(content) => (
          // The editor stays while the text changes, so a reload keeps the scroll position.
          <If
            when={showsImage()}
            else={
              <If when={content().kind === "text" || s.unsaved()} else={<Message text={describe(content())} />}>
                <If when={s.conflict()}>
                  <ConflictBar
                    gone={s.gone()}
                    comparing={comparing()}
                    onKeepMine={() => void keepMine()}
                    onTakeDisk={() => void takeDisk()}
                    onCompare={() => comparing.update((v) => !v)}
                  />
                </If>
                {/* The editor stays mounted: shown as code, hidden under the preview, or beside it in split. */}
                <View class="min-h-0 flex-1" onLayout={(e) => panesWidth.set(e.bounds.size.width)}>
                <View class={split() ? "flex-1 flex-row" : "flex-1"}>
                  <View class={!sourceActive() ? "hidden" : split() ? "flex-1 min-w-0 border-r border-border" : "flex-1"}>
                    <TextView
                      scope={props.scope}
                      file={file}
                      path={relative}
                      value={s.value()}
                      text={s.text()}
                      editable={s.editable()}
                      onUnlock={unlock}
                      onEdit={(next) => s.edit(next)}
                      decorations={decorations()}
                      marks={marks.marks()}
                      inline={props.inline === true}
                      removedLines={marks.removed}
                      markBase={props.compare?.label() ?? ""}
                      onOpenMark={(mark) => props.onOpenMark?.(s, mark.oldStart)}
                      notes={props.notes}
                      reveal={props.reveal}
                      filter={props.filter}
                      branch={props.branch ?? undefined}
                      commit={props.commit ?? undefined}
                      onEditor={(e) => (editor = e)}
                      goTo={props.goTo}
                      active={sourceActive()}
                      find={find}
                      selection={s.selection()}
                      onSelection={(selection) => s.setSelection(selection)}
                      onUndo={() => s.undo()}
                      onRedo={() => s.redo()}
                      topLine={s.topLine()}
                      onTopLine={sourceMoved}
                      markdown={markdown}
                      blocksOf={blocksOf}
                      completion={markdown && s.editable()}
                      completionTriggers={COMPLETION_TRIGGERS}
                      onCompletionRequest={onCompletionRequest}
                      structure={structure}
                      onDefinition={props.onDefinition}
                      vimFile={props.branch ? null : s}
                      onVimStatus={(status) => vimStatus.set(status)}
                    />
                  </View>
                  <If when={previewing() && !comparing()}>
                    <View class={split() ? "flex-1 min-w-0" : "flex-1"}>
                      <MarkdownView
                        scope={props.scope}
                        file={file}
                        root={props.root}
                        text={s.text()}
                        changedLines={open.changedLines()}
                        startLine={untracked(s.topLine)}
                        goToLine={props.goTo}
                        anchor={props.anchor}
                        onAnchorLine={(line) => {
                          if (line !== null) s.setTopLine(line);
                          props.onAnchorLine?.(file, line);
                        }}
                        onOpenFile={props.onOpenFile}
                        onOpenTag={props.onOpenTag}
                        onTopLine={previewMoved}
                        path={relative}
                        notes={props.notes}
                        filter={props.filter}
                        branch={props.branch ?? undefined}
                        commit={props.commit ?? undefined}
                        find={find}
                        onOpenImage={(p) => props.onOpenFile?.(p, null)}
                        splitter={splitter}
                        vault={vault}
                        sync={split() ? syncAsk() : null}
                        caretLine={split() && s.editable() ? s.selection().start.line : null}
                        activeFind={!split()}
                        onTaskToggle={(line, checked) => {
                          const lines = s.value().split("\n");
                          const next = setTaskChecked(lines[line] ?? "", checked);
                          if (next === null) return;
                          lines[line] = next;
                          s.edit(lines.join("\n"));
                        }}
                      />
                    </View>
                  </If>
                </View>
                <If when={find.open() && !comparing()}>
                  <FindBar
                    find={find}
                    editable={s.editable() && (!markdown || s.mode() !== "rendered")}
                    onReplace={() => void replaceOne()}
                    onReplaceAll={() => void replaceAll()}
                    width={Math.min(420, Math.max(240, (split() ? panesWidth() / 2 : panesWidth()) - 20))}
                    left={split()}
                  />
                </If>
                </View>
                <If when={comparing()}>
                  {/* The disk's version on the left, mine on the right. */}
                  <DiffText
                    vimScope={props.scope}
                    testID="compare-view"
                    oldValue={s.gone() ? "" : editorText(open.text() ?? "")}
                    newValue={s.value()}
                    path={name}
                    layout="split"
                    fontFamily={codeFontFamily()}
                    fontSize={codeFontSize()}
                    lineHeight={codeFontLine()}
                    fontFeatures={codeFontFeatures()}
                    annotations={[]}
                    annotationHeight={() => 0}
                    renderAnnotation={() => <View />}
                  />
                </If>
              </If>
            }
          >
            {() => (
              <ImageView
                file={file}
                content={
                  image() ?? {
                    size: content().kind === "text" ? (content() as { size?: number }).size ?? 0 : 0,
                    mtimeMs: content().kind === "text" ? (content() as { mtimeMs?: number }).mtimeMs ?? 0 : 0,
                    format: "svg",
                  }
                }
                gone={s.gone()}
                zoom={s.imageZoom()}
                onZoom={(z) => s.setImageZoom(z)}
              />
            )}
          </If>
        )}
      </If>
    </View>
  );
}

/** The open file: the editor for text, a plain message for anything else. */
export function CodeView(props: {
  /** The window this code view belongs to. */
  scope?: string;
  session: FileSession | null;
  root?: string | null;
  notes?: FolderAnnotations | null;
  reveal?: Reveal | null;
  /** Which annotations are drawn (default: all). */
  filter?: Filter;
  /** A heading to go to in the open Markdown file (asked for by a link). */
  anchor?: (AnchorRequest & { file: string }) | null;
  /** A link in a Markdown file asks to open another file of the folder. */
  onOpenFile?: (file: string, anchor: string | null) => void;
  /** A #tag in a Markdown file asks for the folder's search. */
  onOpenTag?: (tag: string) => void;
  /** A Markdown heading was gone to, at its source line (null: there is no such heading). */
  onAnchorLine?: (file: string, line: number | null) => void;
  goTo?: GoTo | null;
  /** The line at the top of the view, as it scrolls: the folder's history follows it. */
  onTopLine?: (file: string, line: number) => void;
  /** A branch view: annotations record this branch and commit; editing is off. */
  branch?: string | null;
  commit?: string | null;
  short?: string | null;
  /** A breadcrumb was pressed: show that path in the tree. */
  onReveal?: (file: string) => void;
  /** How git says the open file changed, and what shows those changes or its outline. */
  change?: ChangeKind | null;
  onShowChanges?: () => void;
  onShowOutline?: () => void;
  /** The folder's recent files, most recent first: notes come first in completion. */
  recent?: readonly string[];
  /** A name's definition was asked for in the code (mod+click, F12). */
  onDefinition?: (at: Place) => void;
  /** The changes are being reviewed (the Changes sidebar is open): they show inline. */
  inline?: boolean;
  /** The base the changed lines are marked against; none, no marks. */
  compare?: Compare | null;
  /** A change mark was pressed: show the file's diff at the change starting at this line of the base. */
  onOpenMark?: (session: FileSession, oldStart: number) => void;
}) {
  // Each file gets a view of its own when it is shown, and its state from the session otherwise.
  return (
    <View class="flex-1">
      <If when={props.session} else={<Message text="No file open" icon="book-open" />}>
        {(session) => (
          <Each of={[session().file]}>
            {(f) => (
              <FileView
                scope={props.scope ?? "main"}
                session={session()}
                root={props.root ?? null}
                notes={props.notes ?? null}
                reveal={props.reveal ?? null}
                filter={props.filter ?? "all"}
                anchor={props.anchor?.file === f() ? props.anchor : null}
                onOpenFile={props.onOpenFile}
                onOpenTag={props.onOpenTag}
                onAnchorLine={props.onAnchorLine}
                goTo={props.goTo ?? null}
                onTopLine={props.onTopLine}
                branch={props.branch}
                commit={props.commit}
                short={props.short}
                onReveal={props.onReveal}
                change={props.change}
                onShowChanges={props.onShowChanges}
                onShowOutline={props.onShowOutline}
                recent={props.recent}
                onDefinition={props.onDefinition}
                compare={props.compare ?? null}
                inline={props.inline}
                onOpenMark={props.onOpenMark}
              />
            )}
          </Each>
        )}
      </If>
    </View>
  );
}
