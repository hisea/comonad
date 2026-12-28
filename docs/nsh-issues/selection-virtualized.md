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
rules of `SelectionModel::text` and `TextView`. A test compares it with nsh's own
copy of a note of every kind of block, character for character
(`src/keybindings/Copy.test.tsx`). Differences that remain:

- it is plain text only: nsh's copy also has a rich-text form;
- an embedded note is its name only, not its contents;
- a diagram is its source, and in a vault folder the properties are as in any
  other folder;
- after scrolling, the highlight still shows only on the rows drawn when the
  selection was made.
