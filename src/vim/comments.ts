// How each language writes a comment, for gc and gcc.

import type { CommentTokens } from "./host";

const C: CommentTokens = { line: "//", block: ["/*", "*/"] };
const HASH: CommentTokens = { line: "#" };
const MARKUP: CommentTokens = { block: ["<!--", "-->"] };
const DASH: CommentTokens = { line: "--" };

const BY_EXTENSION: Record<string, CommentTokens> = {
  c: C, h: C, cc: C, cpp: C, cxx: C, hpp: C, m: C, mm: C, cs: C, java: C, kt: C, kts: C, swift: C, go: C, rs: C,
  js: C, jsx: C, mjs: C, cjs: C, ts: C, tsx: C, mts: C, cts: C, dart: C, scala: C, php: C, proto: C, zig: { line: "//" },
  scss: C, less: C, css: { block: ["/*", "*/"] }, jsonc: C, json5: C,
  py: HASH, rb: HASH, sh: HASH, bash: HASH, zsh: HASH, fish: HASH, pl: HASH, r: HASH, yaml: HASH, yml: HASH,
  toml: HASH, conf: HASH, ini: { line: ";" }, ex: HASH, exs: HASH, nix: HASH, tf: HASH, ps1: HASH, cmake: HASH,
  html: MARKUP, htm: MARKUP, xml: MARKUP, svg: MARKUP, md: MARKUP, markdown: MARKUP, vue: MARKUP, svelte: MARKUP,
  sql: DASH, lua: DASH, hs: DASH, elm: DASH,
  clj: { line: ";" }, el: { line: ";" }, lisp: { line: ";" }, scm: { line: ";" },
  tex: { line: "%" }, erl: { line: "%" }, vim: { line: '"' },
};

const BY_NAME: Record<string, CommentTokens> = { dockerfile: HASH, makefile: HASH, ".gitignore": HASH, ".env": HASH };

export function commentTokens(file: string): CommentTokens {
  const name = file.slice(Math.max(file.lastIndexOf("/"), file.lastIndexOf("\\")) + 1).toLowerCase();
  const extension = name.slice(name.lastIndexOf(".") + 1);
  return BY_NAME[name] ?? BY_EXTENSION[extension] ?? C;
}
