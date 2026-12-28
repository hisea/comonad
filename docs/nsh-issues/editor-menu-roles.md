# A role item chosen with the mouse does not reach a focused `Editor`

nsh 0.11.1 (9b9260c), macOS 27.0, AppKit host.

## Reproduction

```tsx
import { mount } from "nsh";
import { Menu } from "nsh/desktop";
import { Editor } from "nsh/base";

Menu.setApplicationMenu([{ label: "Edit", submenu: [{ role: "copy" }, { role: "selectAll" }] }]);
mount(<Editor value={"one\ntwo\n"} readOnly class="flex-1" />);
```

Click in the editor, press Cmd+A, then choose Edit > Copy with the mouse.

## What happens

The editor's first responder is its hidden text view (`NshTextView`). Its
`copy:` copies the text selected *around* the input, else its own selection,
which is empty. So Copy is disabled, and Select All selects nothing of the
editor's. The keys themselves work: the editor's keymap bindings take them
before the menu. The root view's `copy:` runs those bindings for a mouse choice
(`menu_binding`), but it is never asked.

## What should happen

The role does what the key does, as it does over a table or a selectable view.

## What Comonad does instead

While an `Editor` has the keyboard, its Edit menu lists items of its own that run
the editor's command (`src/keybindings/editMenu.ts`, `src/App.tsx`).
