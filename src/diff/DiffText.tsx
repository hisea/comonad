// The app's own diff view: the old and new texts in `Editor`s, the changed
// lines tinted with the theme's diff tokens and the code colored by giallo
// through `EditorDecoration`s. The diff itself is native (`diffTexts`);
// unchanged lines collapse into separator rows the view draws itself. Unified
// lays the deleted lines above the new text as one block; side by side uses
// two editors, fillers keeping their rows aligned. Both layouts number their
// real lines in a gutter the view draws, old and new in unified.

import { cleanup, colorScheme, computed, effect, type JSX, signal, Text, View } from "nsh";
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
import { lineFate, unifiedReveal } from "./diffAnnotations";
import { type CollapsedRegion, collapsedRegions, type ExpandedGaps } from "./diffRows";
import { type DiffWord, diffTexts, type NativeDiff } from "./nativeDiff";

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

/**
 * The visible lines' giallo runs of one text. The parse stays in Rust; only
 * the runs of the visible window cross into QuickJS.
 */
function useTextHighlight(source: {
  text: () => string;
  file: () => string;
  top: () => number;
  bottom: () => number;
  enabled?: () => boolean;
}) {
  const runs = signal<HighlightRun[]>([]);
  const parse = signal<HighlightInfo | null>(null);
  const session = signal<HighlightSession | null>(null);
  const tooLarge = signal(false);
  let active: HighlightSession | null = null;
  let generation = 0;
  let slices = 0;

  cleanup(() => {
    generation++;
    active?.finish();
    active = null;
    session.set(null);
  });

  effect(() => {
    const enabled = source.enabled ? source.enabled() : true;
    const text = source.text();
    const file = source.file();
    const syntax = themeById(activeThemeId()).syntax;
    parse.set(null);
    runs.set([]);
    tooLarge.set(false);
    generation++;
    slices++;
    active?.finish();
    active = null;
    session.set(null);
    if (!enabled) return;
    if (highlightTooLarge(text)) {
      tooLarge.set(true);
      return;
    }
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
    const top = source.top();
    const bottom = source.bottom();
    if (!info || !current) return;
    const mine = ++slices;
    void current
      .slice(Math.max(0, top - 40), bottom + 40)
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

/** Where a block fills rows before `start` in a text of `lines` lines. */
function blockAt(start: number, lines: number): Pick<EditorBlock, "line" | "placement"> {
  if (start < lines) return { line: Math.max(0, start), placement: "above" };
  return { line: Math.max(0, lines - 1), placement: "below" };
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
  const runs = signal<HighlightRun[]>([]);
  let slice = 0;
  effect(() => {
    const session = props.session;
    const info = props.info;
    const from = props.hunk.oldStart;
    const to = from + props.hunk.oldLines - 1;
    if (!session || !info) {
      runs.set([]);
      return;
    }
    const mine = ++slice;
    void session
      .slice(from, to)
      .then((part) => {
        if (mine === slice && props.session === session) runs.set(part.runs);
      })
      .catch((e) => console.warn("highlight", e));
  });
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
  hiddenNumbers?: boolean;
  gutterWidth?: number;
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
}) {
  const top = signal(0);
  const bottom = signal(80);
  const highlight = useTextHighlight({ text: () => props.text, file: () => props.file, top, bottom });
  let editor: EditorRef | undefined;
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

  const decorations = computed(() => [...highlight.decorations(), ...props.decorations()]);

  return (
    <View class="flex-1">
      <Editor
        testID={props.testID}
        ref={(at) => {
          editor = at;
          props.onEditor(at);
        }}
        class="flex-1"
        value={props.text}
        language={props.file}
        highlighting={highlight.tooLarge()}
        readOnly
        lineNumbers
        gutterDecorationsWidth={props.gutterWidth}
        classes={props.hiddenNumbers ? { lineNumber: "opacity-0 tabular-nums" } : { lineNumber: "tabular-nums" }}
        fontFamily={props.fontFamily}
        fontSize={props.fontSize}
        lineHeight={props.lineHeight}
        styles={{
          ...codeSelectionStyles(),
          content: {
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
          clearTimeout(timer);
          timer = setTimeout(() => {
            const at = editor;
            if (!at) return;
            void at
              .visibleRange()
              .then((range) => {
                top.set(range.start.line);
                bottom.set(range.end.line);
                props.onTopLine(range.start.line);
              })
              .catch(() => {});
          }, 40);
        }}
      />
    </View>
  );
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

/** `line` of the new text as the same line of the old text, or null when the change added or replaced it. */
function keptOldLine(hunks: readonly DiffHunk[], line: number): number | null {
  const fate = lineFate(hunks, "new", line);
  return fate.kind === "kept" ? fate.line : null;
}

/** A line number the view draws in the gutter. */
interface OverlayNumber {
  key: string;
  side: DiffSide;
  line: number;
  number: number;
  y: number;
  removed: boolean;
}

/** A collapsed region's separator row, at its first line's y. */
interface OverlaySeparator extends CollapsedRegion {
  key: string;
  y: number;
}

/** A separator row's text: how many unchanged lines it hides, and their new numbers. */
function separatorText(region: CollapsedRegion): string {
  const lines = region.count === 1 ? "line" : "lines";
  return `⋯ ${region.count} unchanged ${lines} (${region.newStart + 1}–${region.newEnd + 1})`;
}

/** The app's diff view. */
export function DiffText(props: {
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
}) {
  const result = signal<NativeDiff | null>(null);
  const expanded = signal<ExpandedGaps>(new Map());
  const selected = signal<DiffLineRange | null>(null);
  const hovered = signal<{ side: DiffSide; line: number; y: number } | null>(null);
  const wrapperTop = signal(0);
  const numbers = signal<OverlayNumber[]>([]);
  const separators = signal<OverlaySeparator[]>([]);
  const gutter = signal({ left: 0, oldRight: 0, newRight: 0 });
  let wrapper:
    | {
        measure(): Promise<{
          pagePosition: { x: number; y: number };
          bounds: { size: { width: number; height: number } };
        } | null>;
      }
    | undefined;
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
  // The old column's room in the gutter strip, before the editor's new
  // numbers. Its digits in the code font, with a quiet gap after them.
  const oldStripWidth = computed(() => {
    const digits = String(Math.max(1, result()?.oldLines ?? 1)).length;
    return Math.max(24, Math.ceil(props.fontSize * 0.62 * Math.max(2, digits)) + 12);
  });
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
    const key = `${oldText}\u0000${newText}`;
    if (key === currentKey) return;
    currentKey = key;
    result.set(null);
    expanded.set(new Map());
    selected.set(null);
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
    top: () => 0,
    bottom: () => 0,
    enabled: () => props.layout === "unified",
  });
  const words = computed(() => wordsBySide(result()?.words ?? []));

  const collapsedFor = (side: DiffSide): CollapsedRegion[] => {
    const r = result();
    if (!r || (props.layout === "unified" && side === "old")) return [];
    const lines = side === "old" ? r.oldLines : r.newLines;
    // A short diff shows every line: collapsing two or three hides more of
    // the view than it saves.
    if (lines <= 80) return [];
    return collapsedRegions(r.hunks, side, lines, expanded());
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
    // The old numbers' strip in unified: an invisible mark on every line
    // keeps its width in the gutter.
    if (props.layout === "unified" && side === "new" && lines > 0) {
      out.push({ range: rowRange(0, lines, lines), gutter: { class: "bg-transparent opacity-0" } });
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

  let overlayTimer: ReturnType<typeof setTimeout> | undefined;
  let overlayWork = 0;
  cleanup(() => clearTimeout(overlayTimer));

  const refreshGutter = async () => {
    const at = newEditor;
    const w = wrapper;
    const r = result();
    const work = ++overlayWork;
    if (!at || !w || !r) {
      numbers.set([]);
      separators.set([]);
      return;
    }
    try {
      const [wm, em, visible, folds, scroll] = await Promise.all([
        w.measure(),
        at.node.measure(),
        at.visibleRange(),
        at.folds(),
        at.scrollOffset(),
      ]);
      if (work !== overlayWork || !wm || !em) return;
      const wrapperX = wm.pagePosition.x;
      const wrapperY = wm.pagePosition.y;
      const height = wm.bounds.size.height;
      // A screenful, even before the editor first reports its visible rows:
      // only rows near it need their separators measured.
      const viewLines = Math.ceil(Math.max(height, 600) / Math.max(1, props.lineHeight)) + 4;
      const first = Math.max(0, Math.min(visible.start.line - 2, visible.end.line - viewLines - 2));
      const last = Math.min(r.newLines - 1, Math.max(visible.end.line + 2, visible.start.line + viewLines + 2));
      const textLines = newLines();
      const endLine = textLines[last] ?? "";
      const boxes = await at.rangeBounds({
        start: { line: first, column: 0 },
        end: { line: last, column: endLine.length },
      });
      if (work !== overlayWork) return;
      // The line rows in view, in the wrapper's coordinates. A folded line's
      // first row stays and has a box; the lines it hides have none.
      const hidden = (line: number) => folds.some((f) => line > f.startLine && line <= f.endLine);
      const yByLine = new Map<number, number>();
      const xByLine = new Map<number, number>();
      let box = 0;
      for (let line = first; line <= last; line++) {
        if (hidden(line)) continue;
        const b = boxes[box++];
        if (!b) break;
        yByLine.set(line, b.pageBounds.origin.y - wrapperY);
        xByLine.set(line, b.pageBounds.origin.x - wrapperX + scroll.x);
      }
      // Folds were just set or the text just changed: the editor lays its
      // rows out a moment later, so keep what shows and look again.
      if (yByLine.size === 0 && last >= first) {
        overlayTimer = setTimeout(() => void refreshGutter(), 50);
        return;
      }

      // Only the separators whose first line is in view or just beside it can
      // be drawn: measuring every gap of a large diff would stall a scroll.
      const regions = collapsedFor("new").filter((region) => region.start >= first && region.start <= last);
      const regionLines = new Set(regions.map((region) => region.start));
      const wanted = new Set<number>();
      for (const region of regions) if (!yByLine.has(region.start)) wanted.add(region.start);

      const oldAnnotations = (h: DiffHunk) =>
        props.annotations.filter((a) => a.side === "old" && a.line >= h.oldStart && a.line < h.oldStart + h.oldLines);
      const blockHeightOf = (h: DiffHunk, inside: readonly DiffAnnotation[]) =>
        h.oldLines * props.lineHeight + inside.reduce((n, a) => n + props.annotationHeight(a), 0);

      // Removed rows live in blocks above (or below, at the end) their new
      // line: their numbers are laid out where those rows are.
      if (props.layout === "unified") {
        for (const h of r.hunks) {
          if (h.oldLines === 0) continue;
          const blockHeight = blockHeightOf(h, oldAnnotations(h));
          const below = h.newStart >= r.newLines;
          const anchor = below ? Math.max(0, r.newLines - 1) : h.newStart;
          const blockLines = Math.ceil(blockHeight / Math.max(1, props.lineHeight));
          if (anchor < first - blockLines || anchor > last + blockLines) continue;
          if (!yByLine.has(anchor)) wanted.add(anchor);
        }
      }

      for (const line of wanted) {
        const bs = await at.rangeBounds({ start: { line, column: 0 }, end: { line, column: 0 } });
        if (work !== overlayWork) return;
        if (bs[0]) {
          yByLine.set(line, bs[0].pageBounds.origin.y - wrapperY);
          xByLine.set(line, bs[0].pageBounds.origin.x - wrapperX + scroll.x);
        }
      }

      const cells: OverlayNumber[] = [];
      // A deleted file's new text is empty: the one empty line is not a new line.
      const deletedFile = props.layout === "unified" && props.newValue === "";
      if (props.layout === "unified" && !deletedFile) {
        for (const [line, y] of yByLine) {
          if (line < first || line > last || regionLines.has(line)) continue;
          if (y < -props.lineHeight || y > height + props.lineHeight) continue;
          const old = keptOldLine(r.hunks, line);
          if (old !== null) cells.push({ key: `old:${line}`, side: "old", line, number: old + 1, y, removed: false });
          cells.push({ key: `new:${line}`, side: "new", line, number: line + 1, y, removed: false });
        }
      }
      if (props.layout === "unified") {
        for (const h of r.hunks) {
          if (h.oldLines === 0) continue;
          const inside = oldAnnotations(h);
          const blockHeight = blockHeightOf(h, inside);
          const below = h.newStart >= r.newLines;
          const anchor = below ? Math.max(0, r.newLines - 1) : h.newStart;
          const anchorY = yByLine.get(anchor);
          if (anchorY === undefined) continue;
          let y = below ? anchorY + props.lineHeight : anchorY - blockHeight;
          for (let i = 0; i < h.oldLines; i++) {
            const line = h.oldStart + i;
            if (y > -props.lineHeight && y < height + props.lineHeight) {
              cells.push({ key: `old:removed:${line}`, side: "old", line, number: line + 1, y, removed: true });
            }
            y += props.lineHeight;
            for (const a of inside) if (a.line === line) y += props.annotationHeight(a);
          }
        }
      }

      const rows: OverlaySeparator[] = [];
      for (const region of regions) {
        const y = yByLine.get(region.start);
        if (y === undefined || y < -props.lineHeight || y > height + props.lineHeight) continue;
        rows.push({ ...region, key: `sep:${region.gap}:${region.start}`, y });
      }

      const editorX = em.pagePosition.x - wrapperX;
      const textX = xByLine.values().next().value;
      const oldLeft = editorX + 12;
      const oldRight = oldLeft + oldStripWidth();
      const newRight = textX === undefined ? oldRight : Math.max(oldRight, textX - props.lineHeight - 4);
      gutter.set({ left: oldLeft, oldRight, newRight });
      numbers.set(cells);
      separators.set(rows);
    } catch (e) {
      console.warn("diff gutter", e);
    }
  };

  const scheduleGutter = () => {
    clearTimeout(overlayTimer);
    overlayTimer = setTimeout(() => void refreshGutter(), 0);
  };

  effect(() => {
    result();
    expanded();
    props.annotations;
    props.layout;
    props.fontSize;
    props.lineHeight;
    newLines();
    scheduleGutter();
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
    if (block.id.startsWith("filler:") || block.id.startsWith("spacer:")) return <View />;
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

  const reveal = (side: DiffSide, line: number) => {
    const r = result();
    if (!r) return;
    if (props.layout === "unified") {
      const at = unifiedReveal(r.hunks, side, line);
      selected.set(at.selected);
      newEditor?.revealPosition({ line: Math.max(0, at.line), column: 0 }, true);
      return;
    }
    const other = otherLine(r.hunks, side, line);
    if (side === "old") {
      oldEditor?.revealPosition({ line, column: 0 }, true);
      newEditor?.revealPosition({ line: other, column: 0 }, true);
    } else {
      newEditor?.revealPosition({ line, column: 0 }, true);
      oldEditor?.revealPosition({ line: other, column: 0 }, true);
    }
  };

  const noteTop = (line: number) => {
    topLine.set(line);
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
      ignoreScrollUntil = Date.now() + 400;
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
  // the move came from reports that offset too; it is recognized by the offset
  // expected there and not taken as the reader scrolling that side.
  let expected: { side: DiffSide; y: number } | null = null;
  const syncScroll = (from: DiffSide, y: number) => {
    const offset = Math.max(0, y);
    if (expected && expected.side === from && Math.abs(offset - expected.y) <= 1) {
      expected = null;
      return;
    }
    expected = null;
    const target = from === "old" ? "new" : "old";
    const editor = target === "old" ? oldEditor : newEditor;
    if (!editor) return;
    expected = { side: target, y: offset };
    editor.setScrollOffset({ x: 0, y: offset });
  };

  return (
    <View testID={props.testID ?? "diff-view"} ref={(at) => (wrapper = at)} class="relative flex-1">
      <If when={props.layout === "split"}>
        <View class="flex-1 flex-row">
          <View class="flex-1 border-r border-border">
            <DiffTextEditor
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
              onEditor={(at) => {
                oldEditor = at;
                scheduleGutter();
              }}
              onPress={selectLine}
              onHover={(side, line, y) => hovered.set({ side, line, y })}
              onTopLine={() => {}}
              onScroll={(e) => {
                props.onScroll?.(e);
                syncScroll("old", e.offset.y);
                scheduleGutter();
              }}
              testID="diff-editor-old"
            />
          </View>
          <View class="flex-1">
            <DiffTextEditor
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
              onEditor={(at) => {
                newEditor = at;
                scheduleGutter();
              }}
              onPress={selectLine}
              onHover={(side, line, y) => hovered.set({ side, line, y })}
              onTopLine={noteTop}
              onScroll={(e) => {
                props.onScroll?.(e);
                syncScroll("new", e.offset.y);
                scheduleGutter();
              }}
              testID="diff-editor-new"
            />
          </View>
        </View>
      </If>
      <If when={props.layout === "unified"}>
        <DiffTextEditor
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
          hiddenNumbers
          gutterWidth={oldStripWidth()}
          onEditor={(at) => {
            newEditor = at;
            scheduleGutter();
          }}
          onPress={selectLine}
          onHover={(side, line, y) => hovered.set({ side, line, y })}
          onTopLine={noteTop}
          onScroll={(e) => {
            props.onScroll?.(e);
            scheduleGutter();
          }}
          testID="diff-editor-new"
        />
      </If>
      <View class="absolute inset-0" style={{ pointerEvents: "none" }}>
        <Each of={numbers()}>
          {(n) => (
            <View
              class="absolute"
              style={{
                left: n().side === "old" ? gutter().left : gutter().oldRight,
                top: n().y,
                width: n().side === "old" ? gutter().oldRight - gutter().left : gutter().newRight - gutter().oldRight,
                height: props.lineHeight,
              }}
            >
              <Text
                testID={`diff-number:${n().removed ? "removed:" : ""}${n().side}:${n().line}`}
                accessibilityLabel={`${n().side === "old" ? "Old" : "New"} line ${n().number}`}
                class="w-full pr-2 text-right text-muted-foreground"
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
        <Each of={separators()}>
          {(s) => (
            <View
              testID={`diff-separator:${s().gap}`}
              class="absolute left-0 right-0 flex-row items-center gap-2 border-y border-border bg-muted px-3"
              style={{ top: s().y, height: props.lineHeight }}
            >
              <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{separatorText(s())}</Text>
              <View class="flex-1" />
              <View class="flex-row items-center gap-1" style={{ pointerEvents: "auto" }}>
                <Button
                  testID={`diff-expand-up:${s().gap}`}
                  accessibilityLabel="Expand up 20 lines"
                  onPress={() => expandGap(s().gap, "up")}
                  class="rounded-sm px-1.5 hover:bg-accent"
                >
                  <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">↑ 20</Text>
                </Button>
                <Button
                  testID={`diff-expand-down:${s().gap}`}
                  accessibilityLabel="Expand down 20 lines"
                  onPress={() => expandGap(s().gap, "down")}
                  class="rounded-sm px-1.5 hover:bg-accent"
                >
                  <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">↓ 20</Text>
                </Button>
                <Button
                  testID={`diff-expand-all:${s().gap}`}
                  accessibilityLabel="Expand all unchanged lines"
                  onPress={() => expandGap(s().gap, "all")}
                  class="rounded-sm px-1.5 hover:bg-accent"
                >
                  <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">All</Text>
                </Button>
              </View>
            </View>
          )}
        </Each>
      </View>
      <If when={hovered()}>
        {(at) => (
          <If when={props.renderAddAnnotation !== undefined}>
            {() => (
              <View
                class="absolute right-2 z-10"
                style={{ top: Math.max(0, at().y - wrapperTop() - props.lineHeight / 2) }}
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
