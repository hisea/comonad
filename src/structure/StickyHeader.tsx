// The sticky header: the first lines of the definitions that hold the line at
// the top of the code view, pinned over it, outermost first. A press goes to
// that definition.

import { computed, Text, View } from "nsh";
import { Button } from "nsh/base";
import type { OutlineSymbol } from "comonad-native";
import { codeFontFamily, codeFontLine, codeFontSize } from "../app/fonts";

/** The most lines pinned: the innermost ones when there are more. */
export const STICKY_LIMIT = 5;

/** The kinds that open a scope worth naming. */
const SCOPES = new Set([
  "module",
  "class",
  "struct",
  "enum",
  "interface",
  "trait",
  "impl",
  "function",
  "method",
  "macro",
  "heading",
  "selector",
  "element",
  "key",
]);

/** The definitions whose first line is above `top` and which reach it, outermost first. */
function holding(symbols: readonly OutlineSymbol[], top: number): OutlineSymbol[] {
  const found: OutlineSymbol[] = [];
  for (const s of symbols) {
    if (s.startLine >= top) break;
    if (s.endLine >= top && s.line < top && SCOPES.has(s.kind)) found.push(s);
  }
  return found.slice(-STICKY_LIMIT);
}

/**
 * The scopes to pin when line `top` is first in view. The header covers as
 * many lines as it shows, so the line that matters is the first one under it.
 */
export function stickyScopes(symbols: readonly OutlineSymbol[], top: number): OutlineSymbol[] {
  if (top <= 0) return [];
  let found = holding(symbols, top);
  for (let i = 0; i < STICKY_LIMIT; i++) {
    const next = holding(symbols, top + found.length);
    if (next.length <= found.length) break;
    found = next;
  }
  return found;
}

export function StickyHeader(props: {
  symbols: readonly OutlineSymbol[];
  topLine: number;
  lines: readonly string[];
  onGo: (line: number, column: number) => void;
}) {
  const scopes = computed(() => stickyScopes(props.symbols, props.topLine));
  return (
    <If when={scopes().length > 0}>
      <View testID="sticky-header" class="absolute left-0 right-3 top-0 z-10 border-b border-border bg-background">
        <Each of={scopes()}>
          {(scope) => (
            <Button
              testID={`sticky:${scope().name}`}
              accessibilityLabel={`${scope().kind} ${scope().name}, line ${scope().line + 1}`}
              focusable={false}
              onPress={() => props.onGo(scope().line, scope().column)}
              class="w-full flex-row items-center gap-2 px-2 text-left hover:bg-accent"
              style={{ height: codeFontLine() }}
            >
              <Text
                class="w-9 flex-none text-right tabular-nums text-muted-foreground"
                style={{ fontFamily: codeFontFamily() ?? undefined, fontSize: codeFontSize() }}
              >
                {`${scope().line + 1}`}
              </Text>
              <Text
                class="min-w-0 flex-1 line-clamp-1 whitespace-pre text-foreground"
                style={{ fontFamily: codeFontFamily() ?? undefined, fontSize: codeFontSize() }}
              >
                {(props.lines[scope().line] ?? "").replace(/\t/g, "    ")}
              </Text>
            </Button>
          )}
        </Each>
      </View>
    </If>
  );
}
