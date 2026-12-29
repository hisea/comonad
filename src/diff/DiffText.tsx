// The app's own diff view: the old and new texts in `Editor`s, the changed
// lines tinted with the theme's diff tokens and the code colored by giallo
// through `EditorDecoration`s. The diff itself is native (`diffTexts`);
// unchanged lines collapse into separator rows the view draws itself. Unified
// lays the deleted lines above the new text as one block; side by side uses
// two editors, fillers keeping their rows aligned. Both layouts number their
// real lines in a gutter the view draws from a prefix-sum row table (see
// diffLayout.ts), old and new in unified, and never measure a row on scroll.

import { cleanup, colorScheme, computed, effect, type JSX, signal, Text, untracked, View, linkedSignal } from "nsh";
import {
  Button,
  type DiffAnnotation,
  type DiffHunk,
  type DiffLineRange,
  type DiffSide,
  type DiffStats,
  Editor,
  type EditorBlock,
  type EditorDecoration,
  type EditorFoldRange,
  type EditorRef,
} from "nsh/base";
import { Icon } from "../app/Icon";
import { followRemovedRuns } from "./removedRuns";
import { setReaderFocus } from "../editor/target";
import { activeThemeId } from "../app/settings";
import { codeSelectionStyles } from "../app/fonts";
import { themeById } from "../app/theme";
import {
  type HighlightInfo,
  type HighlightRun,
  highlightDecorations,
  highlightRunStyle,
  highlightTextColor,
  highlightTooLarge,
  openHighlight,
  type HighlightSession,
} from "../code/highlight";
import { colorWindow, type LineWindow } from "../code/highlightWindow";
import type { FindQuery } from "../code/find";
import { VimStatusLine } from "../vim/StatusLine";
import { useVim } from "../vim/useVim";
import { lineFate, unifiedReveal } from "./diffAnnotations";
import {
  blockAt,
  buildRowTable,
  type DiffRow,
  type DiffRowTable,
  keptOldLine,
  plainBlock,
  removedRows,
  type RowBlock,
  topLineAt,
  visibleRows,
} from "./diffLayout";
import { type CollapsedRegion, collapsedRegions, type ExpandedGaps } from "./diffRows";
import { type DiffWord, diffTexts, type NativeDiff } from "./nativeDiff";
import { scrollEchoes } from "./scrollEcho";
import { NUL } from "../app/nulChar";

type WordRanges = ReadonlyMap<number, readonly DiffWord[]>;

function wordsBySide(words: readonly DiffWord[]): { old: WordRanges; new: WordRanges } {
  const old = new Map<number, DiffWord[]>();
  const next = new Map<number, DiffWord[]>();
  for (const word of words) {
    const map = word.side === "old" ? old : next;
    const line = map.get(word.line);
    if (line) line.push(word);
    else map.set(word.line, [word]);
  }
  return { old, new: next };
}

const FIRST_LINES: LineWindow = { from: 0, to: 40 };

/**
 * The visible lines' giallo runs of one text. The parse stays in Rust; only
 * the runs of the visible window cross into QuickJS.
 */
function useTextHighlight(source: {
  text: () => string;
  file: () => string;
  lines: () => LineWindow;
  enabled?: () => boolean;
}) {
  // What is highlighted: a change of it drops the last parse.
  const wanted = computed(() => ({
    enabled: source.enabled ? source.enabled() : true,
    text: source.text(),
    file: source.file(),
    syntax: themeById(activeThemeId()).syntax,
  }));
  const runs = linkedSignal((): HighlightRun[] => {
    wanted();
    return [];
  });
  const parse = linkedSignal((): HighlightInfo | null => {
    wanted();
    return null;
  });
  const session = linkedSignal((): HighlightSession | null => {
    wanted();
    return null;
  });
  const tooLarge = linkedSignal(() => wanted().enabled && highlightTooLarge(wanted().text));
  let active: HighlightSession | null = null;
  let generation = 0;
  let slices = 0;

  cleanup(() => {
    generation++;
    active?.finish();
    active = null;
  });

  effect(() => {
    const { enabled, text, file, syntax } = wanted();
    generation++;
    slices++;
    active?.finish();
    active = null;
    if (!enabled || highlightTooLarge(text)) return;
    const mine = generation;
    const timer = setTimeout(() => {
      const next = openHighlight(syntax);
      active = next;
      session.set(next);
      void next
        .begin(file, text)
        .then((info) => {
          if (mine !== generation) {
            next.finish();
            return;
          }
          if (info.skipped) {
            tooLarge.set(true);
            next.finish();
            if (active === next) {
              active = null;
              session.set(null);
            }
            return;
          }
          parse.set(info);
        })
        .catch((e) => console.warn("highlight", e));
    }, 60);
    return () => clearTimeout(timer);
  });

  effect(() => {
    const info = parse();
    const current = session();
    const { from, to } = source.lines();
    if (!info || !current) return;
    const mine = ++slices;
    void current
      .slice(from, to)
      .then((part) => {
        if (mine === slices && session() === current) runs.set(part.runs);
      })
      .catch((e) => console.warn("highlight", e));
  });

  const decorations = computed(() => {
    const info = parse();
    if (!info) return [];
    return highlightDecorations(runs(), info.styles, colorScheme() === "dark");
  });
  const textColor = computed(() => {
    const info = parse();
    return info ? highlightTextColor(info, colorScheme() === "dark") : null;
  });
  return { decorations, textColor, parse, session, tooLarge };
}

/** One styled piece of code. */
interface Span {
  text: string;
  style: Record<string, unknown>;
  word: boolean;
}

/** The runs of `runs` by line, in one pass. */
function runsByLine(runs: readonly HighlightRun[]): HighlightRun[][] {
  const out: HighlightRun[][] = [];
  for (const run of runs) {
    const line = out[run.line];
    if (line) line.push(run);
    else out[run.line] = [run];
  }
  return out;
}

/** `line` split into token spans, the words the change touched marked. */
function lineSpans(
  line: string,
  runs: readonly HighlightRun[],
  styles: readonly HighlightInfo["styles"][number][],
  dark: boolean,
  fallback: Record<string, unknown>,
  words: readonly DiffWord[] | undefined,
): Span[] {
  const base: { start: number; end: number; style: Record<string, unknown> }[] = [];
  let at = 0;
  for (const run of runs) {
    if (run.start > at) base.push({ start: at, end: run.start, style: fallback });
    const token = styles[run.style];
    base.push({ start: run.start, end: run.end, style: token ? highlightRunStyle(token, dark) : fallback });
    at = run.end;
  }
  if (at < line.length) base.push({ start: at, end: line.length, style: fallback });
  if (base.length === 0) base.push({ start: 0, end: line.length, style: fallback });
  // Cut every token span at the word marks' edges, so a word is exactly its own tint.
  const cuts = new Set<number>();
  for (const word of words ?? []) {
    cuts.add(Math.max(0, Math.min(word.start, line.length)));
    cuts.add(Math.max(0, Math.min(word.end, line.length)));
  }
  const out: Span[] = [];
  for (const span of base) {
    const points = [...cuts].filter((p) => p > span.start && p < span.end).sort((a, b) => a - b);
    let from = span.start;
    for (const point of [...points, span.end]) {
      if (point <= from) continue;
      const word = (words ?? []).some((w) => w.start < point && w.end > from);
      out.push({ text: line.slice(from, point), style: span.style, word });
      from = point;
    }
  }
  return out;
}

/** A line range covering `count` lines from `start`, for a row tint. */
function rowRange(
  start: number,
  count: number,
  lines: number,
): { start: { line: number; column: number }; end: { line: number; column: number } } {
  const last = Math.max(start, Math.min(start + count - 1, lines - 1));
  const after = last + 1 < lines;
  return {
    start: { line: start, column: 0 },
    end: { line: after ? last + 1 : last, column: after ? 0 : 1e9 },
  };
}

/** `side`'s line where `line` of that side is, for a spacer block. */
function otherLine(hunks: readonly DiffHunk[], side: DiffSide, line: number): number {
  const fate = lineFate(hunks, side, line);
  if (fate.kind === "kept") return fate.line;
  const h = hunks[fate.hunk];
  return side === "new" ? h.oldStart : h.newStart;
}

/** One removed line in the unified view, with the words the change touched. */
function RemovedLine(props: {
  line: number;
  text: string;
  runs: readonly HighlightRun[];
  info: HighlightInfo | null;
  words: readonly DiffWord[] | undefined;
  dark: boolean;
  selected: boolean;
  lineHeight: number;
  fontFamily: string | null;
  fontSize: number;
  fontFeatures: string;
  onPress: () => void;
  onHover: (y: number) => void;
}) {
  const spans = () => {
    const info = props.info;
    const fallback = info ? { color: highlightTextColor(info, props.dark) } : {};
    return lineSpans(props.text, props.runs, info?.styles ?? [], props.dark, fallback, props.words);
  };
  return (
    <View
      onPress={props.onPress}
      onMouseEnter={(e) => props.onHover(e.pagePosition.y)}
      style={{ height: props.lineHeight }}
      class={`flex-row items-start ${props.selected ? "bg-primary/20" : "bg-diff-removed"}`}
    >
      <Text
        testID={`diff-removed-code:${props.line}`}
        class="font-mono whitespace-nowrap"
        style={{
          fontFamily: props.fontFamily ?? undefined,
          fontSize: props.fontSize,
          lineHeight: props.lineHeight,
          fontFeatureSettings: props.fontFeatures,
        }}
      >
        <Each of={spans()}>
          {(span) => (
            <Text style={span().style} class={span().word ? "bg-diff-removed-strong" : undefined}>
              {span().text}
            </Text>
          )}
        </Each>
      </Text>
    </View>
  );
}

/** The deleted lines of one hunk, above the new text, with their annotations. */
function RemovedHunk(props: {
  hunk: DiffHunk;
  oldLines: readonly string[];
  session: HighlightSession | null;
  info: HighlightInfo | null;
  wordsByLine: WordRanges;
  annotations: readonly DiffAnnotation[];
  selected: DiffLineRange | null;
  annotationHeight: (value: DiffAnnotation) => number;
  renderAnnotation: (value: DiffAnnotation) => JSX.Element;
  lineHeight: number;
  fontFamily: string | null;
  fontSize: number;
  fontFeatures: string;
  onSelect: (line: number) => void;
  onHover: (line: number, y: number) => void;
}) {
  const runs = followRemovedRuns(
    () => props.session,
    () => props.info,
    () => props.hunk.oldStart,
    () => props.hunk.oldStart + props.hunk.oldLines - 1,
  );
  const dark = colorScheme() === "dark";
  const byLine = computed(() => runsByLine(runs()));
  const annotationsByLine = computed(() => {
    const out = new Map<number, DiffAnnotation[]>();
    for (const a of props.annotations) {
      const line = out.get(a.line);
      if (line) line.push(a);
      else out.set(a.line, [a]);
    }
    return out;
  });
  const rows = computed(() => {
    const out: { line: number; text: string; runs: HighlightRun[]; annotations: DiffAnnotation[] }[] = [];
    for (let i = 0; i < props.hunk.oldLines; i++) {
      const line = props.hunk.oldStart + i;
      out.push({
        line,
        text: props.oldLines[line] ?? "",
        runs: byLine()[line] ?? [],
        annotations: annotationsByLine().get(line) ?? [],
      });
    }
    return out;
  });
  return (
    <View class="flex-col">
      <Each of={rows()}>
        {(row) => (
          <>
            <RemovedLine
              line={row().line}
              text={row().text}
              runs={row().runs}
              info={props.info}
              words={props.wordsByLine.get(row().line)}
              dark={dark}
              selected={
                props.selected !== null &&
                props.selected.side === "old" &&
                Math.min(props.selected.start, props.selected.end) <= row().line &&
                row().line <= Math.max(props.selected.start, props.selected.end)
              }
              lineHeight={props.lineHeight}
              fontFamily={props.fontFamily}
              fontSize={props.fontSize}
              fontFeatures={props.fontFeatures}
              onPress={() => props.onSelect(row().line)}
              onHover={(y) => props.onHover(row().line, y)}
            />
            <Each of={row().annotations}>
              {(annotation) => (
                <View style={{ height: props.annotationHeight(annotation()) }}>{props.renderAnnotation(annotation())}</View>
              )}
            </Each>
          </>
        )}
      </Each>
    </View>
  );
}

/** One side of the diff: an editor with its highlight, folds, blocks and line selection. */
function DiffTextEditor(props: {
  file: string;
  text: string;
  side: DiffSide;
  fontFamily: string | null;
  fontSize: number;
  lineHeight: number;
  fontFeatures: string;
  decorations: () => EditorDecoration[];
  folds: () => EditorFoldRange[];
  blocks: () => EditorBlock[];
  renderBlock: (block: EditorBlock) => JSX.Element;
  contentPaddingLeft: number;
  onEditor: (editor: EditorRef) => void;
  onPress: (side: DiffSide, line: number) => void;
  onHover: (side: DiffSide, line: number, y: number) => void;
  onTopLine: (line: number) => void;
  onScroll?: (event: {
    offset: { x: number; y: number };
    contentSize: { width: number; height: number };
    size: { width: number; height: number };
  }) => void;
  testID: string;
  /** The window whose vim keys this editor takes, when it can. */
  vimScope?: string;
}) {
  // The lines in view, for vim.
  const top = signal(0);
  const bottom = signal(80);
  const colors = colorWindow(() => editor?.visibleRange());
  const highlight = useTextHighlight({ text: () => props.text, file: () => props.file, lines: colors.lines });
  let editor: EditorRef | undefined;
  // The Edit menu's Copy and Select All while this editor has the keyboard.
  const menuScope = untracked(() => props.vimScope ?? "main");
  const run = (command: "copy" | "selectAll") => editor?.run(command);
  cleanup(() => setReaderFocus(menuScope, run, false));
  let timer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(timer));

  effect(() => {
    const folds = props.folds();
    const at = editor;
    if (!at) return;
    const later = setTimeout(() => at.setFolds(folds), 0);
    return () => clearTimeout(later);
  });
  // A new text may replace the folds the editor kept: they are ours, set again.
  effect(() => {
    props.text;
    const at = editor;
    if (!at) return;
    const later = setTimeout(() => at.setFolds(props.folds()), 0);
    return () => clearTimeout(later);
  });

  // Vim in a diff: motions, search and yank; the text is read-only.
  const vimSearch = signal<FindQuery | null>(null);
  const vim = useVim({
    scope: untracked(() => props.vimScope ?? ""),
    get file() {
      return untracked(() => props.file);
    },
    text: () => untracked(() => props.text).replace(/\r\n/g, "\n"),
    editable: () => false,
    unlock: async () => "This view is read-only",
    show: () => {},
    history: null,
    tracksJumps: false,
    visibleLines: () => ({ top: untracked(top), bottom: untracked(bottom) }),
    lineHeight: () => untracked(() => props.lineHeight),
    highlight: (query) => vimSearch.set(query),
    findQuery: () => null,
    definition: () => {},
    textObject: async () => null,
  });
  effect(() => {
    props.text;
    untracked(() => vim.controller()?.replaced());
  });
  const search = () => {
    const q = vimSearch();
    return q ? { query: q.text, caseSensitive: q.caseSensitive, wholeWord: q.wholeWord, regex: q.regex, inSelection: false } : null;
  };

  const decorations = computed(() => [...highlight.decorations(), ...props.decorations(), ...vim.cursor()]);

  return (
    <View class="flex-1">
      <Editor
        testID={props.testID}
        ref={(at) => {
          editor = at;
          props.onEditor(at);
          if (props.vimScope !== undefined) vim.attach(at);
        }}
        search={search()}
        onFocus={() => {
          setReaderFocus(menuScope, run, true);
          vim.focus(true);
        }}
        onBlur={() => {
          setReaderFocus(menuScope, run, false);
          vim.focus(false);
        }}
        onSelectionChange={() => untracked(() => vim.controller()?.selectionChanged())}
        class="flex-1"
        value={props.text}
        language={props.file}
        highlighting={highlight.tooLarge()}
        readOnly
        lineNumbers={false}
        softWrap={false}
        fontFamily={props.fontFamily}
        fontSize={props.fontSize}
        lineHeight={props.lineHeight}
        styles={{
          ...codeSelectionStyles(),
          // The folds only hide unchanged lines, and the view draws its own
          // separators and numbers: the editor's markers would cover them.
          gutter: { width: 0, paddingLeft: 0, paddingRight: 0, overflow: "hidden" },
          foldMarker: { color: "transparent" },
          content: {
            paddingLeft: props.contentPaddingLeft,
            fontFeatureSettings: props.fontFeatures,
            ...(highlight.textColor() ? { color: highlight.textColor()! } : {}),
          },
          line: { fontFeatureSettings: props.fontFeatures },
        }}
        decorations={decorations()}
        blocks={props.blocks()}
        renderBlock={props.renderBlock}
        onTextPress={(e) => props.onPress(props.side, e.position.line)}
        onLineNumberPress={(e) => props.onPress(props.side, e.line)}
        onHover={(e) => props.onHover(props.side, e.position.line, e.pageBounds.origin.y + e.pageBounds.size.height / 2)}
        onScroll={(e) => {
          props.onScroll?.(e);
          // The colors keep ahead of a scroll; the rest waits for it to pause.
          colors.moved(e.offset.y, props.lineHeight);
          clearTimeout(timer);
          timer = setTimeout(() => {
            const at = editor;
            if (!at) return;
            void at
              .visibleRange()
              .then((range) => {
                top.set(range.start.line);
                bottom.set(range.end.line);
                colors.seen(range.start.line, range.end.line);
                props.onTopLine(range.start.line);
              })
              .catch(() => {});
          }, 40);
        }}
      />
      <If when={vim.status()}>{(status) => <VimStatusLine status={status()} />}</If>
    </View>
  );
}

/** The wrapper the view measures its content's origin through, exposed for its test's spies. */
export interface DiffMeasureWrapper {
  measure(): Promise<{
    pagePosition: { x: number; y: number };
    bounds: { size: { width: number; height: number } };
  } | null>;
}

/** What the app's diff view offers its pane. */
export interface DiffTextRef {
  readonly node: { focus(): void };
  hunks(): Promise<DiffHunk[]>;
  goToHunk(index: number): void;
  expand(gap: number): void;
  setSelectedLines(range?: DiffLineRange | null): void;
  currentHunk(): Promise<number | null>;
  revealLine(side: DiffSide, line: number): void;
}

/** How wide the drawn gutter is: one number column, or old and new in unified. */
interface GutterGeometry {
  edge: number;
  column: number;
  oldRight: number;
  newRight: number;
  unifiedWidth: number;
  singleWidth: number;
}

/** One number the gutter draws. */
interface GutterNumber {
  key: string;
  testID: string;
  label: string;
  number: number;
  left: number;
  top: number;
  width: number;
}

/**
 * The drawn numbers of one side, virtualized from its row table: only the rows
 * near the viewport are made, and the whole column moves by the scroll offset
 * on the frame the scroll reports. Nothing here measures.
 */
function DiffGutter(props: {
  rows: () => DiffRowTable;
  scroll: () => number;
  viewport: () => number;
  origin: () => number;
  geometry: () => GutterGeometry;
  columns: "both" | "single";
  /** The column's full width, up to where the code starts. */
  width: number;
  /** Whether a row's line was added or removed: what tints it here. */
  changed: (row: DiffRow) => "added" | "removed" | null;
  /** Draws the "+" / "−" column (unified). */
  signs?: boolean;
  lineHeight: number;
  fontFamily: string | null;
  fontSize: number;
  fontFeatures: string;
}) {
  // The numbers' window follows in buckets, after the scroll handler has
  // moved the container: a scroll event usually changes one top, not a number.
  // The window is made in a microtask, after the event: building the newly
  // visible numbers never rides the scroll handler's synchronous work.
  const bucket = Math.max(props.lineHeight * 4, 80);
  const windowStart = signal(0);
  const wantedWindow = computed(() => {
    const top = Math.max(0, props.scroll() - props.lineHeight * 2);
    return Math.floor(top / bucket) * bucket;
  });
  let pendingWindow = false;
  effect(() => {
    if (wantedWindow() === windowStart() || pendingWindow) return;
    pendingWindow = true;
    queueMicrotask(() => {
      pendingWindow = false;
      const at = wantedWindow();
      if (at !== windowStart()) windowStart.set(at);
    });
  });
  const cells = computed<GutterNumber[]>(() => {
    const g = props.geometry();
    const table = props.rows();
    const top = windowStart();
    const visible = visibleRows(table, top, top + props.viewport() + bucket + props.lineHeight * 2);
    const out: GutterNumber[] = [];
    for (const row of visible) {
      if (row.kind === "separator") continue;
      if (row.oldNumber !== null) {
        out.push({
          key: `old:${row.removed ? "removed:" : ""}${row.line}`,
          testID: `diff-number:${row.removed ? "removed:" : ""}old:${row.line}`,
          label: `Old line ${row.oldNumber}`,
          number: row.oldNumber,
          left: g.edge,
          top: row.top,
          width: g.column,
        });
      }
      if (row.newNumber !== null) {
        out.push({
          key: `new:${row.line}`,
          testID: `diff-number:new:${row.line}`,
          label: `New line ${row.newNumber}`,
          number: row.newNumber,
          left: props.columns === "both" ? g.edge + g.column : g.edge,
          top: row.top,
          width: g.column,
        });
      }
    }
    return out;
  });
  const tinted = computed(() => {
    const table = props.rows();
    const top = windowStart();
    const out: { key: string; top: number; kind: "added" | "removed" }[] = [];
    for (const row of visibleRows(table, top, top + props.viewport() + bucket + props.lineHeight * 2)) {
      const kind = props.changed(row);
      if (kind) out.push({ key: `${kind}:${row.side}:${row.line}`, top: row.top, kind });
    }
    return out;
  });
  return (
    <View class="absolute inset-0 overflow-hidden" style={{ pointerEvents: "none" }}>
      {/* Opaque: code scrolled sideways goes under the column, not under the numbers. */}
      <View class="absolute bottom-0 left-0 top-0 bg-background" style={{ width: props.width }} />
      <View
        class="absolute left-0 right-0"
        style={{ top: props.origin() - props.scroll(), height: props.rows().height }}
      >
        <Each of={tinted()} key={(r) => r.key}>
          {(r) => (
            <View
              class={`absolute left-0 ${r().kind === "added" ? "bg-diff-added" : "bg-diff-removed"}`}
              style={{ top: r().top, width: props.width, height: props.lineHeight }}
            >
              <If when={props.signs}>
                <Text
                  class="absolute text-muted-foreground"
                  style={{
                    left: props.width - 16,
                    fontFamily: props.fontFamily ?? undefined,
                    fontSize: props.fontSize,
                    lineHeight: props.lineHeight,
                  }}
                >
                  {r().kind === "added" ? "+" : "−"}
                </Text>
              </If>
            </View>
          )}
        </Each>
        {/* Kept by key: a bucket's scroll makes only the numbers that came into view. */}
        <Each of={cells()} key={(n) => n.key}>
          {(n) => (
            <View
              class="absolute"
              style={{
                left: n().left,
                top: n().top,
                width: n().width,
                height: props.lineHeight,
              }}
            >
              <Text
                testID={n().testID}
                accessibilityLabel={n().label}
                class="w-full pr-2 text-right tabular-nums text-muted-foreground"
                style={{
                  fontFamily: props.fontFamily ?? undefined,
                  fontSize: props.fontSize,
                  lineHeight: props.lineHeight,
                  fontFeatureSettings: props.fontFeatures,
                }}
              >
                {String(n().number)}
              </Text>
            </View>
          )}
        </Each>
      </View>
    </View>
  );
}

/** The fewest unchanged lines a separator row hides. */
const MIN_COLLAPSED = 4;

/** A separator row's text: how many unchanged lines it hides. */
function separatorText(region: CollapsedRegion): string {
  return `${region.count} unchanged ${region.count === 1 ? "line" : "lines"}`;
}

/**
 * The collapsed regions, virtualized from the new side's row table and drawn
 * full width over the row that carries them.
 */
function DiffSeparators(props: {
  rows: () => DiffRowTable;
  scroll: () => number;
  viewport: () => number;
  origin: () => number;
  lineHeight: number;
  onExpand: (gap: number, direction: "up" | "down" | "all") => void;
}) {
  const bucket = Math.max(props.lineHeight * 4, 80);
  const windowStart = signal(0);
  const wantedWindow = computed(() => {
    const top = Math.max(0, props.scroll() - props.lineHeight * 2);
    return Math.floor(top / bucket) * bucket;
  });
  let pendingWindow = false;
  effect(() => {
    if (wantedWindow() === windowStart() || pendingWindow) return;
    pendingWindow = true;
    queueMicrotask(() => {
      pendingWindow = false;
      const at = wantedWindow();
      if (at !== windowStart()) windowStart.set(at);
    });
  });
  const shown = computed(() => {
    const table = props.rows();
    const top = windowStart();
    return visibleRows(table, top, top + props.viewport() + bucket + props.lineHeight * 2).filter(
      (row): row is DiffRow & { region: CollapsedRegion } => row.kind === "separator" && row.region !== undefined,
    );
  });
  return (
    <View class="absolute inset-0 overflow-hidden" style={{ pointerEvents: "none" }}>
      <View
        class="absolute left-0 right-0"
        style={{ top: props.origin() - props.scroll(), height: props.rows().height }}
      >
        <Each of={shown()}>
          {(s) => (
            <View
              testID={`diff-separator:${s().region.gap}`}
              class="absolute left-0 right-0 flex-row items-center gap-2 border-y border-border bg-muted px-3"
              style={{ top: s().top, height: props.lineHeight }}
            >
              <Icon name="chevrons-up-down" size={12} class="flex-none" />
              <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{separatorText(s().region)}</Text>
              <View class="flex-1" />
              <View class="flex-row items-center gap-1" style={{ pointerEvents: "auto" }}>
                <Button
                  testID={`diff-expand-up:${s().region.gap}`}
                  accessibilityLabel="Expand up 20 lines"
                  onPress={() => props.onExpand(s().region.gap, "up")}
                  class="rounded-sm px-1.5 hover:bg-accent"
                >
                  <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">Show 20 above</Text>
                </Button>
                <Button
                  testID={`diff-expand-down:${s().region.gap}`}
                  accessibilityLabel="Expand down 20 lines"
                  onPress={() => props.onExpand(s().region.gap, "down")}
                  class="rounded-sm px-1.5 hover:bg-accent"
                >
                  <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">Show 20 below</Text>
                </Button>
                <Button
                  testID={`diff-expand-all:${s().region.gap}`}
                  accessibilityLabel="Expand all unchanged lines"
                  onPress={() => props.onExpand(s().region.gap, "all")}
                  class="rounded-sm px-1.5 hover:bg-accent"
                >
                  <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">Show all</Text>
                </Button>
              </View>
            </View>
          )}
        </Each>
      </View>
    </View>
  );
}

/** The app's diff view. */
export function DiffText(props: {
  /** The window whose vim keys the diff's editors take. */
  vimScope?: string;
  testID?: string;
  oldValue: string;
  newValue: string;
  path: string;
  layout: "unified" | "split";
  fontFamily: string | null;
  fontSize: number;
  lineHeight: number;
  fontFeatures: string;
  annotations: DiffAnnotation[];
  annotationHeight: (value: DiffAnnotation) => number;
  renderAnnotation: (value: DiffAnnotation) => JSX.Element;
  renderAddAnnotation?: (value: DiffLineRange) => JSX.Element;
  onStatsChange?: (stats: DiffStats) => void;
  onLineSelectionChange?: (range: DiffLineRange | null) => void;
  onScroll?: (event: {
    offset: { x: number; y: number };
    contentSize: { width: number; height: number };
    size: { width: number; height: number };
  }) => void;
  onRef?: (ref: DiffTextRef) => void;
  /** Every scroll handler call's synchronous cost, for its test: the last call and the worst so far. */
  onScrollWork?: (work: { calls: number; lastMs: number; maxMs: number }) => void;
  /** The handles the view measures through, for its test to spy on before scrolling. */
  onMeasureHandles?: (handles: {
    editor: (side: DiffSide) => EditorRef | undefined;
    wrapper: DiffMeasureWrapper | undefined;
  }) => void;
}) {
  // The two texts as one key: new ones drop what was said of the last.
  const textsKey = computed(() => `${props.oldValue}${NUL}${props.newValue}`);
  const result = linkedSignal((): NativeDiff | null => {
    textsKey();
    return null;
  });
  const scrollWork = { calls: 0, lastMs: 0, maxMs: 0 };
  const reportScrollWork = () => props.onScrollWork?.({ ...scrollWork });
  const expanded = linkedSignal((): ExpandedGaps => {
    textsKey();
    return new Map();
  });
  const selected = linkedSignal((): DiffLineRange | null => {
    textsKey();
    return null;
  });
  const hovered = signal<{ side: DiffSide; line: number; y: number } | null>(null);
  const wrapperTop = signal(0);
  const scrollUnified = signal(0);
  const scrollOld = signal(0);
  const scrollNew = signal(0);
  const viewport = signal(0);
  const origin = signal({ unified: 0, old: 0, new: 0 });
  const editorReady = signal(0);
  const wrapperReady = signal(0);
  let wrapper: DiffMeasureWrapper | undefined;
  const topLine = signal(0);
  let pending: Promise<NativeDiff> | null = null;
  let currentKey = "";
  // The change last gone to by key or button, until the reader scrolls.
  let gone: number | null = null;
  let ignoreScrollUntil = 0;

  let oldEditor: EditorRef | undefined;
  let newEditor: EditorRef | undefined;
  const oldLines = computed(() => props.oldValue.split("\n"));
  const newLines = computed(() => props.newValue.split("\n"));
  // One number column's room: its digits in the code font, a quiet gap after
  // them, and a small edge before them. Old and new share a width in unified.
  const gutterGeometry = computed<GutterGeometry>(() => {
    const digits = String(Math.max(1, result()?.oldLines ?? 1, result()?.newLines ?? 1)).length;
    const edge = 4;
    const column = Math.max(24, Math.ceil(props.fontSize * 0.62 * Math.max(2, digits)) + 12);
    const oldRight = edge + column;
    const newRight = oldRight + column;
    return { edge, column, oldRight, newRight, unifiedWidth: newRight + 24, singleWidth: oldRight + 10 };
  });
  /** Whether the line of `side` is in a change. Hunks are in order: searched by halves. */
  const inHunk = (side: DiffSide, line: number): boolean => {
    const hunks = result()?.hunks ?? [];
    let low = 0;
    let high = hunks.length - 1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      const h = hunks[mid];
      const start = side === "new" ? h.newStart : h.oldStart;
      const count = side === "new" ? h.newLines : h.oldLines;
      if (line < start) high = mid - 1;
      else if (line >= start + count) low = mid + 1;
      else return true;
    }
    return false;
  };
  const changedRow = (row: DiffRow): "added" | "removed" | null => {
    if (row.kind === "separator") return null;
    if (row.removed) return "removed";
    if (!inHunk(row.side, row.line)) return null;
    return row.side === "new" ? "added" : "removed";
  };
  effect(() => {
    if (!hovered()) return;
    const at = wrapper;
    if (!at) return;
    void at.measure().then((m) => {
      if (m) wrapperTop.set(m.pagePosition.y);
    });
  });

  effect(() => {
    const oldText = props.oldValue;
    const newText = props.newValue;
    const key = textsKey();
    if (key === currentKey) return;
    currentKey = key;
    gone = null;
    const work = diffTexts(oldText, newText);
    pending = work;
    void work
      .then((next) => {
        if (key !== currentKey) return;
        result.set(next);
        pending = null;
        props.onStatsChange?.({ hunks: next.hunks.length, added: next.added, deleted: next.deleted });
      })
      .catch((e) => console.warn("diff", e));
  });

  const oldHighlight = useTextHighlight({
    text: () => props.oldValue,
    file: () => props.path,
    // Only its parse is used: each removed block asks for its own lines.
    lines: () => FIRST_LINES,
    enabled: () => props.layout === "unified",
  });
  const words = computed(() => wordsBySide(result()?.words ?? []));

  const collapsedFor = (side: DiffSide): CollapsedRegion[] => {
    const r = result();
    if (!r || (props.layout === "unified" && side === "old")) return [];
    const lines = side === "old" ? r.oldLines : r.newLines;
    // A gap of two or three lines stays open: a separator row would hide
    // more than it saves.
    return collapsedRegions(r.hunks, side, lines, expanded()).filter((region) => region.count >= MIN_COLLAPSED);
  };

  const foldsFor = (side: DiffSide): EditorFoldRange[] =>
    collapsedFor(side)
      .filter((region) => region.end > region.start)
      .map((region) => ({ startLine: region.start, endLine: region.end }));

  const diffDecorations = (side: DiffSide): EditorDecoration[] => {
    const r = result();
    if (!r) return [];
    const lines = side === "old" ? r.oldLines : r.newLines;
    const out: EditorDecoration[] = [];
    const added = side === "new";
    for (const h of r.hunks) {
      const start = side === "old" ? h.oldStart : h.newStart;
      const count = side === "old" ? h.oldLines : h.newLines;
      if (count === 0) continue;
      out.push({
        range: rowRange(start, count, lines),
        lineClass: added ? "bg-diff-added" : "bg-diff-removed",
        lineStyle: { pointerEvents: "none" },
      });
    }
    const s = selected();
    if (s && s.side === side) {
      const first = Math.min(s.start, s.end);
      out.push({
        range: rowRange(first, Math.max(s.start, s.end) - first + 1, lines),
        lineClass: "bg-primary/20",
        lineStyle: { pointerEvents: "none" },
      });
    }
    for (const word of r.words) {
      if (word.side !== side) continue;
      out.push({
        range: { start: { line: word.line, column: word.start }, end: { line: word.line, column: word.end } },
        class: added ? "bg-diff-added-strong" : "bg-diff-removed-strong",
      });
    }
    return out;
  };

  const annotationBlock = (a: DiffAnnotation): EditorBlock => ({
    id: a.id,
    line: Math.max(0, a.line),
    height: props.annotationHeight(a),
  });

  const spacer = (id: string, line: number, height: number): EditorBlock => ({ id, line: Math.max(0, line), height });

  const newBlocks = computed(() => {
    const r = result();
    if (!r) return [];
    const out: EditorBlock[] = [];
    if (props.layout === "split") {
      for (const h of r.hunks) {
        if (h.oldLines <= h.newLines) continue;
        out.push({
          id: `filler:new:${h.index}`,
          height: (h.oldLines - h.newLines) * props.lineHeight,
          ...blockAt(h.newStart, r.newLines),
        });
      }
      for (const a of props.annotations) {
        if (a.side === "new") out.push(annotationBlock(a));
        else out.push(spacer(`spacer:new:${a.id}`, otherLine(r.hunks, "old", a.line), props.annotationHeight(a)));
      }
    } else {
      for (const a of props.annotations) if (a.side === "new") out.push(annotationBlock(a));
      for (const h of r.hunks) {
        if (h.oldLines === 0) continue;
        const inside = props.annotations.filter((a) => a.side === "old" && a.line >= h.oldStart && a.line < h.oldStart + h.oldLines);
        out.push({
          id: `removed:${h.index}`,
          height: h.oldLines * props.lineHeight + inside.reduce((n, a) => n + props.annotationHeight(a), 0),
          ...blockAt(h.newStart, r.newLines),
        });
      }
    }
    return out;
  });

  const oldBlocks = computed(() => {
    const r = result();
    if (!r || props.layout !== "split") return [];
    const out: EditorBlock[] = [];
    for (const h of r.hunks) {
      if (h.newLines <= h.oldLines) continue;
      out.push({
        id: `filler:old:${h.index}`,
        height: (h.newLines - h.oldLines) * props.lineHeight,
        ...blockAt(h.oldStart, r.oldLines),
      });
    }
    for (const a of props.annotations) {
      if (a.side === "old") out.push(annotationBlock(a));
      else out.push(spacer(`spacer:old:${a.id}`, otherLine(r.hunks, "new", a.line), props.annotationHeight(a)));
    }
    return out;
  });

  const splitTable = (side: DiffSide): DiffRowTable => {
    const r = result();
    if (!r) return { rows: [], height: 0, nextText: [], lastText: -1 };
    const lines = side === "old" ? r.oldLines : r.newLines;
    const blocks = (side === "old" ? oldBlocks() : newBlocks()).map(plainBlock);
    return buildRowTable({
      side,
      lines,
      empty: (side === "old" ? props.oldValue : props.newValue) === "",
      folds: foldsFor(side),
      regions: collapsedFor(side),
      blocks,
      lineHeight: props.lineHeight,
      numbers: (line) =>
        side === "old"
          ? { oldNumber: line + 1, newNumber: null }
          : { oldNumber: null, newNumber: line + 1 },
    });
  };

  const unifiedTable = computed<DiffRowTable>(() => {
    const r = result();
    if (!r) return { rows: [], height: 0, nextText: [], lastText: -1 };
    const blocks: RowBlock[] = [];
    for (const a of props.annotations) {
      if (a.side === "new") blocks.push({ line: a.line, placement: "below", height: props.annotationHeight(a) });
    }
    for (const h of r.hunks) {
      if (h.oldLines === 0) continue;
      blocks.push(removedRows(h, props.annotations, props.annotationHeight, props.lineHeight, r.newLines));
    }
    return buildRowTable({
      side: "new",
      lines: r.newLines,
      empty: props.newValue === "",
      folds: foldsFor("new"),
      regions: collapsedFor("new"),
      blocks,
      lineHeight: props.lineHeight,
      numbers: (line) => {
        const old = keptOldLine(r.hunks, line);
        return { oldNumber: old === null ? null : old + 1, newNumber: line + 1 };
      },
    });
  });

  const oldTable = computed<DiffRowTable>(() =>
    props.layout === "split" ? splitTable("old") : { rows: [], height: 0, nextText: [], lastText: -1 },
  );
  const newTable = computed<DiffRowTable>(() =>
    props.layout === "split" ? splitTable("new") : unifiedTable(),
  );

  // The content's top in the wrapper: the first line's box minus its row in
  // the table. It is measured once per diff, layout or font, never on scroll.
  let originWork = 0;
  const measureOrigin = async (
    at: EditorRef | undefined,
    table: DiffRowTable,
    key: "unified" | "old" | "new",
    work: number,
    tries = 0,
  ) => {
    const w = wrapper;
    if (!at || !w || table.rows.length === 0) return;
    const row = table.rows.find((r) => r.kind !== "removed" && r.line === 0);
    if (!row) return;
    try {
      const before = await at.scrollOffset();
      const [wm, boxes] = await Promise.all([
        w.measure(),
        at.rangeBounds({ start: { line: 0, column: 0 }, end: { line: 0, column: 0 } }),
      ]);
      const after = await at.scrollOffset();
      if (work !== originWork || !wm || !boxes[0]) return;
      // A row measured while the view moved is no anchor: look again once it rests.
      if (Math.abs(before.y - after.y) > 0.5) {
        if (tries < 3) setTimeout(() => void measureOrigin(at, table, key, work, tries + 1), 80);
        return;
      }
      const top = boxes[0].pageBounds.origin.y - wm.pagePosition.y + after.y - row.top;
      origin.set({ ...origin(), [key]: top });
    } catch (e) {
      console.warn("diff gutter", e);
    }
  };

  effect(() => {
    result();
    editorReady();
    props.layout;
    props.fontSize;
    props.lineHeight;
    props.fontFamily;
    // An annotation's block moves the first text line, and the numbers with it:
    // read the block tables so adding, editing or removing one measures again.
    newBlocks();
    oldBlocks();
    const work = ++originWork;
    const timer = setTimeout(() => {
      if (work !== originWork) return;
      const split = props.layout === "split";
      const next = untracked(() => (split ? newTable() : unifiedTable()));
      if (split) {
        const old = untracked(() => oldTable());
        void measureOrigin(oldEditor, old, "old", work);
        void measureOrigin(newEditor, next, "new", work);
      } else {
        void measureOrigin(newEditor, next, "unified", work);
      }
    }, 30);
    return () => clearTimeout(timer);
  });

  const expandGap = (gap: number, direction: "up" | "down" | "all") => {
    const next = new Map(expanded());
    const now = next.get(gap) ?? { up: 0, down: 0 };
    if (direction === "all") next.set(gap, { up: Infinity, down: Infinity });
    else next.set(gap, { ...now, [direction]: (now[direction] ?? 0) + 20 });
    expanded.set(next);
  };

  const selectLine = (side: DiffSide, line: number) => {
    const range = { side, start: line, end: line };
    selected.set(range);
    props.onLineSelectionChange?.(range);
  };

  const renderBlock = (block: EditorBlock): JSX.Element => {
    // Shaded where this side has no line for the other's, as the DiffSplit mock is.
    if (block.id.startsWith("filler:")) return <View class="bg-muted" style={{ height: block.height }} />;
    if (block.id.startsWith("spacer:")) return <View />;
    if (block.id.startsWith("removed:")) {
      const index = Number(block.id.slice("removed:".length));
      const h = result()?.hunks[index];
      if (!h) return <View />;
      return (
        <RemovedHunk
          hunk={h}
          oldLines={oldLines()}
          session={oldHighlight.session()}
          info={oldHighlight.parse()}
          wordsByLine={words().old}
          annotations={props.annotations.filter((a) => a.side === "old" && a.line >= h.oldStart && a.line < h.oldStart + h.oldLines)}
          selected={selected()}
          annotationHeight={props.annotationHeight}
          renderAnnotation={props.renderAnnotation}
          lineHeight={props.lineHeight}
          fontFamily={props.fontFamily}
          fontSize={props.fontSize}
          fontFeatures={props.fontFeatures}
          onSelect={(line) => selectLine("old", line)}
          onHover={(line, y) => hovered.set({ side: "old", line, y })}
        />
      );
    }
    const a = props.annotations.find((x) => x.id === block.id);
    if (!a) return <View />;
    return <View style={{ height: block.height }}>{props.renderAnnotation(a)}</View>;
  };

  // A revealed line may be inside a collapsed gap: show that gap, so the
  // rows and the editor's own unfold agree without a measurement.
  const expandHidden = (at: DiffSide, line: number) => {
    const region = collapsedFor(at).find((r) => line >= r.start && line <= r.end);
    if (!region) return;
    const next = new Map(expanded());
    next.set(region.gap, { up: Infinity, down: Infinity });
    expanded.set(next);
  };

  const reveal = (side: DiffSide, line: number) => {
    const r = result();
    if (!r) return;
    if (props.layout === "unified") {
      const at = unifiedReveal(r.hunks, side, line);
      selected.set(at.selected);
      expandHidden("new", at.line);
      newEditor?.revealPosition({ line: Math.max(0, at.line), column: 0 }, true);
      return;
    }
    const other = otherLine(r.hunks, side, line);
    expandHidden(side, line);
    expandHidden(side === "old" ? "new" : "old", other);
    if (side === "old") {
      oldEditor?.revealPosition({ line, column: 0 }, true);
      newEditor?.revealPosition({ line: other, column: 0 }, true);
    } else {
      newEditor?.revealPosition({ line, column: 0 }, true);
      oldEditor?.revealPosition({ line: other, column: 0 }, true);
    }
  };

  const noteTop = (line: number) => {
    if (topLine() !== line) topLine.set(line);
    if (Date.now() > ignoreScrollUntil) gone = null;
  };

  const currentHunk = (): number | null => {
    const r = result();
    const hunks = r?.hunks ?? [];
    if (hunks.length === 0) return null;
    if (gone !== null) return Math.min(gone, hunks.length - 1);
    const top = topLine();
    for (const h of hunks) {
      if (top >= h.newStart && top < h.newStart + h.newLines) return h.index;
      if (h.newLines === 0 && top === h.newStart) return h.index;
    }
    const next = hunks.find((h) => h.newStart > top);
    if (next) return next.index;
    return hunks[hunks.length - 1].index;
  };

  const ref: DiffTextRef = {
    node: { focus: () => newEditor?.focus() },
    hunks: async () => ((pending ? await pending : result())?.hunks ?? []),
    goToHunk(index) {
      const r = result();
      const h = r?.hunks[index];
      if (!r || !h) return;
      if (props.layout === "unified") newEditor?.scrollToLine(Math.max(0, h.newStart));
      else {
        oldEditor?.scrollToLine(Math.max(0, h.oldStart));
        newEditor?.scrollToLine(Math.max(0, h.newStart));
      }
      topLine.set(h.newStart);
      gone = index;
      ignoreScrollUntil = Date.now() + 100;
    },
    expand(gap) {
      expandGap(gap, "all");
    },
    setSelectedLines(range) {
      selected.set(range ?? null);
    },
    currentHunk: () => Promise.resolve(currentHunk()),
    revealLine: reveal,
  };
  props.onRef?.(ref);

  // A side-by-side scroll moves the other side to the same row. The editor
  // the move came from reports that offset too; it is recognized by the
  // offsets asked of it and not taken as the reader scrolling that side.
  const echoes = scrollEchoes<DiffSide>();
  const syncScroll = (from: DiffSide, y: number) => {
    const offset = Math.max(0, y);
    if (echoes.echoed(from, offset) || !echoes.leads(from, performance.now())) return;
    const target = from === "old" ? "new" : "old";
    // Already there, or already asked to go there: no report would come back.
    if ((target === "old" ? scrollOld() : scrollNew()) === offset) return;
    if (target === "old") scrollOld.set(offset);
    else scrollNew.set(offset);
    const editor = target === "old" ? oldEditor : newEditor;
    if (!editor) return;
    echoes.asked(target, offset);
    editor.setScrollOffset({ x: 0, y: offset });
  };

  // Every scroll event's synchronous work: move the gutter's signals and the
  // other side, never measure. Only the visible rows are made, from the table.
  const scrolled = (side: "unified" | DiffSide, e: Parameters<NonNullable<typeof props.onScroll>>[0]) => {
    const started = performance.now();
    // Reported also as an effect moves an editor, inside that run.
    untracked(() => {
      if (viewport() !== e.size.height) viewport.set(e.size.height);
      if (side === "unified") {
        if (scrollUnified() !== e.offset.y) scrollUnified.set(e.offset.y);
      } else if (side === "old") {
        if (scrollOld() !== e.offset.y) scrollOld.set(e.offset.y);
      } else if (scrollNew() !== e.offset.y) {
        scrollNew.set(e.offset.y);
      }
      // The change at hand follows the scroll at once, from the same table.
    });
    const at = topLineAt(newTable(), e.offset.y, topLine());
    noteTop(at);
    props.onScroll?.(e);
    if (side !== "unified") syncScroll(side, e.offset.y);
    const elapsed = performance.now() - started;
    scrollWork.calls++;
    scrollWork.lastMs = elapsed;
    if (elapsed > scrollWork.maxMs) scrollWork.maxMs = elapsed;
    reportScrollWork();
  };

  // The handles the test spies on, once the refs exist: any added measurement
  // call on the scroll path goes through them and fails the test.
  effect(() => {
    editorReady();
    wrapperReady();
    props.onMeasureHandles?.({
      editor: (side) => (side === "old" ? oldEditor : newEditor),
      wrapper,
    });
  });

  return (
    <View
      testID={props.testID ?? "diff-view"}
      ref={(at) => {
        wrapper = at;
        wrapperReady.set(wrapperReady() + 1);
      }}
      class="relative flex-1"
    >
      <If when={props.layout === "split"}>
        <View class="flex-1 flex-row">
          <View class="relative flex-1 border-r border-border">
            <DiffTextEditor
              vimScope={props.vimScope}
              file={props.path}
              text={props.oldValue}
              side="old"
              fontFamily={props.fontFamily}
              fontSize={props.fontSize}
              lineHeight={props.lineHeight}
              fontFeatures={props.fontFeatures}
              decorations={() => diffDecorations("old")}
              folds={() => foldsFor("old")}
              blocks={() => oldBlocks()}
              renderBlock={renderBlock}
              contentPaddingLeft={gutterGeometry().singleWidth}
              onEditor={(at) => {
                oldEditor = at;
                editorReady.set(editorReady() + 1);
              }}
              onPress={selectLine}
              onHover={(side, line, y) => hovered.set({ side, line, y })}
              onTopLine={() => {}}
              onScroll={(e) => scrolled("old", e)}
              testID="diff-editor-old"
            />
            <DiffGutter
              rows={() => oldTable()}
              scroll={() => scrollOld()}
              viewport={() => viewport()}
              origin={() => origin().old}
              geometry={() => gutterGeometry()}
              columns="single"
              width={gutterGeometry().singleWidth}
              changed={changedRow}
              lineHeight={props.lineHeight}
              fontFamily={props.fontFamily}
              fontSize={props.fontSize}
              fontFeatures={props.fontFeatures}
            />
          </View>
          <View class="relative flex-1">
            <DiffTextEditor
              vimScope={props.vimScope}
              file={props.path}
              text={props.newValue}
              side="new"
              fontFamily={props.fontFamily}
              fontSize={props.fontSize}
              lineHeight={props.lineHeight}
              fontFeatures={props.fontFeatures}
              decorations={() => diffDecorations("new")}
              folds={() => foldsFor("new")}
              blocks={() => newBlocks()}
              renderBlock={renderBlock}
              contentPaddingLeft={gutterGeometry().singleWidth}
              onEditor={(at) => {
                newEditor = at;
                editorReady.set(editorReady() + 1);
              }}
              onPress={selectLine}
              onHover={(side, line, y) => hovered.set({ side, line, y })}
              onTopLine={noteTop}
              onScroll={(e) => scrolled("new", e)}
              testID="diff-editor-new"
            />
            <DiffGutter
              rows={() => newTable()}
              scroll={() => scrollNew()}
              viewport={() => viewport()}
              origin={() => origin().new}
              geometry={() => gutterGeometry()}
              columns="single"
              width={gutterGeometry().singleWidth}
              changed={changedRow}
              lineHeight={props.lineHeight}
              fontFamily={props.fontFamily}
              fontSize={props.fontSize}
              fontFeatures={props.fontFeatures}
            />
          </View>
        </View>
      </If>
      <If when={props.layout === "unified"}>
        <View class="relative flex-1">
          <DiffTextEditor
            vimScope={props.vimScope}
            file={props.path}
            text={props.newValue}
            side="new"
            fontFamily={props.fontFamily}
            fontSize={props.fontSize}
            lineHeight={props.lineHeight}
            fontFeatures={props.fontFeatures}
            decorations={() => diffDecorations("new")}
            folds={() => foldsFor("new")}
            blocks={() => newBlocks()}
            renderBlock={renderBlock}
            contentPaddingLeft={gutterGeometry().unifiedWidth}
            onEditor={(at) => {
              newEditor = at;
              editorReady.set(editorReady() + 1);
            }}
            onPress={selectLine}
            onHover={(side, line, y) => hovered.set({ side, line, y })}
            onTopLine={noteTop}
            onScroll={(e) => scrolled("unified", e)}
            testID="diff-editor-new"
          />
          <DiffGutter
            rows={() => newTable()}
            scroll={() => scrollUnified()}
            viewport={() => viewport()}
            origin={() => origin().unified}
            geometry={() => gutterGeometry()}
            columns="both"
            width={gutterGeometry().unifiedWidth}
            changed={changedRow}
            signs={props.layout === "unified"}
            lineHeight={props.lineHeight}
            fontFamily={props.fontFamily}
            fontSize={props.fontSize}
            fontFeatures={props.fontFeatures}
          />
        </View>
      </If>
      <DiffSeparators
        rows={() => newTable()}
        scroll={() => (props.layout === "unified" ? scrollUnified() : scrollNew())}
        viewport={() => viewport()}
        origin={() => (props.layout === "unified" ? origin().unified : origin().new)}
        lineHeight={props.lineHeight}
        onExpand={expandGap}
      />
      <If when={hovered()}>
        {(at) => (
          <If when={props.renderAddAnnotation !== undefined}>
            {() => (
              <View
                // As tall as the line, so a control of any size sits on its middle.
                class="absolute right-2 z-10 justify-center"
                style={{ top: Math.max(0, at().y - wrapperTop() - props.lineHeight / 2), height: props.lineHeight }}
              >
                {props.renderAddAnnotation!({ side: at().side, start: at().line, end: at().line })}
              </View>
            )}
          </If>
        )}
      </If>
    </View>
  );
}
