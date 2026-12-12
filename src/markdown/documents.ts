// The rendered documents of a Markdown file's blocks, one per block. A block
// is parsed when it is first shown, and its document is kept for as long as
// the block is in the file: after a reload, a block whose source did not change
// gets the very same document, so its view is not drawn again.
//
// What the app adds to `TextView`: Obsidian's syntax (`obsidian.ts`). A
// document is parsed again when the vault index changes, so a link that had no
// note when it was first drawn resolves once the index is there.

import { TextView, type TextViewDocument } from "nsh/base";
import type { MdBlock } from "./blocks";
import { MERMAID_EXTENSION } from "./diagrams";
import { headingAnchors, referenceDefinitions, resolveImages, uniqueAnchors } from "./links";
import { calloutSource, OBSIDIAN_EXTENSIONS, obsidianDocument, stripObsidian, taskStatusSource, type ObsidianContext } from "./obsidian";
import type { VaultState } from "./vault";

export interface BlockDocuments {
  /** Takes the blocks of the file as it is now: documents of blocks no longer in it are dropped. */
  update(blocks: readonly MdBlock[]): void;
  /** The document of `block`, parsed once per source. */
  document(block: MdBlock): TextViewDocument;
  /** The index of the block whose heading has `anchor` (repeated headings counted as GitHub counts them), or -1. */
  headingIndex(anchor: string): number;
  /** How many blocks were parsed so far (for tests). */
  parses(): number;
}

/** The language a front matter block is highlighted as. */
function frontMatterDocument(source: string): TextViewDocument {
  const lines = source.split("\n");
  const toml = lines[0].trimEnd() === "+++";
  return {
    blocks: [{ type: "codeBlock", language: toml ? "toml" : "yaml", code: lines.slice(1, -1).join("\n") }],
  };
}

/** The documents of the blocks of the Markdown file `file`, in the folder `root`. */
export function blockDocuments(file: string, root: string | null, vault: VaultState | null = null): BlockDocuments {
  let cache = new Map<string, { version: number; doc: TextViewDocument }>();
  let blocks: readonly MdBlock[] = [];
  let definitions = "";
  let parses = 0;
  let anchors: string[][] | null = null;
  const ctx: ObsidianContext | null = vault ? { vault, file } : null;

  /** What a block is parsed from: its source, and the file's link definitions if it may use one. */
  const input = (b: MdBlock) => {
    if (b.kind === "frontMatter") return "";
    const source = b.kind === "code" ? b.source : taskStatusSource(calloutSource(stripObsidian(b.source)));
    return definitions && b.kind !== "code" && b.source.includes("[") ? `${source}\n\n${definitions}` : source;
  };

  const parse = (b: MdBlock, source: string): TextViewDocument => {
    parses++;
    if (b.kind === "frontMatter") return frontMatterDocument(b.source);
    const parsed = TextView.parse(source, { math: true }, [MERMAID_EXTENSION, ...OBSIDIAN_EXTENSIONS]);
    const resolved = resolveImages(parsed, file, root);
    return ctx ? obsidianDocument(resolved, ctx) : resolved;
  };

  const document = (b: MdBlock): TextViewDocument => {
    const source = b.kind === "frontMatter" ? b.source : input(b);
    const version = ctx?.vault.version() ?? 0;
    let kept = cache.get(source);
    if (!kept || (b.kind !== "frontMatter" && kept.version !== version)) {
      kept = { version, doc: parse(b, source) };
      cache.set(source, kept);
    }
    return kept.doc;
  };

  return {
    update(next) {
      const started = performance.now();
      const was = blocks;
      blocks = next;
      anchors = null;
      if (next === was) return;
      // The splitter keeps the blocks a keystroke did not touch: the changed
      // ones are the first and last that differ, by position from both ends.
      let first = 0;
      while (first < was.length && first < next.length && was[first] === next[first]) first++;
      let endWas = was.length;
      let endNext = next.length;
      while (endWas > first && endNext > first && was[endWas - 1] === next[endNext - 1]) {
        endWas--;
        endNext--;
      }
      // Only a paragraph can define a reference. A new one adds its
      // definitions; a removed one may take its definitions away, and the
      // file's definitions are then read again (rare: a keystroke in one).
      let removed = false;
      for (let i = first; i < endWas; i++) {
        const b = was[i];
        if (b.kind === "paragraph" && referenceDefinitions(b.source.split("\n")).length > 0) removed = true;
      }
      if (removed || definitions === "") {
        const defs: string[] = [];
        for (const b of next) if (b.kind === "paragraph") defs.push(...referenceDefinitions(b.source.split("\n")));
        definitions = defs.join("\n");
      } else {
        const added: string[] = [];
        for (let i = first; i < endNext; i++) {
          const b = next[i];
          if (b.kind === "paragraph") added.push(...referenceDefinitions(b.source.split("\n")));
        }
        if (added.length > 0) definitions = `${definitions}\n${added.join("\n")}`;
      }
      if (next.length > 5000) console.log("docs update ms", (performance.now() - started).toFixed(1));
      // The documents of blocks no longer in the file are dropped now and then,
      // not on every keystroke: keeping a few old ones is what makes typing cheap.
      if (cache.size > next.length * 2 + 32) {
        const wanted = new Set(next.map((b) => (b.kind === "frontMatter" ? b.source : input(b))));
        const kept = new Map<string, { version: number; doc: TextViewDocument }>();
        for (const [source, doc] of cache) if (wanted.has(source)) kept.set(source, doc);
        cache = kept;
      }
    },
    document,
    headingIndex(anchor) {
      // Only headings can have anchors: other blocks are not parsed for this.
      anchors ??= uniqueAnchors(blocks.map((b) => (b.kind === "heading" ? headingAnchors(document(b).blocks) : [])));
      const want = anchor.toLowerCase();
      return anchors.findIndex((list) => list.some((a) => a.toLowerCase() === want));
    },
    parses: () => parses,
  };
}
