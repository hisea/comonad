// An editor's vim: made while the keymap is Vim and the editor is there, told
// of its focus, and the block cursor it draws.

import { cleanup, colorScheme, computed, effect, signal, untracked } from "nsh";
import type { EditorDecoration, EditorRef } from "nsh/base";
import { activeThemeId } from "../app/settings";
import { themeById } from "../app/theme";
import { codeViewKeymap } from "../editor/baseKeymap";
import { VimController, type VimSurface } from "./controller";
import { nextColumn } from "./motions";
import { takeWantedFocus } from "./store";

export function useVim(surface: Omit<VimSurface, "editor">) {
  const editor = signal<EditorRef | null>(null);
  let focused = false;
  // Made for the editor while the keymap is Vim, disposed with either.
  const controller = computed((): VimController | null => {
    const ref = editor();
    if (!ref || codeViewKeymap() !== "vim") return null;
    const next = untracked(() => new VimController(Object.assign(surface, { editor: () => ref }) as VimSurface));
    cleanup(() => next.dispose());
    return next;
  });
  effect(() => {
    const next = controller();
    const ref = untracked(editor);
    if (!next || !ref) return;
    untracked(() => {
      if (focused) next.focus(true);
      if (takeWantedFocus()) setTimeout(() => ref.focus(), 0);
    });
  });

  // Vim's insert and replace modes and editing are one state: off, vim is in normal mode.
  let editing = false;
  effect(() => {
    const on = surface.editable();
    if (editing && !on) untracked(() => void controller()?.lock());
    editing = on;
  });

  const status = computed(() => controller()?.shown() ?? null);

  /** The block (or, replacing, the underline) on the character under each cursor. */
  const cursor = computed((): EditorDecoration[] => {
    const at = controller();
    const shown = status();
    if (!at || !shown || shown.mode === "insert") return [];
    const caret = themeById(activeThemeId())[colorScheme() === "dark" ? "dark" : "light"].caret;
    const style = shown.mode === "replace" ? undefined : { backgroundColor: caret.length === 7 ? `${caret}66` : caret };
    return shown.cursors.map(({ line, column }) => ({
      range: { start: { line, column }, end: { line, column: nextColumn(at.vim.buffer.line(line), column) } },
      ...(style ? { style } : { class: "underline font-bold" }),
    }));
  });

  return {
    controller,
    editor,
    status,
    cursor,
    attach(ref: EditorRef) {
      editor.set(ref);
    },
    focus(on: boolean) {
      focused = on;
      untracked(() => controller()?.focus(on));
    },
  };
}
