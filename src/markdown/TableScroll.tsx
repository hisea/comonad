// A table of rendered Markdown in a box of its own: as wide as the column, its
// wider tables scrolling sideways with the app's bar.
//
// A `TextView`'s styles are the same for all its tables, and each table has
// columns of its own: a table nested in a list, a quote, a callout or an
// embedded note is made a custom node (`boxTables`), drawn as a `TextView` of
// its own. An embedded note is made a block there too: as a part of a line it
// would be only as wide as its text, and a table's box asks for no width.

import { Scroll, View, type JSX } from "nsh";
import type { TextViewBlock, TextViewDocument, TextViewStyles } from "nsh/base";
import { readingColumnWidth, readingFontSize } from "../app/fonts";
import { themedScrollbar } from "../app/scrollbars";
import { inlineText, NOTE_EMBED } from "./obsidian";

/** A column with a cell longer than this many characters is that wide, and its cells wrap. */
const CELL_CHARACTERS = 40;

/**
 * `styles` with the columns of the table `doc` holds: a column of long cells is
 * about 40 characters wide (half an em each, and 24 points of padding), the
 * others fit their text and share what room is left. The widths are the grid's,
 * not the cells': a cell narrower than its column would break the rules. A
 * `nested` table has less than the column of text, so it is not widened to it.
 */
export function tableStyles(doc: TextViewDocument, styles: TextViewStyles, nested = false): TextViewStyles {
  const table = doc.blocks[0];
  if (table?.type !== "table") return styles;
  const long: boolean[] = [];
  for (const row of [table.head, ...(table.rows ?? [])]) {
    let c = 0;
    for (const cell of row) {
      // A cell of an HTML table may span columns: it sizes none of them.
      const span = cell.colspan ?? 1;
      for (let i = c; i < c + span; i++) long[i] ||= span === 1 && inlineText(cell.content).length > CELL_CHARACTERS;
      c += span;
    }
  }
  let width = CELL_CHARACTERS * 0.5 * readingFontSize() + 24;
  const allLong = long.every(Boolean);
  // With every column long, a table of a few still fills the column of text.
  if (allLong && !nested) width = Math.max(width, Math.floor(readingColumnWidth() / long.length));
  const tracks = long.map((is) => (is ? `${width}px` : "auto")).join(" ");
  // Nested with every column long, the grid ends where its columns do.
  const ends = allLong && nested ? { width: width * long.length, alignSelf: "flex-start" as const } : {};
  return { ...styles, tableGrid: { gridTemplateColumns: tracks, minWidth: 0, ...ends } };
}

export function TableScroll(props: { testID: string; children: JSX.Element }) {
  return (
    // No width of its own, then all of its parent's: in a list item or a quote,
    // the table's width must not widen the block around it.
    <Scroll horizontal testID={props.testID} scrollbar={themedScrollbar()} class="w-0 min-w-full">
      {/* The bar is drawn over the bottom of the box: the last row stays clear of it. */}
      <View class="min-w-full pb-2">{props.children}</View>
    </Scroll>
  );
}

/** The custom node of a nested table: its `data` is the table's block. */
export const BOXED_TABLE = "boxed-table";

const boxed = new WeakMap<TextViewDocument, TextViewDocument>();

/** A paragraph's blocks: each note embedded in it a block, the text around them paragraphs. */
function liftEmbeds(paragraph: Extract<TextViewBlock, { type: "paragraph" }>): TextViewBlock[] {
  const out: TextViewBlock[] = [];
  let text: typeof paragraph.content = [];
  const flush = () => {
    if (inlineText(text).trim() || text.some((n) => n.type === "image")) out.push({ ...paragraph, content: text });
    text = [];
  };
  for (const node of paragraph.content) {
    if (node.type === "custom" && node.name === NOTE_EMBED) {
      flush();
      out.push({ ...node });
    } else text.push(node);
  }
  flush();
  return out;
}

/**
 * `blocks` with every table in them made a `BOXED_TABLE` and every embedded
 * note a block; `blocks` itself without one. A custom node's blocks are left:
 * the view that draws them boxes them.
 */
function boxBlocks(blocks: TextViewBlock[]): TextViewBlock[] {
  let changed = false;
  const out = blocks.flatMap((b): TextViewBlock | TextViewBlock[] => {
    let next: TextViewBlock = b;
    if (b.type === "table") next = { type: "custom", name: BOXED_TABLE, data: b };
    else if (b.type === "paragraph" && b.content.some((n) => n.type === "custom" && n.name === NOTE_EMBED)) {
      changed = true;
      return liftEmbeds(b);
    } else if (b.type === "list") {
      const items = b.items.map((item) => {
        const children = boxBlocks(item.children);
        return children === item.children ? item : { ...item, children };
      });
      if (items.some((item, i) => item !== b.items[i])) next = { ...b, items };
    } else if (b.type === "blockquote" || b.type === "details") {
      const children = boxBlocks(b.children);
      if (children !== b.children) next = { ...b, children };
    }
    changed ||= next !== b;
    return next;
  });
  return changed ? out : blocks;
}

/** `doc` with its tables boxed, the same for the same document. */
export function boxTables(doc: TextViewDocument): TextViewDocument {
  let out = boxed.get(doc);
  if (!out) {
    const blocks = boxBlocks(doc.blocks);
    out = blocks === doc.blocks ? doc : { ...doc, blocks };
    boxed.set(doc, out);
  }
  return out;
}
