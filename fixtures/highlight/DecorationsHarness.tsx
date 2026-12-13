// nsh's Editor handed a whole new decoration list, as the code view hands it
// one after a parse: the reproduction of docs/nsh-issues/editor-decorations.md.
// Each button makes a list whose entries are new objects. The first editor is
// handed it as it is, the second through followDecorations.

import { mount, signal, Text, View } from "nsh";
import { Button, Editor, type EditorDecoration } from "nsh/base";
import { Window } from "nsh/desktop";
import { followDecorations } from "../../src/code/editorDecorations";

const color = (of: string) => ({ color: of }) as EditorDecoration["style"];

const LINES = 30;
const value = Array.from({ length: LINES }, (_, i) => `word${i} rest of line ${i}`).join("\n");

/** The first word of each line, red. */
const words = (): EditorDecoration[] =>
  Array.from({ length: LINES }, (_, line) => ({
    range: { start: { line, column: 0 }, end: { line, column: `word${line}`.length } },
    style: color("#ff0000"),
  }));

const CHANGES: Record<string, () => EditorDecoration[]> = {
  /** Every entry equal to the one it replaces. */
  same: words,
  /** One entry more, at the front: the others' indexes move by one. */
  insert: () => [{ range: { start: { line: 0, column: 6 }, end: { line: 0, column: 10 } }, style: color("#00ff00") }, ...words()],
  /** One entry's color alone changes. */
  recolor: () => words().map((d, i) => (i === 3 ? { ...d, style: color("#0000ff") } : d)),
};

const decorations = signal<EditorDecoration[]>(words());
const lines = value.split("\n");
const placed = followDecorations(decorations, () => lines);

mount(() => (
  <Window id="main" title="Editor decorations">
    <View class="flex-1">
      <View class="flex-row">
        {Object.keys(CHANGES).map((name) => (
          <Button testID={name} onPress={() => decorations.set(CHANGES[name]())}>
            <Text>{name}</Text>
          </Button>
        ))}
      </View>
      <Editor testID="editor" class="flex-1" value={value} highlighting={false} decorations={decorations()} />
      <Editor testID="placed" class="flex-1" value={value} highlighting={false} decorations={placed()} />
    </View>
  </Window>
));
