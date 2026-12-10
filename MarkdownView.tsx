// A Markdown file, rendered. The source is split into its top-level blocks
// (`markdown/blocks.ts`), each shown by a `TextView` of its own in one
// virtualized `List`, all inside one selectable view: a selection still runs
// across blocks, and each end of it names its block, so the source lines of
// what is selected are known (the annotations of a Markdown file build on
// this). A block is parsed once per source: after a reload, only the blocks
// whose source changed are drawn again. A ```mermaid block is a diagram
// (`Diagram.tsx`).

import { cleanup, computed, effect, List, type ListRef, openUrl, signal, Text, untracked, View } from "nsh";
import { TextView, type TextViewClasses } from "nsh/base";
import fs from "fs/promises";
import { relativeTo } from "./annotations/paths";
import { Diagram } from "./Diagram";
import type { LineChange } from "./diff";
import { blockAtLine, followBlock, type MdBlock, splitMarkdown } from "./markdown/blocks";
import { mermaidSource } from "./markdown/diagrams";
import { blockDocuments } from "./markdown/documents";
import { linkTarget } from "./markdown/links";

/** Asks the view to scroll to a heading (`n` tells two asks for the same one apart). */
export interface AnchorRequest {
  anchor: string;
  n: number;
}

/**
 * A document's typography: a comfortable measure, a proportional face, a
 * clear heading scale. Colors are the theme's tokens, so it reads in light and
 * dark mode.
 */
const CLASSES: TextViewClasses = {
  root: "text-[16px] leading-[27px] text-foreground",
  heading: "font-semibold text-foreground",
  heading1: "text-[30px] leading-[38px] pb-2 border-b border-border",
  heading2: "text-[24px] leading-[32px] pb-1.5 border-b border-border",
  heading3: "text-[20px] leading-[28px]",
  heading4: "text-[17px] leading-[26px]",
  heading5: "text-[15px] leading-[24px]",
  heading6: "text-[14px] leading-[22px] text-muted-foreground",
  blockquote: "text-muted-foreground",
  code: "font-mono text-[14px] rounded-sm bg-muted px-1",
  codeBlock: "rounded-md border border-border bg-muted/50",
  codeBlockCode: "font-mono text-[13.5px] leading-[21px]",
  tableCell: "px-3 py-1.5",
  tableHeaderCell: "font-semibold",
  tableHead: "bg-muted/60",
  link: "text-blue-600 dark:text-blue-400",
  rule: "border-border",
};

/** The room around a block: headings get more above them than below. */
function rowClass(b: MdBlock, first: boolean): string {
  if (b.kind !== "heading") return "pb-4";
  const level = /^ {0,3}(#{1,6})/.exec(b.source)?.[1].length ?? (/\n {0,3}=+\s*$/.test(b.source) ? 1 : 2);
  if (first) return "pb-4";
  return level <= 2 ? "pt-6 pb-4" : "pt-3 pb-3";
}

/** Whether a block holds a line a reload changed (a deletion marks the block it was in). */
function touches(b: MdBlock, changes: readonly LineChange[]): boolean {
  return changes.some(({ from, to }) => b.startLine <= Math.max(from, to - 1) && b.endLine >= from);
}

export function MarkdownView(props: {
  /** The file's absolute path. */
  file: string;
  /** The open folder: links and images resolve inside it. */
  root: string | null;
  text: string;
  /** The lines the last reload changed: their blocks are marked. */
  changedLines: readonly LineChange[];
  /** The source line to open at (from 0). */
  startLine?: number;
  /** A heading to scroll to. */
  anchor?: AnchorRequest | null;
  /** A link to another file of the folder was pressed: open it, then go to `anchor`. */
  onOpenFile?: (file: string, anchor: string | null) => void;
  /** The source line at the top of the view, as it scrolls. */
  onTopLine?: (line: number) => void;
}) {
  const docs = blockDocuments(props.file, props.root);
  const blocks = computed(() => {
    const next = splitMarkdown(props.text);
    docs.update(next);
    return next;
  });
  const changed = computed(() => {
    const changes = props.changedLines;
    return new Set(changes.length ? blocks().filter((b) => touches(b, changes)).map((b) => b.key) : []);
  });

  let list: ListRef | undefined;

  // The reading position: the block at the top of the view and how far into it.
  let top: { key: string; startLine: number; offset: number } | null = null;
  const measure = () => {
    const at = untracked(blocks);
    void list?.measureScrollPosition().then((p) => {
      if (!p || untracked(blocks) !== at) return;
      const b = at[p.index];
      if (!b) return;
      top = { key: b.key, startLine: b.startLine, offset: p.offset };
      props.onTopLine?.(b.startLine);
    });
  };

  // After a reload, the block that was at the top stays there (or, gone, the
  // one now at its source line).
  let shown: readonly MdBlock[] | null = null;
  effect(() => {
    const next = blocks();
    const before = shown;
    shown = next;
    const t = top;
    if (!before || before === next || !t) return;
    // Changed itself, it is found by the unchanged blocks around it: its old
    // line number means nothing once lines above it were added or removed.
    const index = followBlock(before, next, t.key);
    if (index < 0) return;
    setTimeout(() => list?.scrollToIndex({ index, viewOffset: -t.offset }), 0);
  });

  // A heading asked for: by a link in this file, or in the one that linked here.
  const notice = signal<string | null>(null);
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(noticeTimer));
  const showNotice = (text: string) => {
    clearTimeout(noticeTimer);
    notice.set(text);
    noticeTimer = setTimeout(() => notice.set(null), 3000);
  };

  const goTo = (anchor: string) => {
    untracked(blocks); // the documents follow the blocks as they are now
    const index = docs.headingIndex(anchor);
    if (index < 0) {
      showNotice(`No heading #${anchor} in this file`);
      return;
    }
    list?.scrollToIndex({ index, animated: false });
  };

  let anchorN = -1;
  effect(() => {
    const a = props.anchor;
    if (!a || a.n === anchorN) return;
    anchorN = a.n;
    setTimeout(() => goTo(a.anchor), 0);
  });

  const openLink = async (url: string) => {
    const target = linkTarget(url, props.file, props.root);
    switch (target.kind) {
      case "anchor":
        goTo(target.anchor);
        return;
      case "external":
        try {
          const r = await openUrl(target.url);
          if (!r.opened) showNotice(`Nothing opened ${target.url}`);
        } catch (e) {
          console.warn("openUrl", target.url, e);
          showNotice(`Cannot open ${target.url}`);
        }
        return;
      case "file": {
        const shownPath = (props.root ? relativeTo(props.root, target.path) : null) ?? target.path;
        try {
          const stats = await fs.stat(target.path);
          if (stats.isDirectory()) showNotice(`${shownPath} is a folder`);
          else props.onOpenFile?.(target.path, target.anchor);
        } catch {
          showNotice(`No file ${shownPath} in this folder`);
        }
        return;
      }
      default:
        showNotice(`Links outside the folder are not opened: ${url}`);
    }
  };

  const startIndex = untracked(() => (props.startLine ? Math.max(0, blockAtLine(blocks(), props.startLine)) : 0));

  return (
    <View class="flex-1 bg-background">
      <View testID="markdown-view" selectable class="flex-1">
        <List
          testID="markdown-list"
          ref={(r) => (list = r)}
          each={blocks()}
          keyExtractor={(b) => b.key}
          // Only when needed: scrolling to item 0 would hide the header's room above it.
          initialScrollIndex={startIndex > 0 ? startIndex : undefined}
          class="flex-1"
          header={<View class="h-10" />}
          footer={<View class="h-16" />}
          scrollEventThrottle={100}
          onScroll={measure}
        >
          {(b, i) => (
            <View class="w-full items-center px-10">
              <View class={`w-full max-w-[760px] ${rowClass(b(), i() === 0)}`}>
                <If
                  when={mermaidSource(b())}
                  else={
                    <TextView
                      document={docs.document(b())}
                      classes={CLASSES}
                      onLinkPress={(e) => void openLink(e.url)}
                    />
                  }
                >
                  {(source) => <Diagram source={source()} testID={`diagram:${b().startLine}`} />}
                </If>
                <If when={changed().has(b().key)}>
                  <View
                    testID={`md-changed:${b().startLine}`}
                    class="absolute -left-4 top-0 bottom-4 w-[3px] rounded-full bg-amber-500"
                  />
                </If>
              </View>
            </View>
          )}
        </List>
      </View>
      <If when={notice()}>
        {(text) => (
          <View class="absolute bottom-3 left-0 right-0 items-center">
            <Text testID="link-notice" class="rounded-sm bg-muted px-3 py-1 text-xs text-foreground">
              {text()}
            </Text>
          </View>
        )}
      </If>
    </View>
  );
}
