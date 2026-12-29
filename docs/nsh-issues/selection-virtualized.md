# Select All and Copy in a selectable view take only a `List`'s drawn rows

nsh 0.11.1 (9b9260c), macOS 27.0 and the headless runner.

## Reproduction

```tsx
import { mount, List, Text, View } from "nsh";

const rows = Array.from({ length: 300 }, (_, i) => `row ${i}`);
mount(
  <View selectable class="flex-1">
    <List each={rows} class="flex-1">
      {(row) => <Text>{row()}</Text>}
    </List>
  </View>,
);
```

Drag over a few rows, press Cmd+A, then Cmd+C.

## What happens

The clipboard holds the rows that are drawn (about 40 of 300 headless; on AppKit
those on screen), not all 300. A selection that is scrolled away from keeps only
the rows at its two ends drawn (`KeptRows`), so the rows between them drop out of
a later copy.

## What should happen

Select All and Copy cover every item, as `DiffView` does with its
`selection_document`. That is not offered to TypeScript.

The selection's own context menu (right click > Copy, Select All) and the Edit
menu's `copy:` and `selectAll:` roles go the same way, and a `selectable` view
gives TypeScript no way to ask for the platform's copy or to replace that menu.

## What Comonad does instead

The Markdown preview binds Select All itself, and binds Copy while the platform's
could be short (after Select All, and after scrolling under a selection of more
than one block). While the preview has the keyboard, the Edit menu's Select All
and such a Copy are its own too. The context menu is left as it is.

The copy is built from the blocks' source in Rust, off the UI thread
(`ext/comonad-native/src/markdown_copy.rs`), with nsh's parser and the joining
rules of `SelectionModel::text` and `TextView`: the app sends the file's text and
the indices of the first and last selected block. Rust splits the blocks as the
preview does (`markdown_blocks.rs`, the same rules as `blocks.ts`, compared by
`src/markdown/copyBlocks.test.ts`). An embedded note is read there and has its
text, as drawn. Tests compare the copy with nsh's own, of a note of every kind of
block and of a note of embeds, character for character
(`src/keybindings/Copy.test.tsx`).

nsh draws an embedded note inside a heading, or inside bold, italic or linked
text, over what follows it, and copies the two in an order that depends on the
layout. The preview therefore draws such an embed on lines of its own
(`obsidian.ts`): below the heading, or between the two parts of the formatted text.

A copy still being built is dropped once anything else writes the clipboard, and
when the preview loses the keyboard. On macOS and Windows the change count is
checked and the text written in one function on the main thread
(`ext/comonad-native/src/pasteboard.rs`), where the app's own copies are made.
Windows holds the clipboard open across both. `NSPasteboard` has no such lock, so
on macOS another application still has the instant between those two calls. Linux
has no count: the clipboard's text is compared before the write, which does not
see a newer copy of the same text, or of one picture over another.

Differences that remain:

- it is plain text only: nsh's copy also has a rich-text form;
- a diagram is its source, and in a vault folder the properties are as in any
  other folder;
- after scrolling, the highlight still shows only on the rows drawn when the
  selection was made.
