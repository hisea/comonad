// A Mermaid diagram in a Markdown file, drawn as operad-desktop draws them:
// in a rounded card, scaled down to fit, in the light or dark theme the system
// shows, with its source a press away.
//
// Mermaid is a web library, so it runs in a web view: one hidden web view for
// the whole app (`DiagramEngineView`), loaded with the bundled mermaid the
// first time a diagram is shown, draws each diagram to an SVG, one at a time.
// Each card shows its SVG in a small web view of its own, which has no mermaid
// in it and tells the card how tall the picture is.

import { Clipboard, cleanup, colorScheme, computed, effect, signal, Text, untracked, View, WebView, type WebViewRef } from "nsh";
import { Button } from "nsh/base";
import {
  type DiagramEngine,
  diagramQueue,
  type DrawResult,
  enginePage,
  naturalHeight,
  picturePage,
  postedHeight,
} from "./diagrams";
import mermaidUrl from "../../vendor/mermaid/mermaid.min.js?url";
import { activeThemeId } from "../app/settings";
import { codeInputStyle } from "../app/fonts";
import { scaledSize, zoomLevel } from "../app/zoom";

// The engine: a hidden web view, made the first time a diagram is drawn.

/** Whether a diagram was asked for: the engine's web view exists only then. */
const wanted = signal(false);
/** The engine's page, once mermaid is read. */
const enginePageHtml = signal<string | null>(null);
let engineView: WebViewRef | undefined;
let ready: Promise<void> | null = null;
let settleReady: { resolve: () => void; reject: (e: Error) => void } | null = null;

function engineFailed(message: string) {
  settleReady?.reject(new Error(message));
  settleReady = null;
  // The next diagram tries again from the start.
  ready = null;
  enginePageHtml.set(null);
  wanted.set(false);
}

function engineReady(): Promise<void> {
  if (ready) return ready;
  ready = new Promise<void>((resolve, reject) => (settleReady = { resolve, reject }));
  wanted.set(true);
  void (async () => {
    if (!(await WebView.available())) throw new Error("Diagrams need a web view, which is not available here");
    const response = await fetch(mermaidUrl);
    if (!response.ok) throw new Error(`Cannot read mermaid (${response.status})`);
    enginePageHtml.set(enginePage(await response.text()));
  })().catch((e: unknown) => engineFailed(e instanceof Error ? e.message : String(e)));
  return ready;
}

/** What the page's `comonadDraw` resolved with, checked: it comes from a web page. */
function drawResult(value: unknown): DrawResult {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const v = value as { svg?: unknown; error?: unknown };
    if (typeof v.svg === "string") return { svg: v.svg };
    if (typeof v.error === "string") return { error: v.error };
  }
  throw new Error("The diagram engine answered with no diagram");
}

const engine: DiagramEngine = {
  async draw(source, dark) {
    await engineReady();
    const view = engineView;
    if (!view) throw new Error("The diagram engine is gone");
    const r = await view.evaluate(`comonadDraw(${JSON.stringify(source)}, ${dark})`, { timeout: 30000 });
    return drawResult(r.value);
  },
};

const queue = diagramQueue(engine);

/**
 * The hidden web view that draws the diagrams, for the whole app: nothing
 * until a diagram is shown. It sits behind the app's views and takes no input.
 */
export function DiagramEngineView() {
  return (
    <If when={wanted() ? enginePageHtml() : null}>
      {(html) => (
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={{ position: "absolute", left: 0, top: 0, width: 800, height: 600, opacity: 0, pointerEvents: "none" }}
        >
          <WebView
            ref={(r) => (engineView = r)}
            html={html()}
            scrollable={false}
            allowNavigation={[]}
            onLoad={() => {
              settleReady?.resolve();
              settleReady = null;
            }}
            onError={(e) => engineFailed(e.message || "The diagram engine stopped")}
            class="flex-1"
          />
        </View>
      )}
    </If>
  );
}

// A diagram's card.

type Drawn =
  | { readonly state: "drawing" }
  | { readonly state: "drawn"; readonly svg: string }
  | { readonly state: "failed"; readonly message: string };

/** A drawn diagram: a web view as tall as the picture, which it reports as it lays out. */
function Picture(props: { svg: string; testID: string }) {
  // Until the page reports, the picture's own height at this zoom: right
  // unless it is scaled down. It is kept across a theme switch, so the card
  // does not jump.
  const natural = naturalHeight(props.svg) ?? 160;
  const height = signal(scaledSize(natural, untracked(zoomLevel)));
  effect(() => height.set(scaledSize(natural, zoomLevel())));
  const html = computed(() => picturePage(props.svg, zoomLevel()));
  return (
    <WebView
      testID={props.testID}
      html={html()}
      scrollable={false}
      allowNavigation={[]}
      onMessage={(e) => {
        const h = postedHeight(e.data);
        if (h !== null) height.set(h);
      }}
      style={{ width: "100%", height: height() }}
    />
  );
}

function CardButton(props: { testID: string; label: string; onPress: () => void }) {
  return (
    <Button
      testID={props.testID}
      onPress={props.onPress}
      class="rounded-md border border-border bg-background px-2 py-0.5 hover:bg-accent"
    >
      <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">{props.label}</Text>
    </Button>
  );
}

/**
 * A ```mermaid block. The source shows until the diagram is drawn, and stays
 * when it cannot be, with Mermaid's message. A new source or a theme switch
 * draws it again; an unchanged one comes from the queue's cache.
 */
export function Diagram(props: {
  source: string;
  testID: string;
  /** Find's query is in the source: a match, or the match gone to. The picture cannot show where, so the card says it. */
  found?: "match" | "current" | null;
}) {
  const drawn = signal<Drawn>({ state: "drawing" });
  const showSource = signal(false);
  const copied = signal<"copied" | "failed" | null>(null);

  let shownSource: string | null = null;
  effect(() => {
    const source = props.source;
    const dark = colorScheme() === "dark";
    const theme = activeThemeId();
    // A new source: the old diagram or message must not stay. A theme switch
    // keeps the diagram until the other theme's is drawn.
    if (source !== shownSource) {
      shownSource = source;
      drawn.set({ state: "drawing" });
      showSource.set(false);
    }
    let live = true;
    void queue.draw(source, dark, theme).then((r) => {
      if (!live) return;
      drawn.set("svg" in r ? { state: "drawn", svg: r.svg } : { state: "failed", message: r.error });
    });
    return () => {
      live = false;
    };
  });

  let copiedTimer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(copiedTimer));
  const copy = async () => {
    let result: "copied" | "failed";
    try {
      result = (await Clipboard.writeText(props.source)) === "failed" ? "failed" : "copied";
    } catch {
      result = "failed";
    }
    copied.set(result);
    clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => copied.set(null), 1500);
  };

  const svg = () => {
    const d = drawn();
    return d.state === "drawn" && !showSource() ? d.svg : null;
  };
  const failure = () => {
    const d = drawn();
    return d.state === "failed" ? d.message : null;
  };

  return (
    <View
      testID={props.testID}
      accessibilityLabel="Mermaid diagram"
      accessibilityState={{ selected: props.found === "current" }}
      class={`rounded-lg border bg-muted/50 px-3 py-2.5 ${
        props.found === "current" ? "border-orange-500 ring-2 ring-orange-500/60" : props.found ? "border-amber-500/70" : "border-border"
      }`}
    >
      <If when={props.found}>
        <Text testID={`${props.testID}-found`} class="mb-1.5 pr-20 text-(length:--text-xs) leading-[1.3333] text-amber-700 dark:text-amber-300">
          Found in the diagram's source
        </Text>
      </If>
      <If when={failure()}>
        {(message) => (
          <Text testID={`${props.testID}-error`} class="mb-2 pr-20 text-(length:--text-code-small) leading-[1.4615] text-red-600 dark:text-red-400">
            {`Could not draw the diagram: ${message()}`}
          </Text>
        )}
      </If>
      <If
        when={svg()}
        else={
          <Text testID={`${props.testID}-source`} class="pr-20 font-mono text-foreground" style={codeInputStyle()}>
            {props.source}
          </Text>
        }
      >
        {(s) => (
          <View class="pr-20">
            <Picture svg={s()} testID={`${props.testID}-picture`} />
          </View>
        )}
      </If>
      <If when={drawn().state === "drawn"}>
        <View class="mt-2 flex-row">
          <CardButton
            testID={`${props.testID}-toggle`}
            label={showSource() ? "Show diagram" : "Show source"}
            onPress={() => showSource.update((on) => !on)}
          />
        </View>
      </If>
      <View class="absolute right-2 top-2">
        <CardButton
          testID={`${props.testID}-copy`}
          label={copied() === "copied" ? "Copied" : copied() === "failed" ? "Cannot copy" : "Copy"}
          onPress={() => void copy()}
        />
      </View>
    </View>
  );
}
