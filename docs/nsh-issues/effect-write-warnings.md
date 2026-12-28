# Tests cannot fail on "A signal was written in an effect"

nsh 0.11.1 (9b9260c). First recorded on 0.10.0, where the warning named no writer and nsh raised it
about 2,600 times in a full test run by itself.

## What the warning is

In a debug build (`nsh test`, `nsh run`) the runtime logs, once per signal:

> a signal was written in an effect: it makes the graph run again from inside a run. For a value
> that follows another use `computed` or `linked_signal` (TS: `linkedSignal`); for a reaction to an
> event write it in the listener (reported in debug builds only)

It is raised when a signal is written while the running listener is an effect, which includes
a TSX component body, since those run inside a render effect. A write inside `untracked` is not
reported.

## What nsh gives now

- The warning names the place of the write and of the effect:
  `a signal was written in an effect at <anonymous> (file.tsx:14:23)`. It is raised once per place.
- `nsh test` prints it in its output.
- The two sources inside nsh are gone: a full run on 0.11.1 logs none, from the `Editor` component
  or from anything else. A `computed` recomputed while an effect reads it no longer warns (checked
  with a small app, beside a direct write in an effect, which does).

## What is still missing

**Tests cannot read or fail on it.** `nsh/test` exposes no log or warning API, and a test may only
run the processes `nsh.json` allows (`git`, `chmod`). Comonad has no automated guard: look for the
warning in the output of `nsh test`.

## What would help

A hook in `nsh/test` that fails a test, or reports a list, when the warning is logged (for example
`app.warnings()` or an `open` option such as `failOnEffectWrites`).
