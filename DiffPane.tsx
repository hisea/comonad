// The diff of one changed file against the base, following the disk. Text
// colors are set on every Text (see App.tsx).

import { effect, keymap, Scroll, signal, Text, View } from "nsh";
import { Button, DiffView, type DiffHunk, type DiffLineRange, type DiffStats, type DiffViewRef, TextView as RichText } from "nsh/base";
import { KIND_MARK } from "./ChangesPanel";
import type { Base, Change } from "./changes";
import { type DiffContent, followFileDiff, nearestHunk } from "./fileDiff";
import type { Git } from "./git";
import { markdownBlocks } from "./mdBlocks";

/** The keys that go through the changes of the diff, and through the changed files. */
export const DIFF_KEYS = {
  nextChange: "alt+down",
  previousChange: "alt+up",
  nextFile: "alt+shift+down",
  previousFile: "alt+shift+up",
} as const;

type Texts = Extract<DiffContent, { kind: "texts" }>;

function ToolButton(props: { testID: string; label: string; text: string; onPress: () => void; on?: boolean; disabled?: boolean }) {
  return (
    <Button
      testID={props.testID}
      accessibilityLabel={props.label}
      disabled={props.disabled}
      onPress={props.onPress}
      class={`rounded-sm px-2 py-0.5 hover:bg-accent ${props.on ? "bg-accent" : ""} ${props.disabled ? "opacity-50" : ""}`}
    >
      <Text class="text-xs text-foreground">{props.text}</Text>
    </Button>
  );
}

function Note(props: { text: string }) {
  return (
    <View class="flex-1 items-center justify-center bg-background p-6">
      <Text testID="diff-message" class="text-sm text-muted-foreground">
        {props.text}
      </Text>
    </View>
  );
}

function describe(content: Exclude<DiffContent, Texts>): string {
  if (content.kind === "binary") return "This file is not text: there is no diff to show.";
  if (content.kind === "huge") return "This file is too large to show as a diff.";
  return content.message;
}

/** The rendered new version of a Markdown file, the blocks the change touched marked. */
function MarkdownChanges(props: { texts: Texts }) {
  const blocks = () => markdownBlocks(props.texts.oldText, props.texts.newText);
  return (
    <Scroll testID="diff-markdown" class="flex-1 bg-background">
      <View class="gap-3 p-6" selectable>
        <Each of={blocks()}>
          {(b) => (
            <View
              testID={`md-block:${b().from}`}
              accessibilityLabel={b().changed ? "Changed" : undefined}
              class={`border-l-4 pl-3 ${b().changed ? "border-amber-500 bg-amber-400/10" : "border-transparent"}`}
            >
              <RichText markdown={b().text} class="text-foreground" />
            </View>
          )}
        </Each>
      </View>
    </Scroll>
  );
}

/**
 * The diff of `change` in `folder` against `base`: unified or side by side,
 * following the file and the base. `onOpenAt` opens the file in the code view
 * at a line (from 0); `onFile` moves to the next (1) or previous (-1) changed
 * file; `file` says where this one is in the list.
 */
export function DiffPane(props: {
  folder: string;
  git: Git;
  change: Change;
  base: Base;
  file: { index: number; count: number };
  onOpenAt: (line: number) => void;
  onFile: (step: 1 | -1) => void;
}) {
  const source = followFileDiff(props.git, props.folder, props.change, props.base);
  const layout = signal<"unified" | "split">("unified");
  const isMarkdown = /\.(md|markdown)$/i.test(props.change.path) && props.change.kind !== "deleted";
  const rendered = signal(false);

  let diff: DiffViewRef | undefined;
  const stats = signal<DiffStats | null>(null);
  const current = signal<number | null>(null);
  const selected = signal<DiffLineRange | null>(null);
  let hunks: DiffHunk[] = [];

  // The texts the view shows. A new read replaces them, and the view goes back to the change it was at.
  const shown = signal<Texts | null>(null);
  let refresh = 0;
  const show = async (next: Texts) => {
    const before = shown();
    if (!before || !diff) return shown.set(next);
    if (before.oldText === next.oldText && before.newText === next.newText) {
      // Only a byte order mark added or removed: the changes stay where they are.
      if (before.bom !== next.bom) shown.set(next);
      return;
    }
    const n = ++refresh;
    const at = await diff.currentHunk();
    const anchor = at === null ? undefined : hunks[at];
    if (n !== refresh) return;
    shown.set(next);
    if (!anchor) return;
    // The view diffs the new texts when they are set; its changes are read after.
    await new Promise((r) => setTimeout(r, 0));
    hunks = await diff.hunks();
    if (n !== refresh) return;
    const i = nearestHunk(hunks, anchor, before.oldText === next.oldText);
    if (i === null) return;
    diff.goToHunk(i);
    current.set(i);
  };
  effect(() => {
    const c = source.content();
    if (c?.kind === "texts") void show(c);
  });

  // The view's own next and previous go by what is at the top of the view, which a short diff cannot scroll
  // to: the change at hand is counted here, and wraps around at the ends.
  const step = (dir: 1 | -1) => {
    const n = stats()?.hunks ?? 0;
    if (!diff || n === 0) return;
    const c = current();
    const i = c === null ? (dir === 1 ? 0 : n - 1) : (c + dir + n) % n;
    diff.goToHunk(i);
    current.set(i);
  };

  // The line to open the file at: the first new line selected, else the change at hand's first.
  const openLine = async (): Promise<number> => {
    const s = selected();
    if (s && s.side === "new") return Math.min(s.start, s.end);
    if (!diff) return 0;
    const at = current() ?? (await diff.currentHunk()) ?? 0;
    return hunks[at]?.newStart ?? 0;
  };
  const canOpen = props.change.kind !== "deleted";
  const openAt = async () => {
    if (canOpen) props.onOpenAt(await openLine());
  };

  keymap.bind(DIFF_KEYS.nextChange, () => void step(1));
  keymap.bind(DIFF_KEYS.previousChange, () => void step(-1));
  keymap.bind(DIFF_KEYS.nextFile, () => props.onFile(1));
  keymap.bind(DIFF_KEYS.previousFile, () => props.onFile(-1));

  const changeLabel = () => {
    const s = stats();
    if (!s) return "";
    if (s.hunks === 0) return "No changes";
    const c = current();
    return c === null ? (s.hunks === 1 ? "1 change" : `${s.hunks} changes`) : `Change ${c + 1} of ${s.hunks}`;
  };
  const mark = () => KIND_MARK[props.change.kind];

  return (
    <View testID="diff-pane" class="flex-1 bg-background">
      <View class="flex-row items-center gap-2 border-b border-border px-3 py-1.5">
        <Text class={`text-xs font-medium ${mark().class}`}>{mark().letter}</Text>
        <View class="flex-1 flex-row items-center gap-2" selectable>
          <Text testID="diff-path" class="line-clamp-1 text-sm text-foreground">
            {props.change.from !== undefined ? `${props.change.from} → ${props.change.path}` : props.change.path}
          </Text>
          <If when={stats()}>
            {(s) => (
              <Text testID="diff-stats" class="text-xs text-muted-foreground">
                {`+${s().added} −${s().deleted}`}
              </Text>
            )}
          </If>
        </View>
        <ToolButton testID="file-previous" label="Previous file" text="◂ File" disabled={props.file.index <= 0} onPress={() => props.onFile(-1)} />
        <Text testID="file-position" class="text-xs text-muted-foreground">
          {`${props.file.index + 1} / ${props.file.count}`}
        </Text>
        <ToolButton
          testID="file-next"
          label="Next file"
          text="File ▸"
          disabled={props.file.index >= props.file.count - 1}
          onPress={() => props.onFile(1)}
        />
      </View>
      <View class="flex-row items-center gap-2 border-b border-border px-3 py-1">
        <If when={!rendered()}>
          <ToolButton testID="change-previous" label="Previous change" text="↑" onPress={() => void step(-1)} />
          <ToolButton testID="change-next" label="Next change" text="↓" onPress={() => void step(1)} />
          <Text testID="change-position" class="text-xs text-muted-foreground">
            {changeLabel()}
          </Text>
        </If>
        <View class="flex-1" />
        <If when={isMarkdown}>
          <ToolButton
            testID="diff-rendered"
            label={rendered() ? "Show the diff" : "Show rendered"}
            text="Rendered"
            on={rendered()}
            onPress={() => rendered.update((v) => !v)}
          />
        </If>
        <If when={!rendered()}>
          <ToolButton
            testID="diff-layout"
            label={layout() === "unified" ? "Show side by side" : "Show unified"}
            text="Side by side"
            on={layout() === "split"}
            onPress={() => layout.update((l) => (l === "unified" ? "split" : "unified"))}
          />
        </If>
        <If when={canOpen}>
          <ToolButton testID="diff-open" label="Open in the code view at this line" text="Open in code" onPress={() => void openAt()} />
        </If>
      </View>
      <If when={source.content()} else={<Note text="Reading the diff…" />}>
        {(c) => (
          <If when={c().kind === "texts"} else={<Note text={describe(c() as Exclude<DiffContent, Texts>)} />}>
            <If when={shown()}>
              {(texts) => (
                <View class="flex-1">
                  <If when={texts().bom}>
                    {(bom) => (
                      <Text testID="diff-bom" class="border-b border-border px-3 py-1 text-xs text-muted-foreground">
                        {`Byte order mark ${bom()}`}
                      </Text>
                    )}
                  </If>
                  {/* Hidden, not unmounted, while Markdown is rendered: the view keeps its place. */}
                  <View class={rendered() ? "hidden" : "flex-1"}>
                    <DiffView
                      testID="diff-view"
                      ref={(r) => (diff = r)}
                      oldValue={texts().oldText}
                      newValue={texts().newText}
                      language={props.change.path}
                      layout={layout()}
                      onStatsChange={(e) => {
                        stats.set(e.stats);
                        void diff?.hunks().then((h) => (hunks = h));
                      }}
                      onLineSelectionChange={(e) => selected.set(e.range)}
                      class="flex-1"
                    />
                  </View>
                  <If when={rendered()}>
                    <MarkdownChanges texts={texts()} />
                  </If>
                </View>
              )}
            </If>
          </If>
        )}
      </If>
    </View>
  );
}
