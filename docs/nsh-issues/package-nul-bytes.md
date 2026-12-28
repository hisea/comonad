# `nsh package` fails on a "\u0000" escape

`nsh run` and `nsh test` accept a NUL written as an escape in a string or
template literal (`"\u0000"`, `` `a\0b` ``). `nsh package --target macos`
does not: its bundler writes the character into `bundle.js` as a raw NUL byte,
and the bytecode step then stops with

```
error building src/App.tsx failed
chunk bundle.js: String contained internal null bytes: nul byte found in provided data at position: …
```

The build fails, so no release can be packaged while any module has such an
escape.

**Workaround in Comonad:** `src/app/nulChar.ts` exports `NUL`, made at run time
with `JSON.parse` (the bundler folds `String.fromCharCode(0)` back into a raw
byte). The module is not named `nul.ts`: NUL is a reserved device name on
Windows, where git cannot check such a file out. Key separators and git's blob header use it
instead of an escape. Do not write `\u0000`, `\x00` or `\0` in a literal.

With nsh 0.10.0 (138a434) a small app with `\u0000`, `\0` and `\x00` literals packages without
the error. The workaround stays: no test runs the packaged bundle to check the strings it holds.

**Expected:** the bundler keeps the escape (or the bytecode step accepts a
NUL inside a string), as the dev build does.

With nsh 0.11.1 (9b9260c) such an app still packages. The workaround stays for the same reason.
