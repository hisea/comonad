// The rendered documents of a Markdown file's blocks, one per block. A block
// is parsed when it is first shown, and its document is kept for as long as
// the block is in the file: after a reload, a block whose source did not change
// gets the very same document, so its view is not drawn again.

import { TextView, type TextViewDocument } from "nsh/base";
import type { MdBlock } from "./blocks";
import { MERMAID_EXTENSION } from "./diagrams";
import { headingAnchors, referenceDefinitions, resolveImages, uniqueAnchors } from "./links";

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
export function blockDocuments(file: string, root: string | null): BlockDocuments {
  let cache = new Map<string, TextViewDocument>();
  let blocks: readonly MdBlock[] = [];
  let definitions = "";
  let parses = 0;
  let anchors: string[][] | null = null;

  /** What a block is parsed from: its source, and the file's link definitions if it may use one. */
  const input = (b: MdBlock) =>
    b.kind === "frontMatter"
      ? `\u0000fm\u0000${b.source}`
      : definitions && b.kind !== "code" && b.source.includes("[")
        ? `${b.source}\n\n${definitions}`
        : b.source;

  const parse = (b: MdBlock, text: string): TextViewDocument => {
    parses++;
    if (b.kind === "frontMatter") return frontMatterDocument(b.source);
    return resolveImages(TextView.parse(text, null, [MERMAID_EXTENSION]), file, root);
  };

  const document = (b: MdBlock): TextViewDocument => {
    const text = input(b);
    let doc = cache.get(text);
    if (!doc) {
      doc = parse(b, text);
      cache.set(text, doc);
    }
    return doc;
  };

  return {
    update(next) {
      blocks = next;
      anchors = null;
      const defs: string[] = [];
      for (const b of next) if (b.kind === "paragraph") defs.push(...referenceDefinitions(b.source.split("\n")));
      definitions = defs.join("\n");
      const kept = new Map<string, TextViewDocument>();
      for (const b of next) {
        const text = input(b);
        const doc = cache.get(text);
        if (doc) kept.set(text, doc);
      }
      cache = kept;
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
