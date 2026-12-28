// Copy in the rendered view when the platform's own would not be the whole
// selection.
//
// The view is a virtualized list, and nsh takes a selection's text from the
// drawn rows only: Select All copied what was on screen, and a selection
// scrolled away from lost the blocks between its ends. Then the text is put
// together from the blocks themselves (docs/nsh-issues/selection-virtualized.md).

import { placeEnd, placeStart } from "./sourceMap";

/** A selection across the blocks: from unit `from` of block `first` to unit `to` of block `last`. */
export interface Extent {
  first: number;
  last: number;
  from: number;
  /** `null`: the whole of the last block. */
  to: number | null;
}

/** One end of a selection: its block's index and the offset in the block's text. */
export interface End {
  index: number;
  offset: number;
}

/** The extent of a selection from `anchor` to `focus`, made in either direction. */
export function selectionExtent(anchor: End, focus: End): Extent {
  const forward = anchor.index < focus.index || (anchor.index === focus.index && anchor.offset <= focus.offset);
  const [start, end] = forward ? [anchor, focus] : [focus, anchor];
  return { first: start.index, last: end.index, from: start.offset, to: end.offset };
}

/**
 * The text of `extent`, blocks apart by a blank line as nsh copies them.
 * `whole` is a block's text without markup; `shown` is its text as the view's
 * offsets count it, for the ends that take part of a block. An offset may be a
 * few units off (a list's markers count), so it is checked against `selected`,
 * the text the view reported for the selection.
 */
export function extentText(
  extent: Extent,
  selected: string,
  whole: (index: number) => string,
  shown: (index: number) => string,
): string {
  const parts: string[] = [];
  for (let i = extent.first; i <= extent.last; i++) {
    const head = i === extent.first && extent.from > 0;
    const tail = i === extent.last && extent.to !== null;
    if (!head && !tail) {
      parts.push(whole(i));
      continue;
    }
    const text = shown(i);
    const from = head ? (placeStart(text, selected, extent.from) ?? extent.from) : 0;
    const to = tail ? (placeEnd(text, selected, extent.to!) ?? extent.to!) : text.length;
    // An end at the very edge of its block takes nothing of it, as in nsh.
    if (to > from) parts.push(from === 0 && to >= text.length ? whole(i) : text.slice(from, to));
  }
  return parts.join("\n\n");
}
