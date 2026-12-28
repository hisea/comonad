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

## What Comonad does instead

The Markdown preview binds Select All itself, and binds Copy while the platform's
could be short (after Select All, and after scrolling under a selection of more
than one block). It builds the text from the blocks with `TextView.plainText`
(`src/markdown/wholeCopy.ts`). Such a copy is plain text only, without the list
bullets and the rich-text form nsh adds to its own. After scrolling, the
highlight still shows only on the rows drawn when the selection was made.
