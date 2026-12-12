import { expect } from "nsh/test";
import { splitMarkdown } from "./blocks";
import {
  type DiagramEngine,
  diagramQueue,
  type DrawResult,
  enginePage,
  mermaidSource,
  naturalHeight,
  picturePage,
  postedHeight,
  scriptText,
} from "./diagrams";
import { test } from "../testing/testing";

/** The Mermaid sources of the blocks of `text`, `null` for the other blocks. */
const sources = (text: string) => splitMarkdown(text).map(mermaidSource);

test("a ```mermaid block is a diagram, without its fences", () => {
  expect(sources("# T\n\n```mermaid\ngraph TD\n  A --> B\n```\n\ntext\n")).toEqual([null, "graph TD\n  A --> B", null]);
  // Tildes, a longer fence, words after the language, any case.
  expect(sources("~~~mermaid\nA\n~~~")).toEqual(["A"]);
  expect(sources("````Mermaid title\nA\n````")).toEqual(["A"]);
  expect(sources("```mermaid {theme: dark}\nA\n```")).toEqual(["A"]);
});

test("other code blocks are not diagrams", () => {
  expect(sources("```ts\nconst a = 1;\n```")).toEqual([null]);
  expect(sources("```\ngraph TD\n```")).toEqual([null]);
  expect(sources("```mermaidx\nA\n```")).toEqual([null]);
  expect(sources("    graph TD\n    A --> B")).toEqual([null]);
  expect(sources("mermaid\n\ntext")).toEqual([null, null]);
});

test("an unclosed fence runs to the end; an indented fence's indent is taken off", () => {
  expect(sources("```mermaid\ngraph TD\n  A --> B")).toEqual(["graph TD\n  A --> B"]);
  expect(sources("  ```mermaid\n  graph TD\n    A --> B\n  ```")).toEqual(["graph TD\n  A --> B"]);
});

/** An engine whose draws the test settles, recording how many run at once. */
function fakeEngine() {
  const calls: { source: string; dark: boolean; settle: (r: DrawResult | Error) => void }[] = [];
  let running = 0;
  let most = 0;
  const engine: DiagramEngine = {
    draw: (source, dark) =>
      new Promise<DrawResult>((resolve, reject) => {
        running++;
        most = Math.max(most, running);
        calls.push({
          source,
          dark,
          settle: (r) => {
            running--;
            if (r instanceof Error) reject(r);
            else resolve(r);
          },
        });
      }),
  };
  return { engine, calls, most: () => most };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

test("diagrams are drawn one at a time, in order", async () => {
  const f = fakeEngine();
  const q = diagramQueue(f.engine);
  const results: DrawResult[] = [];
  const all = ["a", "b", "c"].map((s) => q.draw(s, false).then((r) => results.push(r)));
  await tick();
  expect(f.calls.map((c) => c.source)).toEqual(["a"]);
  f.calls[0].settle({ svg: "<svg>a</svg>" });
  await tick();
  expect(f.calls.map((c) => c.source)).toEqual(["a", "b"]);
  // A diagram that cannot be drawn does not stop the ones after it.
  f.calls[1].settle({ error: "Parse error" });
  await tick();
  f.calls[2].settle({ svg: "<svg>c</svg>" });
  await Promise.all(all);
  expect(results).toEqual([{ svg: "<svg>a</svg>" }, { error: "Parse error" }, { svg: "<svg>c</svg>" }]);
  expect(f.most()).toBe(1);
});

test("a diagram already drawn in that theme is not drawn again", async () => {
  const f = fakeEngine();
  const q = diagramQueue(f.engine);
  const first = q.draw("graph TD", false);
  // Asked again while it is drawn: the same draw.
  const again = q.draw("graph TD", false);
  await tick();
  f.calls[0].settle({ svg: "<svg/>" });
  expect(await first).toEqual({ svg: "<svg/>" });
  expect(await again).toEqual({ svg: "<svg/>" });
  expect(await q.draw("graph TD", false)).toEqual({ svg: "<svg/>" });
  expect(q.draws()).toBe(1);
  // The other theme is another drawing; switching back is not.
  const dark = q.draw("graph TD", true);
  await tick();
  expect(f.calls[1]).toMatchObject({ source: "graph TD", dark: true });
  f.calls[1].settle({ svg: "<svg dark/>" });
  expect(await dark).toEqual({ svg: "<svg dark/>" });
  expect(await q.draw("graph TD", false)).toEqual({ svg: "<svg/>" });
  expect(q.draws()).toBe(2);
  // Mermaid's message for a source is kept too.
  const bad = q.draw("graph", false);
  await tick();
  f.calls[2].settle({ error: "Parse error" });
  expect(await bad).toEqual({ error: "Parse error" });
  expect(await q.draw("graph", false)).toEqual({ error: "Parse error" });
  expect(q.draws()).toBe(3);
});

test("a new color theme draws the same diagram again", async () => {
  const f = fakeEngine();
  const q = diagramQueue(f.engine);
  const first = q.draw("graph TD", false, "comonad");
  await tick();
  f.calls[0].settle({ svg: "<svg comonad/>" });
  expect(await first).toEqual({ svg: "<svg comonad/>" });
  expect(await q.draw("graph TD", false, "comonad")).toEqual({ svg: "<svg comonad/>" });
  expect(q.draws()).toBe(1);
  // The same source and appearance, another theme: Mermaid's colors changed.
  const second = q.draw("graph TD", false, "github");
  await tick();
  f.calls[1].settle({ svg: "<svg github/>" });
  expect(await second).toEqual({ svg: "<svg github/>" });
  expect(q.draws()).toBe(2);
});

test("an engine failure gives its message, and the next ask tries again", async () => {
  const f = fakeEngine();
  const q = diagramQueue(f.engine);
  const first = q.draw("graph TD", false);
  await tick();
  f.calls[0].settle(new Error("No web view"));
  expect(await first).toEqual({ error: "No web view" });
  const second = q.draw("graph TD", false);
  await tick();
  f.calls[1].settle({ svg: "<svg/>" });
  expect(await second).toEqual({ svg: "<svg/>" });
});

test("script text cannot close its element", () => {
  expect(scriptText('a = "</script>"; b = "</SCRIPT >"')).toBe('a = "<\\/script>"; b = "<\\/SCRIPT >"');
  const page = enginePage('var mermaid = "</script><b>"');
  expect(page.match(/<\/script>/g)?.length).toBe(2);
  expect(page).toContain('securityLevel: "strict"');
  expect(page).toContain("suppressErrorRendering: true");
  expect(page).toContain('theme: dark ? "dark" : "default"');
});

test("the picture page centers the SVG, scales it down to fit and reports its height", () => {
  const page = picturePage('<svg id="x"></svg>');
  expect(page).toContain('<div id="diagram"><svg id="x"></svg></div>');
  expect(page).toContain("max-width: 100%");
  expect(page).toContain("justify-content: center");
  expect(page).toContain("background: transparent");
  expect(page).toContain("ResizeObserver");
  expect(page).toContain("zoom: 1");
  expect(picturePage('<svg id="x"></svg>', 1.25)).toContain("zoom: 1.25");
  expect(picturePage('<svg id="x"></svg>', 0.8)).toContain("zoom: 0.8");
  expect(postedHeight("312")).toBe(312);
  for (const bad of ["", "0", "-3", "12.5", "abc", "999999"]) expect(postedHeight(bad)).toBe(null);
});

test("an SVG's own height comes from its viewBox and max-width", () => {
  expect(naturalHeight('<svg width="100%" viewBox="-8 -8 200 100" style="max-width: 200px;"><g/></svg>')).toBe(100);
  expect(naturalHeight('<svg viewBox="0 0 400 300" style="max-width: 200px;">')).toBe(150);
  expect(naturalHeight('<svg viewBox="0 0 400 301.5">')).toBe(302);
  expect(naturalHeight("<svg width='10'>")).toBe(null);
});
