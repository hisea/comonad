// An invisible component that makes a window hear its own commands. Each
// Window has one: keymap bindings made inside a Window fire only in it, and
// the commands it registers belong to that window alone.

import { cleanup, effect, View } from "nsh";
import { bindCommands } from "../app/commands";
import { editorCommands } from "../editor/editorCommands";
import { bindAppKeys, bindingsSignature } from "./bind";

export function AppKeys(props: { scope: string }) {
  // The editor commands act on this window's code view, not another's.
  cleanup(bindCommands(editorCommands(props.scope), props.scope));
  let unbind: (() => void) | null = null;
  let signature: string | null = null;
  effect(() => {
    const next = bindingsSignature(props.scope);
    // Nothing the bindings depend on changed: leave the bindings (and any
    // newer ones a focused bar made) as they are.
    if (unbind !== null && next === signature) return;
    signature = next;
    unbind?.();
    unbind = bindAppKeys(props.scope);
  });
  cleanup(() => {
    unbind?.();
    unbind = null;
  });
  return <View />;
}
