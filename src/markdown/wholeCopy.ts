// Copy in the rendered view when the platform's own would not be the whole
// selection.
//
// The view is a virtualized list, and nsh takes a selection's text from the
// drawn rows only: Select All copied what was on screen, and a selection
// scrolled away from lost the blocks between its ends. Then the text is put
// together from the blocks themselves, off the UI thread
// (ext/comonad-native/src/markdown_copy.rs; docs/nsh-issues/selection-virtualized.md).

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
