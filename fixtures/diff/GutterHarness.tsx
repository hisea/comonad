// The diff view in a window of its own, for its gutter screenshots
// (`DiffScreenshots.test.tsx` with `--target macos`): the app's folder cannot
// be given through a stand-in native module on a real platform as headless
// runs can.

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
              work.calls = w.calls;
              work.maxMs = w.maxMs;
              work.measures = w.measures;
            }}
          />
        )}
      </If>
      <If when={STATS}>
        <View class="absolute right-2 top-2 z-20">
          <Button
            testID="show-gutter-stats"
            onPress={() => workText.set(`${work.calls}|${work.maxMs}|${work.measures}`)}
            class="rounded-sm border border-border bg-popover px-2 py-1"
          >
            <Text testID="gutter-stats" class="text-(length:--text-xs) leading-[1.3333] text-foreground">
              {workText()}
            </Text>
          </Button>
        </View>
      </If>
    </View>
  </Window>
));
