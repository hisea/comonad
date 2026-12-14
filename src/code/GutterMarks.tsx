// How the lines that differ from the comparison base show in the editor: a bar
// or a short line in the gutter's strip of marks, the same on the overview
// ruler, and a target over each gutter mark to hover or press (the editor
// reports neither for its own marks).

import { effect, signal, Text, View } from "nsh";
import { type EditorBlock, type EditorDecoration, type EditorRef, Tooltip } from "nsh/base";
import { type MarkHunk, markLabel } from "../diff/gutterMarks";
import { codeFontLine } from "../app/fonts";
import { NUL } from "../app/nulChar";

const COLOR = { added: "bg-mark-added", modified: "bg-mark-modified", deleted: "bg-mark-removed" } as const;

/** The editor's marks for `marks`, in the text whose lines are `lines`. */
export function markDecorations(marks: readonly MarkHunk[], lines: readonly string[], inline = false): EditorDecoration[] {
  const last = Math.max(0, lines.length - 1);
  return marks.flatMap((mark) => {
    const from = Math.min(mark.from, last);
    const overviewRuler = { lane: "left" as const, class: COLOR[mark.kind] };
    if (mark.kind === "deleted") {
      const at = { line: from, column: 0 };
      if (inline) return [...removedGutter(mark, lines.length), { range: { start: at, end: at }, overviewRuler }];
      return { range: { start: at, end: at }, gutter: { placement: "before" as const, class: COLOR.deleted, style: DELETED_LINE }, overviewRuler };
    }
    const end = Math.max(from, Math.min(mark.to - 1, last));
    // Reviewed inline, a modified line is the old one removed (shown above it)
    // and a new one added.
    const color = inline ? COLOR.added : COLOR[mark.kind];
    const changed: EditorDecoration = {
      // Drawn by lines: an end just inside the last line stays where it is as
      // that line is typed on.
      range: { start: { line: from, column: 0 }, end: { line: end, column: Math.min(1, lines[end]?.length ?? 0) } },
      gutter: inline ? { class: "bg-diff-added border-l-[3px] border-mark-added", style: { width: GUTTER_WIDTH } } : { class: color },
      overviewRuler: { ...overviewRuler, class: color },
      ...(inline ? { lineClass: "bg-diff-added" } : {}),
    };
    return inline && mark.oldLines > 0 ? [...removedGutter(mark, lines.length), changed] : changed;
  });
}

/**
 * What the gutter shows beside a mark's removed lines, which have no numbers:
 * their tint and a minus sign each. The editor gives a block no gutter, so
 * these are marks on the line below the block, drawn upwards over it.
 */
function removedGutter(mark: MarkHunk, lineCount: number): EditorDecoration[] {
  const rows = Math.min(mark.oldLines, REMOVED_SHOWN);
  if (mark.from >= lineCount || rows === 0) return [];
  const at = { line: mark.from, column: 0 };
  const range = { start: at, end: at };
  const lineHeight = codeFontLine();
  const height = (rows + (mark.oldLines > REMOVED_SHOWN ? 1 : 0)) * lineHeight;
  return [
    { range, gutter: { placement: "before", class: "bg-diff-removed", style: { width: GUTTER_WIDTH, height, marginTop: -height } } },
    ...Array.from({ length: rows }, (_, row) => ({
      range,
      gutter: {
        placement: "before" as const,
        class: "bg-change-deleted",
        style: { width: 7, height: 1, marginLeft: GUTTER_WIDTH - 27, marginTop: -height + row * lineHeight + lineHeight / 2 },
      },
    })),
  ];
}

// How far into the editor a press still counts as on a mark: the strip of marks
// starts after the gutter's 12 points of padding, and the line numbers after it.
const TARGET_WIDTH = 16;
/** How many removed lines one block shows; a longer removal says how many more. */
export const REMOVED_SHOWN = 200;

/** The gutter's width, from the editor's edge to the text: what a row's tint covers. */
export const GUTTER_WIDTH = 64;

// The line that stands for deleted lines: longer than the strip is wide, or it
// reads as a dot.
const DELETED_LINE = { width: 9, height: 2 };
/** The height of a deletion's target, centred on the line between two lines. */
const DELETED_HEIGHT = 8;

/** Targets over the gutter marks in view: a tooltip on hover, the diff on press. */
export function GutterMarkTargets(props: {
  editor: EditorRef;
  marks: readonly MarkHunk[];
  /** The lines in view. */
  top: number;
  bottom: number;
  lineCount: number;
  /** How the base is named in the tooltip. */
  base: string;
  /** Changes when the text, the scroll or the layout does. */
  revision: unknown;
  onPress: (mark: MarkHunk) => void;
}) {
  const places = signal<{ mark: MarkHunk; y: number; height: number }[]>([]);
  let asked = 0;
  effect(() => {
    const { editor, marks, top, bottom, lineCount } = props;
    void props.revision;
    const mine = ++asked;
    const last = Math.max(0, lineCount - 1);
    const shown = marks.filter((m) => m.from <= bottom + 1 && Math.max(m.to - 1, m.from) >= top);
    // Once the editor has laid the change out.
    const timer = setTimeout(() => {
      const row = async (line: number) => {
        const at = { line, column: 0 };
        return (await editor.rangeBounds({ start: at, end: at }))[0]?.bounds ?? null;
      };
      void Promise.all(
        shown.map(async (mark) => {
          if (mark.kind === "deleted") {
            const bounds = await row(Math.min(mark.from, last));
            return bounds && { mark, y: bounds.origin.y - DELETED_HEIGHT / 2, height: DELETED_HEIGHT };
          }
          // The part of it in view: a line out of view has no bounds.
          const [first, end] = await Promise.all([
            row(Math.max(mark.from, top)),
            row(Math.min(mark.to - 1, bottom, last)),
          ]);
          const a = first ?? end;
          const b = end ?? first;
          return a && b && { mark, y: a.origin.y, height: b.origin.y + b.size.height - a.origin.y };
        }),
      )
        .then((next) => {
          if (mine === asked) places.set(next.filter((p): p is NonNullable<typeof p> => !!p));
        })
        .catch(() => {});
    }, 16);
    return () => clearTimeout(timer);
  });
  return (
    <Each of={places()}>
      {(place) => (
        <View
          testID={`change-mark:${place().mark.from}`}
          role="button"
          accessibilityLabel={markLabel(place().mark, props.base)}
          onPress={() => props.onPress(place().mark)}
          tooltip={
            <Tooltip delay={300}>
              <View class="rounded-md border border-border bg-popover px-2 py-1 shadow-md">
                <Text class="text-(length:--text-xs) leading-[1.3333] text-popover-foreground">
                  {markLabel(place().mark, props.base)}
                </Text>
              </View>
            </Tooltip>
          }
          class="absolute left-0 cursor-pointer"
          style={{ top: place().y, height: place().height, width: TARGET_WIDTH }}
        />
      )}
    </Each>
  );
}

/** The id a removed-lines block starts with. */
export const REMOVED = `${NUL}removed:`;

/** The blocks that show the base's removed lines above the lines that replace them. */
export function removedBlocks(marks: readonly MarkHunk[], lineCount: number, lineHeight: number): EditorBlock[] {
  const last = Math.max(0, lineCount - 1);
  return marks
    .filter((mark) => mark.oldLines > 0)
    .map((mark) => ({
      id: `${REMOVED}${mark.from}`,
      line: Math.min(mark.from, last),
      // Lines removed at the end stand below the last one.
      placement: mark.from > last ? ("below" as const) : ("above" as const),
      height: (Math.min(mark.oldLines, REMOVED_SHOWN) + (mark.oldLines > REMOVED_SHOWN ? 1 : 0)) * lineHeight,
    }));
}

/** The removed lines of one change, as the code view shows them in place. */
export function RemovedLines(props: {
  lines: readonly string[];
  lineHeight: number;
  fontFamily: string | null;
  fontSize: number;
}) {
  const style = () => ({
    height: props.lineHeight,
    lineHeight: props.lineHeight,
    fontSize: props.fontSize,
    ...(props.fontFamily ? { fontFamily: props.fontFamily } : {}),
  });
  const rows = () => {
    const shown = props.lines.slice(0, REMOVED_SHOWN);
    const more = props.lines.length - shown.length;
    return more > 0 ? [...shown, `… ${more} more removed lines`] : shown;
  };
  return (
    <View testID="removed-lines" class="bg-diff-removed">
      <Each of={rows()}>
        {(row) => (
          <View class="flex-row" style={{ height: props.lineHeight }}>
            <Text class="text-change-deleted" style={{ ...style(), }}>
              {row() || " "}
            </Text>
          </View>
        )}
      </Each>
    </View>
  );
}
