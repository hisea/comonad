// Mermaid diagrams in a Markdown file: which blocks are diagrams, and the
// queue that draws them. Drawing itself is the engine's (`Diagram.tsx`: a
// hidden web view running the bundled mermaid); this part is plain logic, so
// tests run it with an engine of their own.

import type { MarkdownExtension } from "nsh/base";
import { closesFence, fenceOpen, type MdBlock } from "./blocks";
import { NUL } from "../app/nulChar";

/**
 * The Markdown syntax of a ```mermaid fence wherever it is: at the top level
 * (`mermaidSource`), or nested in a list or a quote, where `TextView` makes
 * it a custom node of this name (their text is the code, the rest of the info
 * string the `meta` attribute).
 */
export const MERMAID_EXTENSION: MarkdownExtension = { name: "mermaid", language: "mermaid" };

/** Whether a code block's info string names Mermaid (its first word, any case). */
export function isMermaidLanguage(info: string | undefined): boolean {
  return (info?.split(/\s+/)[0] ?? "").toLowerCase() === "mermaid";
}

/** The source of a ```mermaid fenced block, without its fences; `null` for any other block. */
export function mermaidSource(block: MdBlock): string | null {
  if (block.kind !== "code") return null;
  const lines = block.source.split("\n");
  const fence = fenceOpen(lines[0]);
  if (!fence || !isMermaidLanguage(fence.info)) return null;
  let body = lines.slice(1);
  // An unclosed fence runs to the end of the file: it has no closing line.
  if (body.length && closesFence(body[body.length - 1], fence)) body = body.slice(0, -1);
  // The fence's indent is taken off its lines, as CommonMark does.
  const indent = new RegExp(`^ {0,${fence.indent}}`);
  return body.map((l) => l.replace(indent, "")).join("\n");
}

/** What the engine gives for a source: the diagram's SVG, or Mermaid's message. */
export type DrawResult = { svg: string } | { error: string };

/** Draws one diagram at a time. */
export interface DiagramEngine {
  draw(source: string, dark: boolean): Promise<DrawResult>;
}

export interface DiagramQueue {
  /** The diagram of `source` in the light or dark theme, for the color theme `key`: drawn once, then from the cache. */
  draw(source: string, dark: boolean, key?: string): Promise<DrawResult>;
  /** How many diagrams the engine was asked to draw (for tests). */
  draws(): number;
}

/** How many drawn diagrams are kept: those of the open files and a few more. */
const KEPT = 120;

/**
 * Draws through `engine`, one diagram after another: Mermaid keeps one global
 * configuration, and a file with many diagrams asks for them all at once. A
 * diagram already drawn in that theme is not drawn again (an unchanged source
 * after a reload, a block scrolled out and back, a theme switched back).
 */
export function diagramQueue(engine: DiagramEngine): DiagramQueue {
  const cache = new Map<string, Promise<DrawResult>>();
  let tail: Promise<unknown> = Promise.resolve();
  let draws = 0;

  return {
    draw(source, dark, theme = "") {
      const key = `${dark ? "d" : "l"}${NUL}${theme}${NUL}${source}`;
      const hit = cache.get(key);
      if (hit) {
        // Most recently used last.
        cache.delete(key);
        cache.set(key, hit);
        return hit;
      }
      const next = tail.then(() => {
        draws++;
        return engine.draw(source, dark);
      });
      const result = next.catch((e: unknown): DrawResult => {
        // An engine failure (no web view, a timeout) is not the source's fault: try again next time.
        cache.delete(key);
        return { error: e instanceof Error ? e.message : String(e) };
      });
      tail = result;
      cache.set(key, result);
      while (cache.size > KEPT) cache.delete(cache.keys().next().value as string);
      return result;
    },
    draws: () => draws,
  };
}

/**
 * Code put inside a `<script>` element: a `</script` in it would end the
 * element, so it becomes `<\/script` (the same string, regular expression or
 * comment to JavaScript).
 */
export function scriptText(code: string): string {
  return code.replace(/<\/(script)/gi, "<\\/$1");
}

/**
 * The engine's page: mermaid, and `comonadDraw(source, dark)` resolving with
 * `{ svg }` or `{ error }`. "strict" keeps script out of labels: Mermaid
 * encodes the text and sanitizes what it allows.
 */
export function enginePage(mermaid: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"></head><body>
<script>${scriptText(mermaid)}</script>
<script>
let comonadCount = 0;
window.comonadDraw = async (source, dark) => {
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    theme: dark ? "dark" : "default",
    suppressErrorRendering: true,
  });
  const id = "comonad-diagram-" + ++comonadCount;
  try {
    return { svg: (await mermaid.render(id, source)).svg };
  } catch (e) {
    return { error: e && e.message ? String(e.message) : String(e) };
  } finally {
    // A failed draw can leave its scratch element in the page.
    document.getElementById("d" + id)?.remove();
    document.getElementById(id)?.remove();
  }
};
</script></body></html>`;
}

/**
 * The page that shows a drawn diagram: centered, scaled down to fit, never
 * up, on a transparent background. It posts its height whenever it changes
 * (the first layout, a narrower window), so the web view can follow it.
 */
export function picturePage(svg: string, zoom = 1): string {
  const scale = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
html, body { margin: 0; padding: 0; background: transparent; overflow: hidden; }
#diagram { display: flex; justify-content: center; zoom: ${scale}; }
#diagram svg { display: block; max-width: 100%; height: auto; }
</style></head><body><div id="diagram">${svg}</div>
<script>
(() => {
  const box = document.getElementById("diagram");
  let last = -1;
  const post = () => {
    const h = Math.ceil(box.getBoundingClientRect().height);
    if (h !== last) {
      last = h;
      window.nsh.postMessage(String(h));
    }
  };
  new ResizeObserver(post).observe(box);
  post();
})();
</script></body></html>`;
}

/**
 * The height of an SVG Mermaid drew at its own size, from its `viewBox` and
 * the `max-width` Mermaid puts on it; `null` if it has no `viewBox`.
 */
export function naturalHeight(svg: string): number | null {
  const tag = /<svg\b[^>]*>/i.exec(svg)?.[0];
  const box = tag && /\bviewBox="\s*[-\d.e]+[\s,]+[-\d.e]+[\s,]+([\d.e]+)[\s,]+([\d.e]+)\s*"/i.exec(tag);
  if (!box) return null;
  const [w, h] = [Number(box[1]), Number(box[2])];
  if (!(w > 0 && h > 0)) return null;
  const max = Number(/max-width:\s*([\d.]+)px/i.exec(tag)?.[1]);
  return Math.ceil(max > 0 ? (h * max) / w : h);
}

/** The height a picture page posted, or `null` if the message is not one. */
export function postedHeight(data: string): number | null {
  if (!/^\d{1,6}$/.test(data)) return null;
  const h = Number(data);
  return h > 0 && h <= 20000 ? h : null;
}
