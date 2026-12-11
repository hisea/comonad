// Where the links and images of a Markdown file lead: to a heading of the file,
// to another file of the open folder, or outside the app. Nothing here touches
// the disk or the network.

import path from "path";
import type { TextViewBlock, TextViewDocument } from "nsh/base";
import { relativeTo } from "../annotations/paths";

/** What a press on a link does. */
export type LinkTarget =
  /** Scroll to the heading with this anchor in the same file. */
  | { kind: "anchor"; anchor: string }
  /** Open this file of the folder (its absolute path), then go to the heading with `anchor`, if any. */
  | { kind: "file"; path: string; anchor: string | null }
  /** Open the URL in the system browser (or the app for its scheme). */
  | { kind: "external"; url: string }
  /** Nothing: a link outside the folder, or a scheme that is never opened. */
  | { kind: "none" };

/** The schemes a link may open outside the app (`nsh.json` grants these to `openUrl`). */
export const EXTERNAL_SCHEMES = ["http", "https", "mailto"];

const SCHEME = /^([a-zA-Z][a-zA-Z0-9+.-]*):/;

function decode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** `target`, if it is inside `root`. */
function inside(root: string, target: string): string | null {
  return relativeTo(root, target) === null ? null : target;
}

/**
 * Where `url`, a link in the Markdown file `file`, leads. A relative link is
 * read from the file's folder; one starting with "/" from the open folder
 * `root`, as GitHub reads them in a repository.
 */
export function linkTarget(url: string, file: string, root: string | null): LinkTarget {
  const u = url.trim();
  if (u === "") return { kind: "none" };
  if (u.startsWith("#")) return { kind: "anchor", anchor: decode(u.slice(1)) };
  if (u.startsWith("//")) return { kind: "external", url: `https:${u}` };
  const scheme = SCHEME.exec(u);
  if (scheme) {
    return EXTERNAL_SCHEMES.includes(scheme[1].toLowerCase()) ? { kind: "external", url: u } : { kind: "none" };
  }
  if (!root) return { kind: "none" };
  const hash = u.indexOf("#");
  const anchor = hash === -1 ? null : decode(u.slice(hash + 1)) || null;
  const rest = hash === -1 ? u : u.slice(0, hash);
  const query = rest.indexOf("?");
  const rel = decode(query === -1 ? rest : rest.slice(0, query));
  if (rel === "") return anchor ? { kind: "anchor", anchor } : { kind: "none" };
  const target = rel.startsWith("/") ? path.join(root, rel) : path.resolve(path.dirname(file), rel);
  const found = inside(root, path.normalize(target));
  return found ? { kind: "file", path: found, anchor } : { kind: "none" };
}

/**
 * The file an image's `src` shows, as an absolute path: only a relative path
 * inside the folder `root`. Remote images (and `data:` and `file:` URLs) give
 * `null`: they are not fetched.
 */
export function imagePath(src: string, file: string, root: string | null): string | null {
  const s = src.trim();
  if (!root || s === "" || s.startsWith("//") || SCHEME.test(s)) return null;
  if (path.isAbsolute(s)) return inside(root, path.normalize(s));
  const t = linkTarget(s, file, root);
  return t.kind === "file" ? t.path : null;
}

/** Whether `node` is a plain object (not an array). */
function isObject(node: unknown): node is Record<string, unknown> {
  return typeof node === "object" && node !== null && !Array.isArray(node);
}

/** `node` (a document or a part of one) with `fn` applied to every image in it; `inLink` says the image is already inside a link. */
function mapImages<T>(node: T, fn: (image: Record<string, unknown>, inLink: boolean) => unknown, inLink = false): T {
  if (Array.isArray(node)) {
    let changed = false;
    const out = node.map((x) => {
      const y = mapImages(x, fn, inLink);
      if (y !== x) changed = true;
      return y;
    });
    return (changed ? out : node) as T;
  }
  if (!isObject(node)) return node;
  if (node.type === "image" && typeof node.src === "string") return fn(node, inLink) as T;
  const linked = inLink || node.type === "link";
  let out: Record<string, unknown> | null = null;
  for (const [k, v] of Object.entries(node)) {
    if (typeof v !== "object" || v === null) continue;
    const w = mapImages(v, fn, linked);
    if (w !== v) (out ??= { ...node })[k] = w;
  }
  return (out ?? node) as T;
}

/**
 * `doc` with its images resolved for the file `file`: a relative image in the
 * folder shows from its absolute path; any other shows as its alt text, and
 * is not fetched.
 */
export function resolveImages(doc: TextViewDocument, file: string, root: string | null): TextViewDocument {
  return mapImages(doc, (image, inLink) => {
    const local = imagePath(image.src as string, file, root);
    if (local && !inLink) {
      // A press on a local image is a press on a link to it: the app opens it.
      return { type: "link", url: image.src as string, content: [{ ...image, src: local }] };
    }
    if (local) return { ...image, src: local };
    const alt = typeof image.alt === "string" && image.alt.trim() ? image.alt.trim() : "image";
    return { type: "emphasis", content: [{ type: "text", text: `[${alt}]` }] };
  });
}

/** The anchors of a document's headings, in order (the parser's, before any count is added for repeats). */
export function headingAnchors(blocks: readonly TextViewBlock[]): string[] {
  const out: string[] = [];
  for (const b of blocks) if (b.type === "heading" && b.anchor) out.push(b.anchor);
  return out;
}

/**
 * The anchors of headings across a file whose blocks were parsed one by one:
 * a repeated anchor gets "-1", "-2", ... as GitHub gives it.
 */
export function uniqueAnchors(perBlock: readonly (readonly string[])[]): string[][] {
  const seen = new Map<string, number>();
  const taken = new Set<string>();
  return perBlock.map((anchors) =>
    anchors.map((a) => {
      let n = seen.get(a) ?? 0;
      let name = n === 0 ? a : `${a}-${n}`;
      while (taken.has(name)) name = `${a}-${++n}`;
      seen.set(a, n + 1);
      taken.add(name);
      return name;
    }),
  );
}

/** The link reference definitions of `lines` (`[label]: url`), one line each. */
export function referenceDefinitions(lines: readonly string[]): string[] {
  return lines.filter((l) => /^ {0,3}\[(?!\^)[^\]]+\]:\s*\S/.test(l));
}
