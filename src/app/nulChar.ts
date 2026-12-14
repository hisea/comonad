// The NUL character, made at run time. `nsh package` writes a NUL that the
// bundler can see as a constant (an escape, or even `String.fromCharCode(0)`,
// which it folds) into the bundle as a raw byte, and its bytecode step then
// refuses it (docs/nsh-issues/package-nul-bytes.md). JSON.parse is not folded.
export const NUL: string = JSON.parse('"\\u0000"');
