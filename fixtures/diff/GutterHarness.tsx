// The diff view in a window of its own, for its gutter screenshots
// (`DiffScreenshots.test.tsx` with `--target macos`) and its scroll timing
// (`DiffScroll.test.tsx`): the app's folder cannot be given through a stand-in
// native module on a real platform as headless runs can.
//
// With `stats=1` it shows the scroll path's reading. The measurement count is
// not maintained by the diff code: the harness wraps the real editor and
// wrapper methods the view measures through, so a call added to the scroll
// path is counted even when it never touches a counter.

import { host, mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Window } from "nsh/desktop";
import fs from "fs/promises";
import { codeFontFamily, codeFontFeatures, codeFontLine, codeFontSize } from "../../src/app/fonts";
import { DiffText } from "../../src/diff/DiffText";

const OLD = String(host.params.old ?? "");
const NEW = String(host.params.new ?? "");
const PATH = String(host.params.path ?? "src/search/pathRank.test.ts");
const LAYOUT = host.params.layout === "split" ? "split" : "unified";
const STATS = host.params.stats === "1";
const work = { calls: 0, maxMs: 0, measures: 0 };
const workText = signal("");
const oldText = signal<string | null>(null);
const newText = signal<string | null>(null);

// The diff's latest cumulative count, and the spies' count; a reset makes the
// next reading start from here.
let reported = 0;
let measured = 0;
let baseCalls = 0;
let baseMeasures = 0;

const readWork = () => workText.set(`${work.calls}|${work.maxMs.toFixed(3)}|${work.measures}`);

const resetWork = () => {
  baseCalls = reported;
  baseMeasures = measured;
  work.calls = 0;
  work.maxMs = 0;
  work.measures = 0;
  readWork();
};

const wrapped = new WeakSet<object>();

/** Wraps `names` of `target` in place: each call counts one measure. */
const spy = (target: object | undefined, names: readonly string[]) => {
  if (!target || wrapped.has(target)) return;
  wrapped.add(target);
  const at = target as unknown as Record<string, unknown>;
  for (const name of names) {
    const original = at[name];
    if (typeof original !== "function") continue;
    at[name] = function (this: unknown, ...args: unknown[]) {
      measured++;
      work.measures = measured - baseMeasures;
      return (original as (...args: unknown[]) => unknown).apply(this, args);
    };
  }
};

void fs.readFile(OLD, "utf8").then((t) => oldText.set(t));
void fs.readFile(NEW, "utf8").then((t) => newText.set(t));

mount(() => (
  <Window id="main" title="Diff numbers">
    <View class="flex-1 bg-background">
      <If when={oldText() !== null && newText() !== null}>
        {() => (
          <DiffText
            oldValue={oldText()!}
            newValue={newText()!}
            path={PATH}
            layout={LAYOUT}
            fontFamily={codeFontFamily()}
            fontSize={codeFontSize()}
            lineHeight={codeFontLine()}
            fontFeatures={codeFontFeatures()}
            annotations={[]}
            annotationHeight={() => 0}
            renderAnnotation={() => <View />}
            onScrollWork={(w) => {
              reported = w.calls;
              work.calls = w.calls - baseCalls;
              if (w.lastMs > work.maxMs) work.maxMs = w.lastMs;
            }}
            onMeasureHandles={(handles) => {
              // The geometry the origin and the rows are read through. The
              // highlight's debounced `visibleRange` is not a row measure and
              // runs after the events, so it stays out of the guard.
              spy(handles.wrapper, ["measure"]);
              spy(handles.editor("old"), ["rangeBounds", "caretBounds", "scrollOffset"]);
              spy(handles.editor("new"), ["rangeBounds", "caretBounds", "scrollOffset"]);
            }}
          />
        )}
      </If>
      <If when={STATS}>
        <View class="absolute left-2 top-2 z-20 flex-row gap-1">
          <Button
            testID="show-gutter-stats"
            onPress={readWork}
            class="rounded-sm border border-border bg-popover px-2 py-1"
          >
            <Text testID="gutter-stats" class="text-(length:--text-xs) leading-[1.3333] text-foreground">
              {workText()}
            </Text>
          </Button>
          <Button
            testID="reset-gutter-stats"
            onPress={resetWork}
            class="rounded-sm border border-border bg-popover px-2 py-1"
          >
            <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">Reset</Text>
          </Button>
        </View>
      </If>
    </View>
  </Window>
));
