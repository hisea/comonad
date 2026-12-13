// An invisible component that makes a window hear its own commands. Each
// Window has one: keymap bindings made inside a Window fire only in it, and
// the commands it registers belong to that window alone.

import { cleanup, effect, signal, untracked, View } from "nsh";
import { focusedWindow } from "nsh/desktop";
import { bindCommands } from "../app/commands";
import { editorCommands } from "../editor/editorCommands";
import { codeViewKeymap } from "../editor/baseKeymap";
import { bindVimKeys, vimActive } from "../vim/layer";
import { bindAppKeys, bindingsSignature } from "./bind";
import { keybindings } from "./store";

export function AppKeys(props: { scope: string }) {
  // The editor commands act on this window's code view, not another's.
  cleanup(bindCommands(editorCommands(props.scope), props.scope));
  let unbind: (() => void) | null = null;
  let signature: string | null = null;
  // Counts the app's binding passes: vim's keys are bound again after each.
  const bound = signal(0);
  effect(() => {
    // A window's bindings are live in that window; binding again when it
    // takes the keyboard focus keeps them so after another window had it.
    const focused = focusedWindow()?.id === props.scope;
    const next = bindingsSignature(props.scope, focused);
    // Nothing the bindings depend on changed: leave the bindings (and any
    // newer ones a focused bar made) as they are.
    if (unbind !== null && next === signature) return;
    signature = next;
    unbind?.();
    unbind = bindAppKeys(props.scope);
    bound.set(untracked(bound) + 1);
  });
  effect(() => {
    bound();
    if (codeViewKeymap() !== "vim") return;
    const target = vimActive(props.scope);
    if (!target) return;
    const insert = target.inserting();
    keybindings();
    return untracked(() => bindVimKeys(target, insert));
  });
  cleanup(() => {
    unbind?.();
    unbind = null;
  });
  return <View />;
}
