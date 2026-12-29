// A Markdown file, rendered. The source is split into its top-level blocks
// (`markdown/blocks.ts`), each shown by a `TextView` of its own in one
// virtualized `List`, all inside one selectable view: a selection still runs
// across blocks, and each end of it names its block, so the source lines of
// what is selected are known (the annotations of a Markdown file build on
// this). A block is parsed once per source: after a reload, only the blocks
// whose source changed are drawn again. A ```mermaid block is a diagram
// (`Diagram.tsx`), at the top level and nested in a list or a quote.
//
// Annotations are those of the source, as in the code view: a selection is
// placed in the source (`markdown/selection.ts`), and an annotation's range
// of the source is highlighted or struck in the rendered text of its blocks
// (`markdown/sourceMap.ts`), its card under the block it ends in.

import {
  batch,
  cleanup,
  keymap,
  colorScheme,
  computed,
  effect,
  host,
  List,
  type ListRef,
  openUrl,
  signal,
  Text,
  untracked,
  View,
  type ViewRef,
} from "nsh";
import { themedScrollbar } from "../app/scrollbars";
import { TextView, type TextViewClasses, type TextViewCustomNode, type TextViewDocument } from "nsh/base";
import fs from "fs/promises";
import { ACTION_KEYS, annotationForms, fileAnnotations, SelectionActions, StaleBar } from "../annotations/Annotate";
import { bindCommands } from "../app/commands";
import { insertionPoint } from "../annotations/draw";
import type { FolderAnnotations } from "../annotations/folder";
import type { Filter, Kind } from "../annotations/model";
import { relativeTo } from "../annotations/paths";
import { Diagram } from "./Diagram";
import type { LineChange } from "../diff/diff";
import { blockAtLine, followBlock, type MdBlock, splitMarkdown } from "./blocks";
import { MERMAID_EXTENSION, mermaidSource } from "./diagrams";
import { blockDocuments } from "./documents";
import { HighlightedCodeBlock } from "./HighlightedCodeBlock";
import { imagePath, linkTarget } from "./links";
import { headingSlug, MISSING_SCHEME, NOTE_SCHEME, stripObsidian, TAG_SCHEME } from "./obsidian";
import { obsidianCustom, type ObsidianUi } from "./ObsidianView";
import { Properties, propertiesText } from "./Properties";
import { boxTables, TableScroll, tableStyles } from "./TableScroll";
import { vaultFor, type VaultState } from "./vault";
import { MarkdownCopy } from "comonad-native";
import { claimClipboard, dropClaims, writeClipboard } from "../app/clipboard";
import { type ReaderRun, setReaderFocus } from "../editor/target";
import { type Extent, selectionExtent } from "./wholeCopy";
import { compileQuery, findMatches, firstFrom, MATCH_LIMIT, type Match } from "../code/find";
import type { FindSession } from "../code/FindBar";
import { blockMarks, cardBlock, cardsByBlock, draftLine, foundColors } from "./marks";
import { placeSelection, type RenderedSelection } from "./selection";
import { type BlockMap, blockMap, markDocument } from "./sourceMap";
import type { MarkdownSplitter } from "./split";
import { taskLineOf } from "./tasks";
import { highlighter } from "../app/settings";
import { zoomLevel } from "../app/zoom";
import { codeFontLine, codeFontSize, readingColumnWidth, readingFontLine, readingFontSize, readingTextStyles } from "../app/fonts";

/**
 * The event a test sends (`app.send`) to select text in the rendered view, as
 * the platform reports a selection (`{ text, anchor, focus }`): a headless run
 * selects nothing with the mouse or the keys.
 */
export const SELECT_EVENT = "markdown-selection";

/** How long the actions stay after the selection is cleared, for a press on them to land (ms). */
const CLEAR_DELAY = 400;

/** Asks the view to scroll to a heading (`n` tells two asks for the same one apart). */
export interface AnchorRequest {
  anchor: string;
  n: number;
}

/**
 * A document's typography: a comfortable measure, a proportional face, a
 * clear heading scale. Colors are the theme's tokens, so it reads in light and
 * dark mode.
 */
const CLASSES: TextViewClasses = {
  root: "text-(length:--text-base) leading-[1.6875] text-foreground",
  heading: "font-semibold text-foreground",
  heading1: "text-(length:--text-h1) leading-[1.2667] pb-2 border-b border-border",
  heading2: "text-(length:--text-h2) leading-[1.3333] pb-1.5 border-b border-border",
  heading3: "text-(length:--text-h3) leading-[1.4]",
  heading4: "text-(length:--text-h4) leading-[1.5294]",
  heading5: "text-(length:--text-h5) leading-[1.6]",
  heading6: "text-(length:--text-sm) leading-[1.5714] text-muted-foreground",
  blockquote: "text-muted-foreground",
  code: "font-mono text-(length:--text-sm) leading-[1.4286] rounded-sm bg-muted px-1",
  codeBlock: "rounded-md border border-border bg-muted/50",
  codeBlockCode: "font-mono text-(length:--text-code) leading-[1.5556]",
  tableCell: "px-3 py-1.5",
  tableHeaderCell: "font-semibold",
  tableHead: "bg-muted/60",
  link: "text-primary underline decoration-primary/40",
  rule: "border-border",
  // An annotation's highlight has a tint of each appearance's own (`markdown/marks.ts`): the text keeps its color.
  highlight: "text-foreground",
};

/** The room around a block: headings get more above them than below. */
function rowClass(b: MdBlock, first: boolean): string {
  if (b.kind !== "heading") return "pb-4";
  const level = /^ {0,3}(#{1,6})/.exec(b.source)?.[1].length ?? (/\n {0,3}=+\s*$/.test(b.source) ? 1 : 2);
  if (first) return "pb-4";
  return level <= 2 ? "pt-6 pb-4" : "pt-3 pb-3";
}

/** Whether block `i` holds a line a reload changed (a deletion marks the block it was in, or the gap it left). */
function touches(blocks: readonly MdBlock[], i: number, changes: readonly LineChange[]): boolean {
  const b = blocks[i];
  return changes.some(({ from, to }) => {
    if (from < to) return b.startLine <= to - 1 && b.endLine >= from;
    // Lines deleted before `from`: the block they were in, the one after the gap they were in, or the last one.
    if (from >= b.startLine && from <= b.endLine) return true;
    if (from < b.startLine) return i === 0 || from > blocks[i - 1].endLine;
    return i === blocks.length - 1;
  });
}

/** A match of find, in the rendered text of block `block` (a diagram's source). */
interface FoundMatch extends Match {
  block: number;
}

/** How far below the top of the view a match is put as it is gone to (points). */
const FOUND_MARGIN = 120;
/** The least room between the find card and the match gone to (points). */
const CARD_GAP = 24;

export function MarkdownView(props: {
  /** The window this view belongs to. */
  scope?: string;
  /** The file's absolute path. */
  file: string;
  /** The open folder: links and images resolve inside it. */
  root: string | null;
  text: string;
  /** The lines the last reload changed: their blocks are marked. */
  changedLines: readonly LineChange[];
  /** The source line to open at (from 0). */
  startLine?: number;
  /** A line asked for while the view is shown (`n` tells two asks apart). */
  goToLine?: { line: number; n: number } | null;
  /** A heading to scroll to. */
  anchor?: AnchorRequest | null;
  /** A heading was gone to, at the source line it starts on, or `null` when there is no such heading. */
  onAnchorLine?: (line: number | null) => void;
  /** A link to another file of the folder was pressed: open it, then go to `anchor`. */
  onOpenFile?: (file: string, anchor: string | null) => void;
  /** A #tag was pressed: search the folder for it. */
  onOpenTag?: (tag: string) => void;
  /** An image of the folder was pressed: open it in the image viewer. */
  onOpenImage?: (file: string) => void;
  /** The source line at the top of the view, as it scrolls. */
  onTopLine?: (line: number) => void;
  /** The file's path relative to the folder: its annotations are stored by it. */
  path?: string;
  /** The folder's annotations: none, nothing to annotate. */
  notes?: FolderAnnotations | null;
  /** Which annotations are drawn (default: all). */
  filter?: Filter;
  /** A branch view: new annotations record this branch and commit. */
  branch?: string;
  commit?: string;
  /** The file's find: the rendered text is searched block by block. */
  find?: FindSession | null;
  /** Its blocks, shared with the source's editing helpers. */
  splitter?: MarkdownSplitter | null;
  /** The vault its links resolve in (made here when not given). */
  vault?: VaultState | null;
  /** A scroll asked for by the source beside it (`n` tells asks apart). */
  sync?: { line: number; n: number } | null;
  /** The source line being edited beside it: its block is tinted. */
  caretLine?: number | null;
  /** A task's box was pressed: the source line to change, and whether it is now done. */
  onTaskToggle?: (line: number, checked: boolean) => void;
  /** The find bar's keys reach the source beside it: this view only marks the matches. */
  activeFind?: boolean;
}) {
  const vault = props.vault ?? vaultFor(props.root, props.file);
  cleanup(() => {
    if (!props.vault) vault.release();
  });
  const docs = blockDocuments(props.file, props.root, vault);
  // `open`'s test storage can be seeded after this module loaded: read the
  // setting again as the view appears.
  const blocks = computed(() => {
    const next = props.splitter ? props.splitter.blocks(props.text) : splitMarkdown(stripObsidian(props.text));
    docs.update(next);
    return next;
  });

  const caretBlock = computed(() => {
    const line = props.caretLine ?? null;
    return line === null ? null : (blocks()[blockAtLine(blocks(), line)]?.key ?? null);
  });

  // Annotations, found in the source as it is now.
  const fileNotes = {
    get notes() {
      return props.notes ?? null;
    },
    get path() {
      return props.path ?? props.file;
    },
    get text() {
      return props.text;
    },
    get filter() {
      return props.filter ?? "all";
    },
    get branch() {
      return props.branch;
    },
    get commit() {
      return props.commit;
    },
  };
  const { live, stale } = fileAnnotations(fileNotes);
  const forms = annotationForms(fileNotes, live, () => {});
  const { draft, draftRange, editing } = forms;

  // Where each block's rendered text is in its source: once per document.
  const maps = new WeakMap<TextViewDocument, BlockMap>();
  const mapOf = (b: MdBlock): BlockMap | null => {
    if (mermaidSource(b) !== null) return null;
    const doc = docs.document(b);
    let map = maps.get(doc);
    if (!map) {
      map = blockMap(doc, b.source);
      maps.set(doc, map);
    }
    return map;
  };
  // Find: each block's rendered text (a diagram's source), its matches, and the one gone to.
  const searchText = (b: MdBlock): string => mermaidSource(b) ?? mapOf(b)!.text;
  const found = computed((): { matches: FoundMatch[]; error: string | null } | null => {
    const q = props.find?.active();
    const re = q ? compileQuery(q) : null;
    if (!re) return null;
    if (!(re instanceof RegExp)) return { matches: [], error: re.error };
    const all = blocks();
    const matches: FoundMatch[] = [];
    for (let i = 0; i < all.length && matches.length < MATCH_LIMIT; i++) {
      for (const m of findMatches(searchText(all[i]), re, MATCH_LIMIT - matches.length)) matches.push({ block: i, ...m });
    }
    return { matches, error: null };
  });
  const current = signal<number | null>(null);
  // Each block's matches, with their index among all.
  const foundIn = computed(() => {
    const out = new Map<string, (Match & { index: number })[]>();
    const f = found();
    if (!f) return out;
    const all = blocks();
    f.matches.forEach((m, index) => {
      const key = all[m.block].key;
      const list = out.get(key);
      if (list) list.push({ start: m.start, end: m.end, index });
      else out.set(key, [{ start: m.start, end: m.end, index }]);
    });
    return out;
  });

  /** A block's document, with the annotations' marks and find's matches drawn in it. */
  const documentOf = (b: MdBlock): TextViewDocument => {
    const doc = docs.document(b);
    const dark = colorScheme() === "dark";
    const marks = blockMarks(b, live(), draftRange(), dark);
    const hits = foundIn().get(b.key);
    if (!marks.length && !hits) return doc;
    const colors = foundColors();
    const c = hits ? current() : null;
    const rendered = (hits ?? []).map((h) => ({ start: h.start, end: h.end, style: h.index === c ? colors.current : colors.match }));
    return markDocument(doc, mapOf(b)!, marks, rendered);
  };
  /** A custom block of a document: a callout, an embed, or a ```mermaid fence nested in a list or a quote. */
  const customBlock = (node: TextViewCustomNode) =>
    node.name === MERMAID_EXTENSION.name ? (
      <Diagram source={node.text ?? ""} testID="diagram-nested" />
    ) : (
      obsidianCustom(ui, node)
    );
  const ui: ObsidianUi = {
    classes: CLASSES,
    styles: readingTextStyles(),
    vault,
    file: props.file,
    depth: 0,
    seen: [props.file],
    onOpenNote: (path, target) => props.onOpenFile?.(path, target),
    onLinkPress: (url) => void openLink(url),
    onImagePress: (image) => {
      const local = imagePath(image.src, props.file, props.root);
      if (local) props.onOpenImage?.(local);
    },
    onNotice: (text: string) => showNotice(text),
    renderCodeBlock: (block) => <HighlightedCodeBlock block={block} file={props.file} />,
  };
  /** Whether a diagram's source holds a match, or the current one. */
  const diagramFound = (b: MdBlock): "match" | "current" | null => {
    const hits = foundIn().get(b.key);
    if (!hits) return null;
    const c = current();
    return hits.some((h) => h.index === c) ? "current" : "match";
  };
  const cards = computed(() => cardsByBlock(blocks(), live()));
  // The block the draft's form goes under.
  const draftKey = computed(() => {
    const d = draft();
    const r = draftRange();
    const all = blocks();
    return d && r && all.length ? all[cardBlock(all, draftLine(d.kind, r))].key : null;
  });

  // The selection, placed in the source.
  let selectable: ViewRef | undefined;
  const selection = signal<RenderedSelection | null>(null);
  const dragging = signal(false);
  const placement = computed(() => {
    const s = selection();
    return s && props.notes ? placeSelection(s, blocks(), mapOf) : null;
  });
  // A press on the actions clears the platform's selection before the button
  // hears it (macOS): a selection cleared while the pointer is on them is
  // kept until it leaves, and any other a moment longer.
  let onActions = false;
  let held = false;
  let clearTimer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(clearTimer));
  const select = (s: RenderedSelection | null, isDragging = false) => {
    clearTimeout(clearTimer);
    held = false;
    if (s && s.text) {
      batch(() => {
        selection.set(s);
        dragging.set(isDragging);
      });
    } else if (onActions) held = true;
    else clearTimer = setTimeout(() => selection.set(null), CLEAR_DELAY);
  };
  const hoverActions = (inside: boolean) => {
    onActions = inside;
    if (!inside && held) {
      held = false;
      selection.set(null);
    }
  };
  try {
    const stop = host.on<RenderedSelection | null>(SELECT_EVENT, (s) => select(s));
    cleanup(stop);
  } catch {
    // No embedding app to listen to here: selections come from the user only.
  }

  const startDraft = (kind: Kind) => {
    const p = untracked(placement);
    if (!p?.ok) return;
    let range = p.range;
    let prefix = "";
    if (kind === "insertion") {
      const point = insertionPoint(props.text.split("\n"), range);
      range = { start: point.at, end: point.at };
      prefix = point.prefix;
    }
    forms.start(kind, range, prefix);
    clearTimeout(clearTimer);
    held = false;
    batch(() => {
      selection.set(null);
      dragging.set(false);
    });
    selectable?.clearSelection();
  };
  if (props.notes) {
    cleanup(
      bindCommands(
        [
          {
            id: "annotate.markdown.comment",
            title: "Comment",
            category: "Annotate",
            key: ACTION_KEYS.comment,
            when: () => placement()?.ok === true,
            run: () => startDraft("comment"),
          },
          {
            id: "annotate.markdown.deletion",
            title: "Suggest Deletion",
            category: "Annotate",
            key: ACTION_KEYS.deletion,
            when: () => placement()?.ok === true,
            run: () => startDraft("deletion"),
          },
          {
            id: "annotate.markdown.insertion",
            title: "Suggest Insertion",
            category: "Annotate",
            key: ACTION_KEYS.insertion,
            when: () => placement()?.ok === true,
            run: () => startDraft("insertion"),
          },
        ],
        props.scope ?? "main",
      ),
    );
  }
  const changed = computed(() => {
    const changes = props.changedLines;
    const all = blocks();
    return new Set(changes.length ? all.filter((b, i) => touches(all, i, changes)).map((b) => b.key) : []);
  });

  let list: ListRef | undefined;

  // Copy and Select All where the platform would take only the drawn blocks
  // (wholeCopy.ts): by the keys, and by the Edit menu (below). The context
  // menu of selected text is the platform's alone.
  let extent: Extent | null = null;
  // The selection last reported. A new one, leaving the preview, or anything
  // copied since, means a copy still being built is no longer wanted.
  let reported = "";
  const dropCopy = () => dropClaims();
  cleanup(dropCopy);
  // Select All chose every block; its own report of that is not a new selection.
  let all: "no" | "asked" | string = "no";
  // Copy is the app own only while the platform copy may be missing blocks.
  const own = signal(false);
  const trackExtent = (e: RenderedSelection) => {
    const report = JSON.stringify([e.anchor, e.focus]);
    const changed = report !== reported;
    reported = report;
    if (all === "asked") {
      if (e.text) all = report;
      return;
    }
    if (all === report) return;
    all = "no";
    if (changed) dropCopy();
    // With the keyboard, the Edit menu's items are this view's (below).
    if (changed && e.text) selectable?.focus();
    const list = untracked(blocks);
    const end = (p: RenderedSelection["anchor"]) => {
      const index = p ? list.findIndex((b) => b.key === p.key) : -1;
      return index < 0 ? null : { index, offset: p!.offset };
    };
    const anchor = end(e.anchor);
    const focus = end(e.focus);
    extent = e.text && anchor && focus ? selectionExtent(anchor, focus) : null;
    own.set(false);
  };
  const selectWhole = () => {
    // A second Select All changes nothing and reports nothing: waited for, the
    // user's next selection would pass for its report. A wait also ends by
    // itself, for when everything was selected by hand before.
    if (all === "no") {
      all = "asked";
      setTimeout(() => {
        if (all === "asked") all = "no";
      }, 500);
    }
    extent = { first: 0, last: untracked(blocks).length - 1, from: 0, to: null };
    own.set(true);
    selectable?.focus();
    selectable?.selectAll();
  };
  // Scrolled away from, the blocks between the ends are no longer drawn.
  const scrolledAway = () => {
    if (extent && extent.last > extent.first) own.set(true);
  };
  const copyWhole = async () => {
    const list = untracked(blocks);
    const at = extent;
    if (!at) return;
    const wanted = claimClipboard();
    // Only where each block is: its source is taken and prepared off the UI thread.
    const lines: number[] = [];
    for (let i = at.first; i <= at.last; i++) lines.push(list[i].startLine, list[i].endLine);
    const front = at.first === 0 && list[0].kind === "frontMatter" ? propertiesText(list[0].source) : null;
    const text = await MarkdownCopy.text(props.text, lines, front, docs.definitions(), at.from, at.to ?? -1, vault.indexId(), props.file);
    if ((await wanted()) && untracked(blocks) === list) void writeClipboard(text);
  };
  // The Edit menu's items, chosen with the mouse, would take only the drawn
  // blocks: while the preview has the keyboard they are the app's.
  const menuScope = untracked(() => props.scope ?? "main");
  const menuRun: ReaderRun = Object.assign(
    (command: "copy" | "selectAll") => (command === "copy" ? void copyWhole() : selectWhole()),
    { copies: () => own() },
  );
  cleanup(() => setReaderFocus(menuScope, menuRun, false));
  cleanup(keymap.bind("mod+a", () => untracked(selectWhole)));
  effect(() => {
    if (own()) return keymap.bind("mod+c", () => void untracked(copyWhole));
  });
  // Changed under a selection, the blocks are no longer the ones it names.
  effect(() => {
    blocks();
    untracked(dropCopy);
    extent = null;
    all = "no";
    untracked(() => own.set(false));
  });

  // The reading position: the block at the top of the view and how far into it.
  let top: { key: string; startLine: number; offset: number } | null = null;
  // While a heading is gone to, the scroll is its own: it is not a reading position.
  let headingUntil = 0;
  // The blocks the last sync from the source asked for and landed on: a report
  // of either is that scroll, however late it arrives, and not the reader.
  let synced: readonly number[] = [];
  const measure = () => {
    scrolledAway();
    void noteAway();
    const at = untracked(blocks);
    void list?.measureScrollPosition().then((p) => {
      if (!p || untracked(blocks) !== at) return;
      const b = at[p.index];
      if (!b) return;
      top = { key: b.key, startLine: b.startLine, offset: p.offset };
      if (synced.includes(p.index)) return;
      synced = [];
      if (Date.now() >= headingUntil) props.onTopLine?.(b.startLine);
    });
  };

  // After a reload, the block that was at the top stays there (or, gone, the
  // one now at its source line).
  let shown: readonly MdBlock[] | null = null;
  effect(() => {
    const next = blocks();
    const before = shown;
    shown = next;
    const t = top;
    if (!before || before === next || !t) return;
    // Changed itself, it is found by the unchanged blocks around it: its old
    // line number means nothing once lines above it were added or removed.
    const index = followBlock(before, next, t.key);
    if (index < 0) return;
    setTimeout(() => list?.scrollToIndex({ index, viewOffset: -t.offset }), 0);
  });

  // The height the find card takes at the top of this view (0: it is not over it).
  const covered = () => (props.activeFind !== false ? (props.find?.clearance() ?? 0) : 0);
  // The rows' columns, to see where a block is on screen.
  const columns = new Set<{ view: ViewRef; key: () => string }>();

  // Find: going to a match scrolls its block into view, the match near the top of the view.
  let revealed: { block: number; line: number } | null = null;
  const goToMatch = (i: number, force: boolean) => {
    current.set(i);
    const m = untracked(found)?.matches[i];
    if (!m) return;
    const b = untracked(blocks)[m.block];
    const text = searchText(b);
    let line = 0;
    for (let k = text.indexOf("\n"); k !== -1 && k < m.start; k = text.indexOf("\n", k + 1)) line++;
    // Typed on, the match stays on the line in view: the view stays.
    if (!force && revealed?.block === m.block && revealed.line === line) return;
    revealed = { block: m.block, line };
    away = false;
    placeMatch(m.block, line);
    settle(3);
  };
  const lineHeightOf = (block: number) =>
    Math.round(untracked(blocks)[block]?.kind === "code" ? codeFontLine() : readingFontLine());
  /** How far down the view the match gone to is put: below the card, however far the view is zoomed out. */
  const margin = () => Math.max(FOUND_MARGIN * untracked(zoomLevel), untracked(covered) + CARD_GAP);
  const placeMatch = (block: number, line: number) =>
    list?.scrollToIndex({ index: block, viewOffset: margin() - line * lineHeightOf(block), animated: false });
  /** How far down the view the match's line is now, and the view's height; `null` while its block is not shown. */
  const matchTop = async (at: { block: number; line: number }) => {
    const key = untracked(blocks)[at.block]?.key;
    const column = [...columns].find((c) => untracked(c.key) === key);
    if (!column || !list) return null;
    const [row, view] = await Promise.all([column.view.measure(), list.measure()]);
    if (!row || !view) return null;
    return { y: row.pagePosition.y - view.pagePosition.y + at.line * lineHeightOf(at.block), height: view.bounds.size.height };
  };
  // The list places a block it has not measured yet by a guess at its height
  // (a long code block lands far off): once it is shown, it is placed again.
  let settling: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(settling));
  // How many times the reader has scrolled: a settling started before one ends.
  let readerScrolls = 0;
  const settle = (tries: number) => {
    clearTimeout(settling);
    const at = revealed;
    const since = readerScrolls;
    settling = setTimeout(async () => {
      const shown = at ? await matchTop(at) : null;
      if (since !== readerScrolls) return;
      if (at && revealed === at && !(shown && Math.abs(shown.y - margin()) <= lineHeightOf(at.block))) {
        placeMatch(at.block, at.line);
        if (tries > 1) return settle(tries - 1);
      }
      settling = undefined;
    }, 50);
  };
  // Whether the reader scrolled the match gone to out of view: it is then left
  // where it is. Scrolls of the view's own (placing it, a zoom or font change
  // laying the view out again) say nothing about the reader.
  let away = false;
  let relaying = false;
  const noteAway = async () => {
    const at = revealed;
    if (!at) return;
    const shown = await matchTop(at);
    if (revealed !== at || relaying || settling !== undefined) return;
    away = !shown || shown.y < -lineHeightOf(at.block) || shown.y > shown.height;
  };
  /** The reader scrolls (the wheel, or a drag): the view is theirs, and the match is not placed again. */
  const readerScrolled = () => {
    readerScrolls++;
    clearTimeout(settling);
    settling = undefined;
  };
  /** Goes to the current match again if the card is over it, or a relayout took it out of view. */
  const keepClear = async () => {
    const i = untracked(current);
    const clear = untracked(covered);
    const at = revealed;
    if (i === null || !at || !clear || away) return;
    const shown = await matchTop(at);
    if (revealed !== at) return;
    if (!shown || shown.y < clear || shown.y > shown.height - lineHeightOf(at.block)) goToMatch(i, true);
  };
  // The card changes height, or the zoom or fonts change under it.
  let relayout: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(relayout));
  effect(() => {
    covered();
    zoomLevel();
    codeFontSize();
    codeFontLine();
    readingFontSize();
    readingFontLine();
    relaying = true;
    clearTimeout(relayout);
    relayout = setTimeout(() => {
      relaying = false;
      void keepClear();
    }, 50);
  });
  const step = (dir: 1 | -1) => {
    const n = untracked(found)?.matches.length ?? 0;
    if (n === 0) return;
    const c = untracked(current);
    goToMatch(c === null ? (dir === 1 ? 0 : n - 1) : (c + dir + n) % n, true);
  };
  // A new query goes to its first match from the block at the top of the view; a reload keeps the one gone to.
  let foundFor: string | null = null;
  effect(() => {
    const f = found();
    const q = props.find?.active();
    untracked(() => {
      if (!f || f.matches.length === 0) {
        foundFor = null;
        revealed = null;
        current.set(null);
        return;
      }
      const key = JSON.stringify(q);
      if (key === foundFor) {
        const c = current();
        current.set(c === null ? null : Math.min(c, f.matches.length - 1));
        return;
      }
      foundFor = key;
      const from = top ? Math.max(0, blockAtLine(blocks(), top.startLine)) : 0;
      goToMatch(firstFrom(f.matches, from, (m) => m.block) ?? 0, false);
    });
  });
  effect(() => {
    const find = props.find;
    if (!find || props.activeFind === false) return;
    return find.attach({
      result: () => {
        const f = found();
        return f ? { count: f.matches.length, current: current(), error: f.error } : null;
      },
      next: () => step(1),
      previous: () => step(-1),
      selectedText: () => untracked(selection)?.text ?? null,
      current: () => null,
      focus: () => selectable?.focus(),
    });
  });

  // A heading asked for: by a link in this file, or in the one that linked here.
  const notice = signal<string | null>(null);
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(noticeTimer));
  const showNotice = (text: string) => {
    clearTimeout(noticeTimer);
    notice.set(text);
    noticeTimer = setTimeout(() => notice.set(null), 3000);
  };

  const goTo = (anchor: string) => {
    const all = untracked(blocks); // the documents follow the blocks as they are now
    if (anchor.startsWith("^")) {
      const id = anchor.slice(1);
      const line = props.text
        .split("\n")
        .findIndex((l) => new RegExp(`(?:^|\\s)\\^${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`).test(l));
      if (line >= 0) {
        headingUntil = Date.now() + 400;
        props.onAnchorLine?.(line);
        list?.scrollToIndex({ index: blockAtLine(all, line), animated: false });
        return;
      }
      showNotice(`No block ^${id} in this file`);
      return;
    }
    const index = (() => {
      const exact = docs.headingIndex(anchor);
      return exact >= 0 ? exact : docs.headingIndex(headingSlug(anchor));
    })();
    if (index < 0) {
      props.onAnchorLine?.(null);
      showNotice(`No heading #${anchor} in this file`);
      return;
    }
    // The history records the heading, not the top of the file it was opened at.
    headingUntil = Date.now() + 400;
    props.onAnchorLine?.(all[index]?.startLine ?? null);
    list?.scrollToIndex({ index, animated: false });
  };

  let anchorN = -1;
  effect(() => {
    const a = props.anchor;
    if (!a || a.n === anchorN) return;
    anchorN = a.n;
    setTimeout(() => goTo(a.anchor), 0);
  });

  // A source line asked for (going back or forward in the history).
  let lineN = -1;
  effect(() => {
    const g = props.goToLine;
    if (!g || g.n === lineN) return;
    lineN = g.n;
    setTimeout(() => {
      const index = blockAtLine(blocks(), Math.max(0, g.line));
      list?.scrollToIndex({ index, animated: false });
    }, 0);
  });

  // The source beside this preview scrolled: the block at its line goes to
  // the top. The scroll is its own, not a reading position.
  let syncN = -1;
  effect(() => {
    const s = props.sync;
    if (!s || s.n === syncN) return;
    syncN = s.n;
    setTimeout(() => {
      headingUntil = Date.now() + 200;
      const index = blockAtLine(blocks(), Math.max(0, s.line));
      synced = [index];
      list?.scrollToIndex({ index, animated: false });
      // Near the end the list stops short of the block asked for.
      void list?.measureScrollPosition().then((p) => {
        if (p && synced[0] === index) synced = [index, p.index];
      });
    }, 0);
  });

  const openLink = async (url: string) => {
    if (url.startsWith(NOTE_SCHEME)) {
      const rest = url.slice(NOTE_SCHEME.length);
      const hash = rest.indexOf("#");
      const path = decodeURIComponent(hash < 0 ? rest : rest.slice(0, hash));
      const anchor = hash < 0 ? null : decodeURIComponent(rest.slice(hash + 1));
      if (path === props.file) {
        if (anchor) goTo(anchor);
        return;
      }
      props.onOpenFile?.(path, anchor);
      return;
    }
    if (url.startsWith(MISSING_SCHEME)) {
      showNotice(`No note named ${decodeURIComponent(url.slice(MISSING_SCHEME.length))}`);
      return;
    }
    if (url.startsWith(TAG_SCHEME)) {
      const tag = url.slice(TAG_SCHEME.length);
      if (props.onOpenTag) props.onOpenTag(tag);
      else showNotice(`Search for #${tag}`);
      return;
    }
    const target = linkTarget(url, props.file, props.root);
    switch (target.kind) {
      case "anchor":
        goTo(target.anchor);
        return;
      case "external":
        try {
          const r = await openUrl(target.url);
          if (!r.opened) showNotice(`Nothing opened ${target.url}`);
        } catch (e) {
          console.warn("openUrl", target.url, e);
          showNotice(`Cannot open ${target.url}`);
        }
        return;
      case "file": {
        const shownPath = (props.root ? relativeTo(props.root, target.path) : null) ?? target.path;
        try {
          const stats = await fs.stat(target.path);
          if (stats.isDirectory()) showNotice(`${shownPath} is a folder`);
          else props.onOpenFile?.(target.path, target.anchor);
        } catch {
          showNotice(`No file ${shownPath} in this folder`);
        }
        return;
      }
      default:
        showNotice(`Links outside the folder are not opened: ${url}`);
    }
  };

  /**
   * One block's text. It is keyed by the highlighter: its `renderCodeBlock` is
   * read when the view is made, so a setting changed after the first frame
   * makes a new one. A top-level table scrolls in `TableScroll`, so its own
   * bar is off; a table nested in another block is boxed (`boxTables`).
   */
  const blockText = (b: () => MdBlock) => (
    <Each of={[highlighter()]}>
      {() => (
        <TextView
          testID={`md-block:${b().startLine}`}
          document={b().kind === "table" ? documentOf(b()) : boxTables(documentOf(b()))}
          renderCustom={customBlock}
          renderCodeBlock={ui.renderCodeBlock}
          classes={CLASSES}
          styles={b().kind === "table" ? tableStyles(docs.document(b()), readingTextStyles()) : readingTextStyles()}
          tableScrollbar={false}
          onLinkPress={(e) => void openLink(e.url)}
          onImagePress={(e) => ui.onImagePress(e.image)}
          onTaskPress={(e) => {
            const line = taskLineOf(b().source, e.index);
            if (line >= 0) props.onTaskToggle?.(b().startLine + line, e.checked);
          }}
        />
      )}
    </Each>
  );

  const startIndex = untracked(() => (props.startLine ? Math.max(0, blockAtLine(blocks(), props.startLine)) : 0));

  return (
    <View class="flex-1 bg-background">
      <If when={stale().length > 0}>
        <StaleBar stale={stale()} onDelete={forms.remove} />
      </If>
      <View
        testID="markdown-view"
        selectable
        focusable
        onFocus={() => setReaderFocus(menuScope, menuRun, true)}
        // A copy still being built is not wanted once the preview is left.
        onBlur={() => {
          dropCopy();
          setReaderFocus(menuScope, menuRun, false);
        }}
        class="flex-1"
        ref={(r) => (selectable = r)}
        // Around the list, so it only observes the wheel.
        // Sideways is a code block's own scroll, which moves no match.
        onWheel={(e) => e.delta.y !== 0 && readerScrolled()}
        onSelectionChange={(e) => {
          trackExtent(e);
          select(e.text ? { text: e.text, anchor: e.anchor, focus: e.focus } : null, e.dragging);
        }}
      >
        <List
          testID="markdown-list"
          ref={(r) => (list = r)}
          scrollbar={themedScrollbar()}
          each={blocks()}
          keyExtractor={(b) => b.key}
          // Only when needed: scrolling to item 0 would hide the header's room above it.
          initialScrollIndex={startIndex > 0 ? startIndex : undefined}
          class="flex-1"
          // Room for the find card while it floats over this view: a match in
          // the first lines must not be under it.
          header={<View class="h-10" style={covered() > 40 ? { height: covered() } : undefined} />}
          footer={<View class="h-16" />}
          scrollEventThrottle={100}
          onScroll={measure}
          onScrollDragStart={readerScrolled}
        >
          {(b, i) => (
            <View class="w-full items-center px-10">
              <View
                ref={(r) => {
                  const column = { view: r, key: () => b().key };
                  columns.add(column);
                  cleanup(() => columns.delete(column));
                }}
                testID="markdown-column"
                class={`w-full ${rowClass(b(), i() === 0)}`}
                style={{ maxWidth: readingColumnWidth() }}
              >
                <If when={caretBlock() === b().key}>
                  <View testID={`md-caret:${b().startLine}`} class="absolute -left-2 -right-2 top-0 bottom-3 rounded-md bg-accent" />
                </If>
                <If
                  when={b().kind === "frontMatter"}
                  else={
                    <If
                      when={mermaidSource(b())}
                      else={
                        // Keyed by the highlighter: its `renderCodeBlock` is read
                        // when the view is made, so a setting changed after the
                        // first frame makes a new one.
                        <If when={b().kind === "table"} else={blockText(b)}>
                          <TableScroll testID={`md-table-scroll:${b().startLine}`}>{blockText(b)}</TableScroll>
                        </If>
                      }
                    >
                      {(source) => <Diagram source={source()} testID={`diagram:${b().startLine}`} found={diagramFound(b())} />}
                    </If>
                  }
                >
                  <Properties
                    source={b().source}
                    vault={vault}
                    file={props.file}
                    onOpenNote={(path, target) => props.onOpenFile?.(path, target)}
                    onOpenTag={(tag) => {
                      if (props.onOpenTag) props.onOpenTag(tag);
                      else showNotice(`Search for #${tag}`);
                    }}
                    onNotice={showNotice}
                  />
                </If>
                <Each of={cards().get(b().key) ?? []}>{(a) => <View class="mt-2">{forms.card(a)}</View>}</Each>
                <If when={draftKey() === b().key}>
                  <View class="mt-2">{forms.draftForm()}</View>
                </If>
                <If when={changed().has(b().key)}>
                  <View
                    testID={`md-changed:${b().startLine}`}
                    class="absolute -left-4 top-0 bottom-4 w-[3px] rounded-full bg-amber-500"
                  />
                </If>
              </View>
            </View>
          )}
        </List>
      </View>
      <If when={!dragging() && draft() === null && editing() === null ? placement() : null}>
        {(p) => (
          <If
            when={p().ok}
            else={
              <View class="absolute right-5 top-2 max-w-96 rounded-md border border-orange-500/40 bg-background px-3 py-1.5 shadow-md">
                <Text testID="selection-unplaced" class="text-(length:--text-xs) leading-[1.3333] text-orange-800 dark:text-orange-300">
                  {(p() as { reason: string }).reason}
                </Text>
              </View>
            }
          >
            <SelectionActions onAction={startDraft} onHover={hoverActions} />
          </If>
        )}
      </If>
      <If when={notice()}>
        {(text) => (
          <View class="absolute bottom-3 left-0 right-0 items-center">
            <Text testID="link-notice" class="rounded-sm bg-muted px-3 py-1 text-(length:--text-xs) leading-[1.3333] text-foreground">
              {text()}
            </Text>
          </View>
        )}
      </If>
    </View>
  );
}
