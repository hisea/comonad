// A rendered Markdown code block colored by the experimental highlighter.
// `TextView`'s `renderCodeBlock` replaces its own syntect rendering for TSX
// apps; this uses the same native parse and style runs as the code view.

import { cleanup, colorScheme, computed, effect, signal, Text, View } from "nsh";
import type { TextViewCodeBlock, TextViewInline } from "nsh/base";
import {
  type HighlightInfo,
  type HighlightRun,
  highlightDecorations,
  highlightTextColor,
  highlightTooLarge,
  openHighlight,
  type HighlightSession,
} from "../highlight";
import { highlighter } from "../settings";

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

/** The code block with each token in its theme's color, built from the runs. */
export function HighlightedCodeBlock(props: { block: TextViewCodeBlock; file: string }) {
  const runs = signal<HighlightRun[]>([]);
  const info = signal<HighlightInfo | null>(null);
  let session: HighlightSession | null = null;
  let generation = 0;
  let slices = 0;
  cleanup(() => {
    generation++;
    session?.finish();
    session = null;
  });
  effect(() => {
    const engine = highlighter();
    const code = props.block.code;
    const language = props.block.language ?? "";
    // Annotated code block: its content already carries the marks. Rendering
    // that is what keeps an annotation visible here.
    if (props.block.content?.length) {
      generation++;
      session?.finish();
      session = null;
      info.set(null);
      runs.set([]);
      return;
    }
    if (engine === "nsh" || language === "" || highlightTooLarge(code)) {
      generation++;
      session?.finish();
      session = null;
      info.set(null);
      runs.set([]);
      return;
    }
    const mine = ++generation;
    // The native language lookup takes a name or an extension; a fence names
    // its language, so it is given as one.
    const path = `block.${language}`;
    const timer = setTimeout(() => {
      const next = openHighlight(engine);
      session?.finish();
      session = next;
      void next
        .begin(path, code)
        .then((parsed) => {
          if (mine !== generation) {
            next.finish();
            return;
          }
          if (parsed.skipped) {
            next.finish();
            if (session === next) session = null;
            info.set(null);
            runs.set([]);
            return;
          }
          info.set(parsed);
          const from = 0;
          const to = Math.max(0, parsed.lines - 1);
          const request = ++slices;
          void next
            .slice(from, to)
            .then((part) => {
              if (mine === generation && request === slices && session === next) runs.set(part.runs);
            })
            .catch((e) => console.warn("highlight", e));
        })
        .catch((e) => console.warn("highlight", e));
    }, 30);
    return () => clearTimeout(timer);
  });

  const lines = computed((): StyledSpan[][] => {
    const content = props.block.content;
    if (content?.length) return styledLines(inlineSpans(content));
    const code = props.block.code.split("\n");
    const parsed = info();
    if (!parsed) return code.map((text) => [{ text, style: {} }]);
    const dark = colorScheme() === "dark";
    const decorations = highlightDecorations(runs(), parsed.styles, dark);
    const fallback = { color: highlightTextColor(parsed, dark) };
    return code.map((text, line) => {
      const here = decorations.filter((d) => d.range.start.line === line);
      const out: StyledSpan[] = [];
      let at = 0;
      for (const d of here) {
        const start = d.range.start.column;
        const end = d.range.end.column;
        if (start > at) out.push({ text: text.slice(at, start), style: fallback });
        out.push({ text: text.slice(start, end), style: (d.style as Record<string, unknown>) ?? {} });
        at = end;
      }
      if (at < text.length) out.push({ text: text.slice(at), style: fallback });
      return out.length > 0 ? out : [{ text: "", style: fallback }];
    });
  });

  return (
    <View class="rounded-md border border-border bg-muted/50 px-3 py-2">
      <View class="flex-col">
        <Each of={lines()}>
          {(line) => (
            <View class="flex-row">
              <Each of={line()}>
                {(span) => (
                  <Text class="font-mono text-[13.5px] leading-[21px] text-foreground" style={span().style}>
                    {span().text}
                  </Text>
                )}
              </Each>
            </View>
          )}
        </Each>
      </View>
    </View>
  );
}
