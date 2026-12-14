// "References to …" and "Mentioned in notes" under a code file's outline in the
// Links view.

import { Scroll, Text, View } from "nsh";
import { Button } from "nsh/base";
import type { NoteMention } from "comonad-native";
import type { CodeLinksState, FileUses } from "./codeLinks";

const SMALL = "text-(length:--text-xs) leading-[1.3333]";
const NAME = "text-(length:--text-sm) leading-[1.4286] text-foreground";

function Heading(props: { title: string; count?: number; testID?: string }) {
  return (
    <View class="flex-row items-center px-3 pt-2.5 pb-1">
      <Text class={`min-w-0 flex-1 line-clamp-1 ${SMALL} font-medium text-muted-foreground`}>{props.title}</Text>
      <Text testID={props.testID} class={`flex-none tabular-nums ${SMALL} font-medium text-muted-foreground`}>
        {props.count === undefined ? "" : String(props.count)}
      </Text>
    </View>
  );
}

function UseRow(props: { file: FileUses; onPress: () => void }) {
  const where = () => (props.file.count > 1 ? `${props.file.count} uses` : String(props.file.line + 1));
  return (
    <Button
      testID={`reference:${props.file.path}`}
      accessibilityLabel={`${props.file.path}, ${props.file.count > 1 ? where() : `line ${where()}`}`}
      onPress={props.onPress}
      class="mx-1 flex-col items-stretch rounded-sm px-2 py-1 text-left hover:bg-accent"
    >
      <Text class={`line-clamp-1 ${NAME}`}>
        {props.file.name}
        <Text class={`${SMALL} text-muted-foreground`}>{` · ${where()}`}</Text>
      </Text>
      <If when={props.file.count === 1}>
        <Text class={`line-clamp-1 font-mono ${SMALL} text-muted-foreground`}>{props.file.text}</Text>
      </If>
    </Button>
  );
}

function MentionRow(props: { note: NoteMention; onPress: () => void }) {
  return (
    <Button
      testID={`note-mention:${props.note.path}`}
      accessibilityLabel={`${props.note.path}, line ${props.note.line + 1}`}
      onPress={props.onPress}
      class="mx-1 items-stretch rounded-sm px-2 py-1 text-left hover:bg-accent"
    >
      <Text class={`line-clamp-1 ${NAME}`}>
        {props.note.path}
        <Text class={`${SMALL} text-muted-foreground`}>{props.note.heading ? ` · ${props.note.heading}` : ""}</Text>
      </Text>
    </Button>
  );
}

export function CodeReferences(props: {
  state: CodeLinksState;
  /** Goes to a place in a file relative to the folder. */
  onOpen: (relative: string, line: number, column: number) => void;
}) {
  return (
    <View class="flex-1">
      <Scroll class="flex-1">
        <If when={props.state.name()}>
          {(name) => (
            <View testID="references" class="border-b border-border pb-1">
              <Heading title={`References to ${name()}`} count={props.state.total()} testID="references-count" />
              <Each of={props.state.uses()} key={(file) => file.path}>
                {(file) => <UseRow file={file()} onPress={() => props.onOpen(file().path, file().line, file().column)} />}
              </Each>
            </View>
          )}
        </If>
        <If when={props.state.mentions().length > 0}>
          <View testID="note-mentions" class="pb-1">
            <Heading title="Mentioned in notes" />
            <Each of={props.state.mentions()} key={(note) => note.path}>
              {(note) => <MentionRow note={note()} onPress={() => props.onOpen(note().path, note().line, 0)} />}
            </Each>
          </View>
        </If>
      </Scroll>
      <Text class={`flex-none border-t border-border px-3 py-2 ${SMALL} text-muted-foreground`}>
        By name, from tree-sitter. No language server.
      </Text>
    </View>
  );
}
