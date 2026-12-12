// Line numbers relative to the cursor's line, which the editor does not have:
// a column beside it, each number placed where the editor says its line is.
// Lines hidden in a fold get none, and a wrapped line one.

import { computed, effect, signal, Text, View } from "nsh";
import type { EditorRef } from "nsh/base";

export function VimGutter(props: {
  editor: EditorRef;
  /** The lines in view. */
  top: number;
  bottom: number;
  /** The cursor's line. */
  current: number;
  /** The cursor's line shows its own number, not 0. */
  absolute: boolean;
  lineHeight: number;
  fontFamily: string | null;
  fontSize: number;
  /** Changes when the text or the scroll does. */
  revision: unknown;
}) {
  const rows = signal<{ line: number; y: number }[]>([]);
  let asked = 0;
  effect(() => {
    const { editor, top, bottom } = props;
    void props.revision;
    void props.current;
    void props.lineHeight;
    const mine = ++asked;
    // Once the editor has laid the change out.
    const timer = setTimeout(() => {
      const lines = Array.from({ length: Math.max(0, bottom - top) + 1 }, (_, i) => top + i);
      void Promise.all(
        lines.map((line) => editor.rangeBounds({ start: { line, column: 0 }, end: { line, column: 0 } })),
      )
        .then((bounds) => {
          if (mine !== asked) return;
          rows.set(lines.flatMap((line, i) => (bounds[i][0] ? [{ line, y: bounds[i][0].bounds.origin.y }] : [])));
        })
        .catch(() => {});
    }, 16);
    return () => clearTimeout(timer);
  });
  const width = computed(() => String(props.bottom + 1).length + 2);
  return (
    <View testID="vim-gutter" class="overflow-hidden" style={{ width: width() * props.fontSize * 0.62 }}>
      <Each of={rows()}>
        {(row) => (
          <Text
            testID={`vim-number:${row().line}`}
            class={`absolute right-2 tabular-nums ${row().line === props.current ? "text-foreground" : "text-muted-foreground"}`}
            style={{
              top: row().y,
              fontSize: props.fontSize,
              lineHeight: props.lineHeight,
              ...(props.fontFamily ? { fontFamily: props.fontFamily } : {}),
            }}
          >
            {row().line === props.current && props.absolute ? `${row().line + 1}` : `${Math.abs(row().line - props.current)}`}
          </Text>
        )}
      </Each>
    </View>
  );
}
