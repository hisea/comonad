# "A signal was written in an effect": tests cannot see it, it names no writer, and nsh raises it itself

nsh 0.10.0 (138a434). Checked in `nsh-core`'s `reactive.rs` (`warn_write`), the `nsh/test`
TypeScript declarations and `nsh test --help`.

## What the warning is

In a debug build (`nsh test`, `nsh run`) the runtime logs, once per signal:

> a signal was written in an effect: it makes the graph run again from inside a run. For a value
> that follows another use `computed` or `linked_signal` (TS: `linkedSignal`); for a reaction to an
> event write it in the listener (reported in debug builds only)

It is raised when a signal is written while the running listener is an effect, which includes
a TSX component body, since those run inside a render effect. A write inside `untracked` is not
reported.

## What nsh does not give

- **Tests cannot read or fail on it.** `nsh/test` exposes no log, warning or console API, and a
  test may only run the processes `nsh.json` allows (`git`, `chmod`). The runtime writes the
  warning to its own log and nothing more.
- **It does not name the writer.** The message has no signal name, effect, file or line, and is the
  same text for every source. Finding the writers took a patched copy of `nsh-core` and `nsh-js`
  that logged the JavaScript stack and a Rust backtrace at `warn_write`.
- **It is raised once per signal instance**, so its count is the number of distinct signals
  written, not of writes, and it varies a little between runs.

So Comonad has **no automated guard**: a check that fails on the warning is impossible while the
tests cannot see it, and a check of counts cannot tell a new write from the warnings below.

## What remains: about 2,600 per full run, all raised inside nsh

Comonad's own writes went from about 11,700 to none (see T-0099); what is left is nsh's own:

| Source | Per full run |
|---|---:|
| `Editor` component: `follow_props`, `bump_text`, `follow_hooks`, `bump_selection`, the overview ruler | about 2,285 |
| A `computed` or `linkedSignal` recomputed while an effect reads it | about 336 |

### The editor

`nsh_base::editor::controller` and `::hooks` write signals from their own effects every time an
`Editor` is mounted (4 or 5 signals per editor). The app cannot avoid it.

### A computed re-evaluated while an effect reads it

`run_computation` (`nsh-core/src/reactive.rs`) restores the outer listener *before* it publishes
the computation's new value with `write`, so `warn_write` sees the reading effect as the
listener and reports the computation's own value as a write. Nothing in the app writes there.

Minimal reproduction (a test that opens this app in a debug runner, such as a project with a Rust
crate; the prebuilt release runner reports nothing):

```tsx
import { computed, effect, mount, signal, Text, untracked, View } from "nsh";

function Repro() {
  const a = signal(1);
  const doubled = computed(() => a() * 2);
  const go = signal(false);
  // Writes nothing itself: it only reads a computed that has to be computed again.
  effect(() => {
    if (!go()) return;
    untracked(() => a.set(2));
    console.log("doubled", doubled());
  });
  setTimeout(() => go.set(true), 0);
  return <Text>repro</Text>;
}

mount(() => (
  <View>
    <Repro />
  </View>
));
```

The warning is logged just before `doubled 4`. (A module-level effect did not reproduce it.)

## What Comonad would need from nsh

Either would do; the first makes a guard possible, the second makes it precise.

1. **A hook in `nsh/test`** that fails a test, or reports a list, when the warning is logged
   (for example `app.warnings()` or an `open` option such as `failOnEffectWrites`).
2. **The warning naming the signal and the effect** (and, for a computation's own value, not
   reporting it at all), so the log says who wrote and the editor's and the computed's
   false positives stop burying the app's.

With both, a test run could fail on any new write, and the remaining 2,600 would be gone.
