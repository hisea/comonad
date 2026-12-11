// A rendered Markdown code block colored by the experimental highlighter.
// `TextView`'s `renderCodeBlock` replaces its own syntect rendering for TSX
// apps; this uses the same native parse and style runs as the code view.

import { cleanup, colorScheme, computed, effect, signal, Text, View } from "nsh";
import type { TextViewCodeBlock, TextViewInline } from "nsh/base";
import {
  type HighlightInfo,
  type HighlightRun,
  highlightRunStyle,
  highlightTextColor,
  highlightTooLarge,
  openHighlight,
  type HighlightSession,
} from "../code/highlight";
import { highlighter } from "../app/settings";
import { codeInputStyle } from "../app/fonts";

/** Larger fences render plain: a Markdown block has no scroll window of its own. */
const MAX_MARKDOWN_FENCE_LINES = 2_000;

/** Whether `text` has more than `max` lines, without splitting all of it. */
function exceedsLines(text: string, max: number): boolean {
  return text.split("\n", max + 1).length > max;
}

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
    const annotated = (props.block.content?.length ?? 0) > 0;
    // Annotated content and an unlabelled fence have no code parse: an empty
    // text is enough to read the theme's foreground, while the content (or
    // the plain code) supplies the text.
    const themeOnly = annotated || language === "";
    // A new source or setting replaces everything this block knew.
    info.set(null);
    runs.set([]);
    generation++;
    session?.finish();
    session = null;
    if (engine === "nsh") return;
    if (!themeOnly && (highlightTooLarge(code) || exceedsLines(code, MAX_MARKDOWN_FENCE_LINES))) return;
    const mine = generation;
    const path = `block.${language || "txt"}`;
    const timer = setTimeout(() => {
      const next = openHighlight(engine);
      session = next;
      void next
        .begin(path, themeOnly ? "" : code)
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
          if (themeOnly) {
            next.finish();
            if (session === next) session = null;
            return;
          }
          const request = ++slices;
          void next
            .slice(0, Math.max(0, parsed.lines - 1))
            .then((part) => {
              if (mine !== generation || request !== slices) return;
              runs.set(part.runs);
              next.finish();
              if (session === next) session = null;
            })
            .catch((e) => console.warn("highlight", e));
        })
        .catch((e) => {
          next.finish();
          if (session === next) session = null;
          console.warn("highlight", e);
        });
    }, 30);
    return () => clearTimeout(timer);
  });

  const lines = computed((): StyledSpan[][] => {
    const content = props.block.content;
    const parsed = info();
    const dark = colorScheme() === "dark";
    const fallback: Record<string, unknown> = parsed ? { color: highlightTextColor(parsed, dark) } : {};
    if (content?.length) return styledLines(inlineSpans(content, fallback));
    const code = props.block.code.split("\n");
    if (!parsed) return code.map((text) => [{ text, style: {} }]);
    // One pass over the runs: a filter per source line is quadratic.
    const byLine: HighlightRun[][] = [];
    for (const run of runs()) {
      const line = byLine[run.line];
      if (line) line.push(run);
      else byLine[run.line] = [run];
    }
    return code.map((text, line) => {
      const here = byLine[line] ?? [];
      const out: StyledSpan[] = [];
      let at = 0;
      for (const run of here) {
        const start = run.start;
        const end = run.end;
        if (start > at) out.push({ text: text.slice(at, start), style: fallback });
        const token = parsed.styles[run.style];
        out.push({ text: text.slice(start, end), style: token ? highlightRunStyle(token, dark) : fallback });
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
                  <Text class="font-mono text-foreground" style={{ ...codeInputStyle(), ...span().style }}>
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
