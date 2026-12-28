# The editor's gutter cannot be hovered, styled per line or filled beside a block

nsh 0.9.0 (24aaed6); 0.10.0 (138a434) adds none of what is asked for. Checked in the `Editor` element's documentation and its
TypeScript declarations (`EditorProps`, `EditorClasses`, `EditorDecoration`,
`EditorBlock`). The declarations of 0.11.1 (9b9260c) have none of it either.

## What the screen mocks ask for

1. Fold chevrons that are quiet until the pointer is over the gutter.
2. In a file under review, the number of an added line in the added colour.
3. A removed line shown in place, with a `−` where its number would be.

## What the editor offers

- No pointer event for the gutter. `onHover` / `onHoverEnd` report the pointer
  over the *text* only, and `onLineNumberPress` is a press. There is no
  `onGutterHover`, and the `foldMarker` class takes no `hover:` or
  `group-hover:` state.
- `lineNumber` and `activeLineNumber` style every number, or the caret's lines.
  A decoration cannot colour one line's number.
- A block (`blocks` / `renderBlock`) is as wide as the text area and is clipped
  to it: "the gutter beside it is empty".

## What Comonad does instead

1. The chevrons stay visible, small (10 pt) and in the theme's muted colour at
   60 %.
2. Added rows are tinted across the gutter too, with a 3 pt bar, and their
   numbers keep the gutter's colour.
3. The removed lines are a block, and their tint and `−` in the gutter are
   gutter marks on the line below, drawn upwards over the block
   (`src/code/GutterMarks.tsx`). This works because a mark may be larger than
   its strip; if nsh starts clipping marks, the gutter beside a removed line
   goes back to blank.

## What would solve it

A hover event (or a `group-hover` state) for the gutter, a `lineNumberClass` on
a decoration, and a `renderBlockGutter` for a block.

The split diff's blank filler rows are shaded in the text column only, for the same reason: the
mock shades their number column too.
