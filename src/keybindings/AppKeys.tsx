// An invisible component that makes a window hear the app's commands. Each
// Window has one: keymap bindings made inside a Window fire only in it.

import { cleanup, effect, View } from "nsh";
import { bindAppKeys, bindingsSignature } from "./bind";

export function AppKeys() {
  let unbind: (() => void) | null = null;
  let signature: string | null = null;
  effect(() => {
    const next = bindingsSignature();
    // Nothing the bindings depend on changed: leave the bindings (and any
    // newer ones a focused bar made) as they are.
    if (unbind !== null && next === signature) return;
    signature = next;
    unbind?.();
    unbind = bindAppKeys();
  });
  cleanup(() => {
    unbind?.();
    unbind = null;
  });
  return <View />;
}
