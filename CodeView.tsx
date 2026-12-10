import { effect, keymap, signal, Text, View } from "nsh";
import { Button, Editor, type EditorRef, type EditorSearchResult, Input } from "nsh/base";
import path from "path";
import { type FileContent, READ_LIMIT, readFileContent } from "./file";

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

/** One file, read-only, with find (cmd+f). */
function TextView(props: { file: string; text: string }) {
  let editor: EditorRef | undefined;
  const finding = signal(false);
  const query = signal("");
  const result = signal<EditorSearchResult | null>(null);

  keymap.bind("mod+f", () => finding.set(true));
  const close = () => {
    finding.set(false);
    editor?.focus();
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
      <Editor
        testID="code-editor"
        accessibilityLabel={path.basename(props.file)}
        ref={(r) => (editor = r)}
        class="flex-1"
        value={props.text}
        language={path.basename(props.file)}
        readOnly
        search={finding() && query() ? { query: query() } : null}
        onSearchChange={(e) => result.set(e.result)}
      />
    </View>
  );
}

/** The open file: the editor for text, a plain message for anything else. */
export function CodeView(props: { file: string | null }) {
  const content = signal<{ file: string; content: FileContent } | null>(null);

  let latest: string | null = null;
  const show = async (file: string | null) => {
    latest = file;
    if (!file) return content.set(null);
    const loaded = await readFileContent(file);
    if (latest === file) content.set({ file, content: loaded });
  };

  effect(() => void show(props.file));

  // Each load is a new object, so each file gets a view of its own (a fresh
  // editor, scrolled to the top).
  return (
    <View class="flex-1">
      <If when={content()} else={<Message text={props.file ? "" : "No file open"} />}>
        <Each of={content() ? [content()!] : []}>
          {(c) => {
            const { file, content: loaded } = c();
            return loaded.kind === "text" ? (
              <TextView file={file} text={loaded.text} />
            ) : (
              <Message text={describe(loaded)} />
            );
          }}
        </Each>
      </If>
    </View>
  );
}
