import { cleanup, computed, keymap, signal, Text, View } from "nsh";
import { Button, Editor, type EditorDecoration, type EditorRef, type EditorSearchResult, Input } from "nsh/base";
import { currentWindow } from "nsh/desktop";
import path from "path";
import type { LineChange } from "./diff";
import { type FileContent, READ_LIMIT } from "./file";
import { type DiskState, openFile } from "./openFile";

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
      range: { start: { line: from, column: 0 }, end: { line: end, column: lines[end].length } },
      lineClass: "bg-amber-400/15",
      gutter: { class: "bg-amber-500" },
      overviewRuler: { class: "bg-amber-500" },
    };
  });
}

/** One file, read-only, with find (cmd+f). */
function TextView(props: { file: string; text: string; decorations: EditorDecoration[] }) {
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
        decorations={props.decorations}
        search={finding() && query() ? { query: query() } : null}
        onSearchChange={(e) => result.set(e.result)}
      />
    </View>
  );
}

/** The file's header: its path, and how it stands with the disk. */
function FileHeader(props: { file: string; root: string | null; state: DiskState }) {
  const shown = () => {
    const prefix = props.root ? props.root.replace(/\/*$/, "/") : null;
    return prefix && props.file.startsWith(prefix) ? props.file.slice(prefix.length) : props.file;
  };
  return (
    <View class="flex-row items-center gap-3 border-b border-border px-3 py-1.5">
      <View class="flex-1" selectable>
        <Text testID="file-path" class="line-clamp-1 text-sm text-foreground">
          {shown()}
        </Text>
      </View>
      <If when={props.state === "changed"}>
        <Text testID="disk-notice" class="rounded-sm bg-amber-500/15 px-2 py-0.5 text-xs text-amber-700 dark:text-amber-300">
          Changed on disk
        </Text>
      </If>
      <If when={props.state === "gone"}>
        <Text testID="disk-notice" class="rounded-sm bg-red-500/15 px-2 py-0.5 text-xs text-red-700 dark:text-red-300">
          Deleted or moved on disk: showing the last text read
        </Text>
      </If>
    </View>
  );
}

/** One open file, following the disk until it is closed (another file opened). */
function FileView(props: { file: string; root: string | null }) {
  const open = openFile(props.file);
  cleanup(() => open.close());
  // Changes made while the app was in the background show as it comes back.
  try {
    currentWindow().on("focusChange", (e) => {
      if (e.focused) void open.check();
    });
  } catch {
    // No window to follow (a host without one): the polls are enough.
  }

  const decorations = computed(() => changeDecorations(open.changedLines(), open.text() ?? ""));

  return (
    <View class="flex-1 bg-background">
      <FileHeader file={props.file} root={props.root} state={open.state()} />
      <If when={open.content()}>
        {(content) => (
          // The editor stays while the text changes, so a reload keeps the scroll position.
          <If when={content().kind === "text"} else={<Message text={describe(content())} />}>
            <TextView file={props.file} text={open.text() ?? ""} decorations={decorations()} />
          </If>
        )}
      </If>
    </View>
  );
}

/** The open file: the editor for text, a plain message for anything else. */
export function CodeView(props: { file: string | null; root?: string | null }) {
  // Each file gets a view of its own: a fresh editor, scrolled to the top.
  return (
    <View class="flex-1">
      <If when={props.file} else={<Message text="No file open" />}>
        {(file) => (
          <Each of={[file()]}>{(f) => <FileView file={f()} root={props.root ?? null} />}</Each>
        )}
      </If>
    </View>
  );
}
