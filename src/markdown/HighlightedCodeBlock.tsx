// A rendered Markdown code block colored by giallo. `TextView`'s
// `renderCodeBlock` replaces its own syntect rendering for TSX apps; this
// uses the same native parse and style runs as the code view.
//
// A long fence is windowed: the parse stays in Rust and only the rows in the
// fence's own viewport (plus some) cross into QuickJS. A short one asks for
// all its runs once. Either way the session is finished when the block
// unmounts or its text or theme changes.
//
// The block is as wide as the column. A line longer than that scrolls inside
// it, or wraps when "Wrap lines" is on (`CodeButtons.tsx`); Copy takes the
// block's source text. With nsh's own highlighter the code is a `TextView`'s,
// in the same frame.

import { cleanup, colorScheme, computed, effect, type JSX, List, type ListRef, Scroll, signal, Text, untracked, View, linkedSignal } from "nsh";
import { themedScrollbar } from "../app/scrollbars";
import { TextView, type TextViewCodeBlock, type TextViewInline } from "nsh/base";
import {
  type HighlightInfo,
  type HighlightRun,
  highlightRunStyle,
  highlightTextColor,
  highlightTooLarge,
  openHighlight,
  type HighlightSession,
} from "../code/highlight";
import { activeThemeId, highlighter } from "../app/settings";
import { themeById } from "../app/theme";
import { codeInputStyle, codeFontLine, readingTextStyles } from "../app/fonts";
import { CodeButtons, CopyButton, WrapButton, wrapLines } from "./CodeButtons";

/** Fences up to this many lines ask for all their runs at once; longer ones window. */
const SHORT_FENCE_LINES = 120;
/** Lines kept beyond each edge of a long fence's viewport. */
const OVERSCAN = 20;
/** The tallest a long fence grows before it scrolls on its own (points). */
const MAX_FENCE_HEIGHT = 420;

/** One styled piece of a code block line. */
type StyledSpan = { text: string; style: Record<string, unknown> };

/** `base` with `extra` over it, joining text decorations instead of replacing them. */
function mergeStyle(base: Record<string, unknown>, extra: Record<string, unknown>): Record<string, unknown> {
  const out = { ...base, ...extra };
  const first = typeof base.textDecorationLine === "string" ? base.textDecorationLine : "";
  const second = typeof extra.textDecorationLine === "string" ? extra.textDecorationLine : "";
  if (first && second && first !== second) {
    const parts = [...first.split(" "), ...second.split(" ")].filter((p, i, all) => p && all.indexOf(p) === i);
    out.textDecorationLine = parts.join(" ");
  }
  return out;
}

/** Flattens `TextViewCodeBlock.content` (annotations' inline marks) to styled text. */
function inlineSpans(nodes: readonly TextViewInline[], inherited: Record<string, unknown> = {}): StyledSpan[] {
  const out: StyledSpan[] = [];
  for (const node of nodes) {
    switch (node.type) {
      case "text":
        out.push({ text: node.text, style: inherited });
        break;
      case "strong":
        out.push(...inlineSpans(node.content, mergeStyle(inherited, { fontWeight: "bold" })));
        break;
      case "emphasis":
        out.push(...inlineSpans(node.content, mergeStyle(inherited, { fontStyle: "italic" })));
        break;
      case "strikethrough":
        out.push(...inlineSpans(node.content, mergeStyle(inherited, { textDecorationLine: "line-through" })));
        break;
      case "underline":
        out.push(...inlineSpans(node.content, mergeStyle(inherited, { textDecorationLine: "underline" })));
        break;
      case "highlight":
        out.push(...inlineSpans(node.content, { ...inherited, backgroundColor: node.color }));
        break;
      case "textStyle":
        out.push(...inlineSpans(node.content, { ...inherited, color: node.color }));
        break;
      case "link":
        out.push(...inlineSpans(node.content, inherited));
        break;
      case "code":
        out.push({ text: node.code, style: inherited });
        break;
      case "keyboard":
        out.push({ text: node.text, style: inherited });
        break;
      case "break":
        out.push({ text: "\n", style: inherited });
        break;
      default:
        // Images, formulas, custom nodes and footnotes do not occur in a code
        // block's content; leave them out rather than guess their text.
        break;
    }
  }
  return out;
}

/** `spans` cut at line breaks, one array of spans per line. */
function styledLines(spans: readonly StyledSpan[]): StyledSpan[][] {
  const lines: StyledSpan[][] = [[]];
  for (const span of spans) {
    const parts = span.text.split("\n");
    parts.forEach((text, i) => {
      if (i > 0) lines.push([]);
      if (text) lines[lines.length - 1].push({ text, style: span.style });
    });
  }
  return lines;
}

/** The runs of `runs` by line, in one pass. */
function runsByLine(runs: readonly HighlightRun[]): HighlightRun[][] {
  const byLine: HighlightRun[][] = [];
  for (const run of runs) {
    const line = byLine[run.line];
    if (line) line.push(run);
    else byLine[run.line] = [run];
  }
  return byLine;
}

/** One line of code split into its styled pieces. */
function lineSpans(
  text: string,
  runs: readonly HighlightRun[],
  styles: readonly HighlightInfo["styles"][number][],
  dark: boolean,
  fallback: Record<string, unknown>,
): StyledSpan[] {
  const out: StyledSpan[] = [];
  let at = 0;
  for (const run of runs) {
    if (run.start > at) out.push({ text: text.slice(at, run.start), style: fallback });
    const token = styles[run.style];
    out.push({ text: text.slice(run.start, run.end), style: token ? highlightRunStyle(token, dark) : fallback });
    at = run.end;
  }
  if (at < text.length) out.push({ text: text.slice(at), style: fallback });
  return out.length > 0 ? out : [{ text: "", style: fallback }];
}

/** The code block with each token in its theme's color, built from the runs. */
export function HighlightedCodeBlock(props: { block: TextViewCodeBlock; file: string }) {
  const viewport = signal(MAX_FENCE_HEIGHT);
  let session: HighlightSession | null = null;
  let generation = 0;
  let slices = 0;

  const code = () => props.block.code;
  const language = () => props.block.language ?? "";
  const annotated = () => (props.block.content?.length ?? 0) > 0;
  const themeOnly = () => annotated() || language() === "";
  // What this block highlights: a new source, theme or setting replaces everything it knew.
  const wanted = computed(() => {
    const lang = language();
    return {
      engine: highlighter(),
      theme: themeById(activeThemeId()).syntax,
      source: code(),
      lang,
      themeOnlyBlock: annotated() || lang === "",
    };
  });
  const runs = linkedSignal((): HighlightRun[] => {
    wanted();
    return [];
  });
  const info = linkedSignal((): HighlightInfo | null => {
    wanted();
    return null;
  });
  const top = linkedSignal(() => {
    wanted();
    wrapLines();
    return 0;
  });
  const codeLines = computed(() => code().split("\n"));
  const windowed = () => !themeOnly() && codeLines().length > SHORT_FENCE_LINES;
  const rowHeight = () => Math.max(1, codeFontLine());

  cleanup(() => {
    generation++;
    session?.finish();
    session = null;
  });

  /** The line window a long fence asks for; short fences and theme-only blocks get all. */
  const window = (): [number, number] => {
    const total = codeLines().length;
    if (!windowed()) return [0, Math.max(0, total - 1)];
    const height = Math.max(rowHeight(), viewport());
    const first = Math.max(0, Math.floor(top() / rowHeight()) - OVERSCAN);
    const last = Math.min(total - 1, Math.ceil((top() + height) / rowHeight()) + OVERSCAN);
    return [first, Math.max(first, last)];
  };

  const requestSlice = () => {
    const parsed = info();
    const active = session;
    if (!parsed || !active) return;
    const [first, last] = window();
    const mine = ++slices;
    void active
      .slice(first, last)
      .then((part) => {
        if (mine !== slices || session !== active) return;
        runs.set(part.runs);
        // A short fence has all it needs; a long one keeps its session for the next window.
        if (!windowed()) {
          active.finish();
          if (session === active) session = null;
        }
      })
      .catch((e) => console.warn("highlight", e));
  };

  effect(() => {
    const { engine, theme, source, lang, themeOnlyBlock } = wanted();
    generation++;
    slices++;
    session?.finish();
    session = null;
    if (engine === "nsh") return;
    if (!themeOnlyBlock && highlightTooLarge(source)) return;
    const mine = generation;
    const timer = setTimeout(() => {
      const next = openHighlight(theme);
      session = next;
      void next
        .begin(`block.${lang || "txt"}`, themeOnlyBlock ? "" : source)
        .then((parsed) => {
          if (mine !== generation) {
            next.finish();
            return;
          }
          if (parsed.skipped) {
            next.finish();
            if (session === next) session = null;
            return;
          }
          info.set(parsed);
          requestSlice();
        })
        .catch((e) => {
          next.finish();
          if (session === next) session = null;
          console.warn("highlight", e);
        });
    }, 30);
    return () => {
      clearTimeout(timer);
      generation++;
      session?.finish();
      session = null;
    };
  });

  // Wrapping or not is a new view, at the top: the window of a long fence goes there too.
  effect(() => {
    wrapLines();
    untracked(requestSlice);
  });

  const dark = computed(() => colorScheme() === "dark");
  const fallback = computed((): Record<string, unknown> => {
    const parsed = info();
    return parsed ? { color: highlightTextColor(parsed, dark()) } : {};
  });
  const annotatedLines = computed(() => {
    const content = props.block.content;
    if (!content?.length) return null;
    return styledLines(inlineSpans(content, fallback()));
  });
  const rows = computed((): StyledSpan[][] => {
    const content = annotatedLines();
    if (content) return content;
    const all = codeLines();
    const parsed = info();
    const [first, last] = window();
    if (!parsed) return all.slice(first, last + 1).map((text) => [{ text, style: {} }]);
    const byLine = runsByLine(runs());
    const out: StyledSpan[][] = [];
    for (let line = first; line <= last; line++) {
      out.push(lineSpans(all[line] ?? "", byLine[line] ?? [], parsed.styles, dark(), fallback()));
    }
    return out;
  });
  const first = computed(() => (annotatedLines() || !windowed() ? 0 : window()[0]));

  // A short fence is one selectable Text, as TextView's own code block was:
  // its newlines and annotation marks stay together. A long one draws only
  // its visible rows, each a line of its own.
  const textClass = () => `font-mono text-foreground ${wrapLines() ? "" : "whitespace-nowrap"}`;

  const shortContent = () => (
    <Text class={textClass()} style={codeInputStyle()}>
      <Each of={rows()}>
        {(line, i) => (
          <>
            <If when={i() > 0}>
              <Text>{"\n"}</Text>
            </If>
            <Each of={line()}>{(span) => <Text style={span().style}>{span().text}</Text>}</Each>
          </>
        )}
      </Each>
    </Text>
  );

  // The longest line of a long fence, drawn with no height: it keeps the width
  // to scroll the same whichever rows are drawn.
  const longest = computed(() => codeLines().reduce((a, b) => (b.length > a.length ? b : a), ""));

  const longContent = () => (
    <>
      <If when={windowed()}>
        <View class="overflow-hidden select-none" accessibilityElementsHidden style={{ height: 0 }}>
          <Text class="font-mono whitespace-nowrap" style={codeInputStyle()}>
            {longest()}
          </Text>
        </View>
      </If>
      <If when={first() > 0}>
        <View style={{ height: first() * rowHeight() }} />
      </If>
      <Each of={rows()}>
        {(line) => (
          <View class="flex-row" style={{ height: rowHeight() }}>
            <Text class="font-mono whitespace-nowrap text-foreground" style={codeInputStyle()}>
              <Each of={line()}>{(span) => <Text style={span().style}>{span().text}</Text>}</Each>
            </Text>
          </View>
        )}
      </Each>
      <If when={first() + rows().length < codeLines().length}>
        <View style={{ height: (codeLines().length - first() - rows().length) * rowHeight() }} />
      </If>
    </>
  );

  // A long fence that wraps: its rows are as tall as they wrap to, so a list
  // places them, and the window follows the row at the top.
  const wrappedRows = () => {
    let list: ListRef | undefined;
    const numbers = computed(() => codeLines().map((_, i) => i));
    const colored = computed(() => runsByLine(runs()));
    const spans = (line: number): StyledSpan[] => {
      const text = codeLines()[line] ?? "";
      const parsed = info();
      return parsed ? lineSpans(text, colored()[line] ?? [], parsed.styles, dark(), fallback()) : [{ text, style: {} }];
    };
    return (
      <List
        testID="markdown-code-scroll"
        ref={(r) => (list = r)}
        scrollbar={themedScrollbar()}
        each={numbers()}
        keyExtractor={(line) => String(line)}
        estimatedItemSize={rowHeight()}
        style={{ height: MAX_FENCE_HEIGHT }}
        scrollEventThrottle={16}
        onScroll={() =>
          void list?.measureScrollPosition().then((p) => {
            if (!p) return;
            top.set(p.index * rowHeight());
            requestSlice();
          })
        }
      >
        {(line) => (
          <View class="px-3" style={{ minHeight: rowHeight() }}>
            <Text class="font-mono text-foreground" style={codeInputStyle()}>
              <Each of={spans(line())}>{(span) => <Text style={span().style}>{span().text}</Text>}</Each>
            </Text>
          </View>
        )}
      </List>
    );
  };

  const body = () => (
    <View testID="markdown-code-body" class="px-3 py-2">
      <If when={windowed()}>
        <Scroll
          testID="markdown-code-scroll"
          scrollbar={themedScrollbar()}
          class="flex-col"
          style={{ maxHeight: MAX_FENCE_HEIGHT }}
          scrollEventThrottle={16}
          onScroll={(e) => {
            top.set(e.offset.y);
            viewport.set(e.size.height);
            requestSlice();
          }}
        >
          {longContent()}
        </Scroll>
      </If>
      <If when={!windowed() && annotatedLines() !== null}>
        <View class="flex-col">
          <If when={wrapLines()} else={longContent()}>
            {shortContent()}
          </If>
        </View>
      </If>
      <If when={!windowed() && annotatedLines() === null}>
        <View class="flex-col">{shortContent()}</View>
      </If>
    </View>
  );

  // nsh's own highlighter colors its own code block: this one only frames it.
  const plain = () => (
    <View testID="markdown-code-body">
      <TextView
        document={{ blocks: [{ type: "codeBlock", ...props.block, wrap: wrapLines() }] }}
        classes={{ codeBlock: "border-0 bg-transparent", codeBlockCode: "font-mono px-3 py-2" }}
        styles={readingTextStyles()}
        codeBlockScrollbar={false}
      />
    </View>
  );

  /** `content` at the block's width: scrolling sideways, or wrapped within it. */
  const framed = (content: () => JSX.Element) => (
    <If
      when={wrapLines()}
      else={
        <Scroll horizontal testID="markdown-code-hscroll" scrollbar={themedScrollbar()}>
          {content()}
        </Scroll>
      }
    >
      {content()}
    </If>
  );

  return (
    <View testID="markdown-code" class="group rounded-md border border-border bg-muted/50">
      <If
        when={highlighter() === "nsh"}
        else={
          <If when={windowed() && wrapLines()} else={framed(body)}>
            <View class="py-2">{wrappedRows()}</View>
          </If>
        }
      >
        {framed(plain)}
      </If>
      <CodeButtons>
        <WrapButton testID="markdown-code-wrap" />
        <CopyButton testID="markdown-code-copy" text={code} />
      </CodeButtons>
    </View>
  );
}
