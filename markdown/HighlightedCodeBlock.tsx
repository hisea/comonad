// A rendered Markdown code block colored by the experimental highlighter.
// `TextView`'s `renderCodeBlock` replaces its own syntect rendering for TSX
// apps; this uses the same native parse and style runs as the code view.

import { colorScheme, computed, effect, signal, Text, View } from "nsh";
import type { TextViewCodeBlock } from "nsh/base";
import {
  type HighlightInfo,
  type HighlightRun,
  highlightDecorations,
  openHighlight,
  type HighlightSession,
} from "../highlight";
import { highlighter } from "../settings";

/** The code block with each token in its theme's color, built from the runs. */
export function HighlightedCodeBlock(props: { block: TextViewCodeBlock; file: string }) {
  const runs = signal<HighlightRun[]>([]);
  const info = signal<HighlightInfo | null>(null);
  let session: HighlightSession | null = null;
  let generation = 0;
  let slices = 0;
  effect(() => {
    const engine = highlighter();
    const code = props.block.code;
    const language = props.block.language ?? "";
    if (engine === "nsh" || language === "") return;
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

  const lines = computed(() => {
    const code = props.block.code.split("\n");
    const parsed = info();
    if (!parsed) return code.map((text) => [{ text, style: {} as Record<string, unknown> }]);
    const decorations = highlightDecorations(runs(), parsed.styles, colorScheme() === "dark");
    return code.map((text, line) => {
      const here = decorations.filter((d) => d.range.start.line === line);
      const out: { text: string; style: Record<string, unknown> }[] = [];
      let at = 0;
      for (const d of here) {
        const start = d.range.start.column;
        const end = d.range.end.column;
        if (start > at) out.push({ text: text.slice(at, start), style: {} });
        out.push({ text: text.slice(start, end), style: (d.style as Record<string, unknown>) ?? {} });
        at = end;
      }
      if (at < text.length) out.push({ text: text.slice(at), style: {} });
      return out.length > 0 ? out : [{ text: "", style: {} }];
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
