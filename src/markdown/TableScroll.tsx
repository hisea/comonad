// A table of rendered Markdown in a box of its own: as wide as the column, its
// wider tables scrolling sideways with the app's bar.

import { Scroll, View, type JSX } from "nsh";
import type { TextViewDocument, TextViewStyles } from "nsh/base";
import { readingColumnWidth, readingFontSize } from "../app/fonts";
import { themedScrollbar } from "../app/scrollbars";
import { inlineText } from "./obsidian";

/** A column with a cell longer than this many characters is that wide, and its cells wrap. */
const CELL_CHARACTERS = 40;

/**
 * `styles` with the columns of the table `doc` holds: a column of long cells is
 * about 40 characters wide (half an em each, and 24 points of padding), the
 * others fit their text and share what room is left. The widths are the grid's,
 * not the cells': a cell narrower than its column would break the rules.
 */
export function tableStyles(doc: TextViewDocument, styles: TextViewStyles): TextViewStyles {
  const table = doc.blocks[0];
  if (table?.type !== "table") return styles;
  const long: boolean[] = [];
  for (const row of [table.head, ...(table.rows ?? [])]) {
    row.forEach((cell, c) => (long[c] ||= inlineText(cell.content).length > CELL_CHARACTERS));
  }
  let width = CELL_CHARACTERS * 0.5 * readingFontSize() + 24;
  // With every column long, a table of a few still fills the column of text.
  if (long.every(Boolean)) width = Math.max(width, Math.floor(readingColumnWidth() / long.length));
  const tracks = long.map((is) => (is ? `${width}px` : "auto")).join(" ");
  return { ...styles, tableGrid: { gridTemplateColumns: tracks, minWidth: 0 } };
}

export function TableScroll(props: { testID: string; children: JSX.Element }) {
  return (
    <Scroll horizontal testID={props.testID} scrollbar={themedScrollbar()}>
      {/* The bar is drawn over the bottom of the box: the last row stays clear of it. */}
      <View class="min-w-full pb-2">{props.children}</View>
    </Scroll>
  );
}
