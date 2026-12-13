// How the lines that differ from the comparison base show in the editor: a bar
// or a short line in the gutter's strip of marks, the same on the overview
// ruler, and a target over each gutter mark to hover or press (the editor
// reports neither for its own marks).

import { effect, signal, Text, View } from "nsh";
import { type EditorDecoration, type EditorRef, Tooltip } from "nsh/base";
import { type MarkHunk, markLabel } from "../diff/gutterMarks";

const COLOR = { added: "bg-mark-added", modified: "bg-mark-modified", deleted: "bg-mark-removed" } as const;

/** The editor's marks for `marks`, in the text whose lines are `lines`. */
export function markDecorations(marks: readonly MarkHunk[], lines: readonly string[]): EditorDecoration[] {
  const last = Math.max(0, lines.length - 1);
  return marks.map((mark) => {
    const from = Math.min(mark.from, last);
    const overviewRuler = { lane: "left" as const, class: COLOR[mark.kind] };
    if (mark.kind === "deleted") {
      const at = { line: from, column: 0 };
      return { range: { start: at, end: at }, gutter: { placement: "before" as const, class: COLOR.deleted, style: DELETED_LINE }, overviewRuler };
    }
    const end = Math.max(from, Math.min(mark.to - 1, last));
    return {
      // Drawn by lines: an end just inside the last line stays where it is as
      // that line is typed on.
      range: { start: { line: from, column: 0 }, end: { line: end, column: Math.min(1, lines[end]?.length ?? 0) } },
      gutter: { class: COLOR[mark.kind] },
      overviewRuler,
    };
  });
}

// How far into the editor a press still counts as on a mark: the strip of marks
// starts after the gutter's 12 points of padding, and the line numbers after it.
const TARGET_WIDTH = 16;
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
