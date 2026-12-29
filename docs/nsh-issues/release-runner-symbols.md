# `nsh package` leaves no symbols to profile the release runner with

nsh 0.9.0 (24aaed6), macOS. `nsh package --help` of 0.10.0 lists no such option either, and
neither does 0.11.1's (9b9260c).

## What happens

`sample` of a packaged app, taken while it scrolls, names every frame inside the
executable `??? (in Comonad) load address … + 0x…`. Only system frames and
thread names are readable. `nm` finds no names for the runner's Rust code, and
`nsh package --help` lists no option that keeps symbols or writes them aside.
`nsh symbolicate` covers JavaScript stacks only.

## Why it matters

The turns of the main run loop that go over a frame budget are spent in the
editor, layout and drawing code of nsh as much as in the app. Without names, a
profile shows that the main thread is busy but not where, so a slow view (here
the side-by-side diff, two editors with overlays) cannot be split into the
app's share and nsh's.

## What would help

An option of `nsh package` that writes the unstripped executable or a `.dSYM`
beside the package.

`CARGO_PROFILE_RUNNER_STRIP=false nsh package --target macos` does keep the symbols
(seen on 0.11.1, 2026-12-29): `sample` then names the runner's Rust frames.
