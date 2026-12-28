# `Editor` does not redraw a row when only a decoration's style changes

nsh 0.9.0 (24aaed6), macOS. Still so in nsh 0.10.0 (138a434): `recolor` leaves entry 3 red.
Still so in nsh 0.11.1 (9b9260c), checked the same way.

## What happens

`Editor` takes `decorations` as one list. When it is handed a new list, it
draws a row again if the *indexes* into the list of the decorations over the
row (or the row's text) changed. What is at those indexes is not compared.

- A decoration that changes its style alone, at the same place in the list, is
  not repainted: the row keeps the old color.
- One entry added to or removed from the front of the list moves every later
  index, and the rows under them are built again although nothing on them
  changed.

It does **not** clear or repaint every row because the list is new: a list of
new objects equal to the old ones builds nothing.

## Reproduction

`fixtures/highlight/DecorationsHarness.tsx`: 30 lines, the first word of each
red. Its first editor (`testID="editor"`) is handed the list as it is. In a
headless `nsh test`, `app.workCounts()` after each button:

| Button | The new list | `mountItems` | `textMeasures` | Drawn |
| --- | --- | --- | --- | --- |
| `same` | new objects, all equal | 0 | 0 | unchanged |
| `insert` | one entry more, at the front | 1 | 2 | correct |
| `recolor` | entry 3 red → blue, same range | 0 | 0 | **entry 3 stays red** |

```tsx
await app.press("id:recolor");
app.spanStyle("id:editor >> text:word3 >> nth=0").color; // "#ff0000ff", not blue
```

## Why it matters

A theme or light/dark switch gives every token a new color at an unchanged
range, and a parse can change one token's style alone.

## In Comonad

`src/code/editorDecorations.ts` gives every place in the list one look for
good. A decoration that goes leaves an empty one there, and one with a new
style takes another place, so a changed row always sees changed indexes and an
unchanged row never does. `editorDecorations.test.ts` checks that the second
editor of the harness (`testID="placed"`) turns blue.

## What would help

A row that compares the decorations over it (class, style, range within the
row) and not their indexes.
