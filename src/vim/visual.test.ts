// Text objects, visual mode (characters, lines, blocks) and several cursors:
// keys to text, `|` marking the cursors.

import { expect } from "nsh/test";
import { test } from "../testing/testing";
import { marked, run, setup, type } from "./testHost";

type Case = [keys: string, before: string, after: string];

const BLOCK = "fn f() {\n    one();\n    two();\n}\n";

const cases: Record<string, Case[]> = {
  "word objects": [
    ["diw", "foo b|ar baz", "foo | baz"],
    ["daw", "foo b|ar baz", "foo |baz"],
    ["daw", "foo ba|r", "fo|o"],
    ["diw", "foo|   bar", "foo|bar"],
    ["daw", "foo|   bar", "fo|o"],
    ["diW", "a x.y|z b", "a | b"],
    ["daW", "a x.y|z b", "a |b"],
    ["diw", "a.|b.c", "a.|.c"],
    ["d2iw", "|a b c", "|b c"],
    ["d2aw", "|a b c", "|c"],
    ["diw", "|", "|"],
    ["ciwX<Esc>", "f|oo bar", "|X bar"],
    ["yiwP", "a|b", "a|bab"],
  ],
  "sentence and paragraph objects": [
    ["dis", "One. Tw|o three. Four.", "One. | Four."],
    ["das", "One. Tw|o three. Four.", "One. |Four."],
    ["dis", "O|ne.", "|"],
    ["dip", "a\n|b\n\nc", "|\nc"],
    ["dap", "a\n|b\n\nc", "|c"],
    ["dap", "a\n\nb\n|c", "|a"],
    ["dip", "a\n|\n\nb", "a\n|b"],
    ["yipP", "|a\nb\n\nc", "|a\nb\na\nb\n\nc"],
  ],
  "quote objects": [
    ["di\"", "say \"hi |there\" ok", "say \"|\" ok"],
    ["da\"", "say \"hi |there\" ok", "say |ok"],
    ["di\"", "|say \"hi\"", "say \"|\""],
    ["di'", "x = 'a|b';", "x = '|';"],
    ["da'", "x = 'a|b';", "x =|;"],
    ["di`", "`co|de`", "`|`"],
    ["da`", "a `co|de`", "|a"],
    ["ci\"new<Esc>", "a \"o|ld\" b", "a \"ne|w\" b"],
    ["di\"", "\"a\\\"b|c\"", "\"|\""],
    ["di\"", "no |quotes", "no |quotes"],
    ["di\"", "\"a\" x |\"b\"", "\"a\" x \"|\""],
  ],
  "bracket objects": [
    ["di(", "f(a|, b) c", "f(|) c"],
    ["da(", "f(a|, b) c", "f| c"],
    ["di)", "f(a, |b)", "f(|)"],
    ["dib", "f(a|)", "f(|)"],
    ["dab", "f(a|)", "|f"],
    ["di(", "f|oo(bar)", "foo(|)"],
    ["di(", "(a (b|) c)", "(a (|) c)"],
    ["d2i(", "(a (b|) c)", "(|)"],
    ["di(", "|(a)", "(|)"],
    ["di(", "(a|)", "(|)"],
    ["di[", "v[i|dx]", "v[|]"],
    ["da]", "v[i|dx];", "v|;"],
    ["di{", "{ a|b }", "{|}"],
    ["diB", "{ a|b }", "{|}"],
    ["daB", "x { a|b }", "x| "],
    ["di<", "Vec<St|r>", "Vec<|>"],
    ["da>", "a <b|> c", "a | c"],
    ["di{", BLOCK.replace("one", "o|ne"), "fn f() {\n|}\n"],
    ["ci{x<Esc>", BLOCK.replace("one", "o|ne"), "fn f() {\n    |x\n}\n"],
    ["yi{P", "{\n |a\n}", "{\n |a\n a\n}"],
    ["di(", "no |brackets", "no |brackets"],
  ],
  "tag objects": [
    ["dit", "<a><b>te|xt</b></a>", "<a><b>|</b></a>"],
    ["dat", "<a><b>te|xt</b></a>", "<a>|</a>"],
    ["d2it", "<a><b>te|xt</b></a>", "<a>|</a>"],
    ["cit!<Esc>", "<p class=\"x\">o|ld</p>", "<p class=\"x\">|!</p>"],
    ["dit", "<p>a<br/>b|c</p>", "<p>|</p>"],
    ["dit", "no |tags", "no |tags"],
  ],
  "visual characters": [
    ["vd", "a|bc", "a|c"],
    ["vld", "a|bcd", "a|d"],
    ["vwd", "|foo bar", "|ar"],
    ["ved", "|foo bar", "| bar"],
    ["v$d", "a|bc\nd", "a|d"],
    ["vhhd", "abc|d", "|a"],
    ["vjd", "a|bc\ndef", "a|f"],
    ["vlyP", "|abc", "a|babc"],
    ["vlcX<Esc>", "|abc", "|Xc"],
    ["vlsX<Esc>", "|abc", "|Xc"],
    ["vx", "|abc", "|bc"],
    ["vlU", "|abc", "|ABc"],
    ["vlu", "|ABC", "|abC"],
    ["vl~", "|aBc", "|Abc"],
    ["vlgU", "|abc", "|ABc"],
    ["vlrx", "|abc", "|xxc"],
    ["viwd", "f|oo bar", "| bar"],
    ["vawd", "f|oo bar", "|bar"],
    ["vi(d", "(a|b)", "(|)"],
    ["va\"d", "x \"a|b\"", "|x"],
    ["vipd", "a\n|b\n\nc", "|\nc"],
    ["vv", "a|bc", "a|bc"],
    ["vlohd", "a|bcd", "|d"],
    ["v<Esc>x", "a|bc", "a|c"],
    ["v<C-c>x", "a|bc", "a|c"],
    ["vlSb", "|ab c", "|(ab) c"],
    ["viwS\"", "a f|oo", "a |\"foo\""],
    ["viwS<i>", "f|oo", "|<i>foo</i>"],
    ["vl>", "a|bc\nd", "  |abc\nd"],
    ["vj>", "|a\nb\nc", "  |a\n  b\nc"],
    ["v<", "    |a", "  |a"],
    ["vj2>", "|a\nb", "    |a\n    b"],
    ["vjJ", "|a\nb\nc", "a| b\nc"],
    ["vjgc", "|a\nb", "|// a\n// b"],
    ["viwgq", "|one\ntwo", "|one\ntwo"],
    ["viwp", "|x yy", "|x yy"],
    ["yiwwviwp", "|foo bar", "foo fo|o"],
    ["yiwwviwpwP", "|a b c", "a a |bc"],
    ["vf,d", "|ab,cd", "|cd"],
    ["vt,d", "|ab,cd", "|,cd"],
    ["vGd", "a\n|b\nc", "|a\n"],
    ["vggd", "a\n|b\nc", "|\nc"],
  ],
  "visual lines": [
    ["Vd", "a\n|b\nc", "a\n|c"],
    ["Vjd", "|a\nb\nc", "|c"],
    ["Vkd", "a\nb\n|c\n", "|a\n"],
    ["VyP", "|a\nb", "|a\na\nb"],
    ["Vyp", "a|b\nc", "ab\n|ab\nc"],
    ["VcX<Esc>", "a\n  |b\nc", "a\n  |X\nc"],
    ["VsX<Esc>", "|a\nb", "|X\nb"],
    ["V>", "|a\nb", "  |a\nb"],
    ["VjU", "|a\nb\nc", "|A\nB\nc"],
    ["VGd", "a\n|b\nc", "|a"],
    ["Vrx", "|ab\nc", "|xx\nc"],
    ["VJ", "|a\nb", "a| b"],
    ["Vp", "|a\nb", "|a\nb"],
    ["yyjVp", "|a\nb\nc", "a\n|a\nc"],
    ["VS{", "  |a();", "  |{\n    a();\n  }"],
    ["vVd", "a\n|b\nc", "a\n|c"],
    ["Vvlx", "a|bc", "|a"],
    ["2Vd", "|a\nb\nc", "|c"],
    ["vlD", "a\n|bcd\ne", "a\n|e"],
    ["vlY2p", "|ab\nc", "ab\n|ab\nab\nc"],
  ],
  "visual blocks": [
    ["<C-v>jd", "a|bc\ndef", "a|c\ndf"],
    ["<C-v>jld", "a|bcd\nefgh", "a|d\neh"],
    ["<C-v>jjx", "|abc\ndef\nghi", "|bc\nef\nhi"],
    ["<C-v>jyP", "|ab\ncd", "|aab\nccd"],
    ["<C-v>jyjp", "|ab\ncd\nef", "ab\nc|ad\necf"],
    ["<C-v>jcX<Esc>", "a|bc\ndef", "a|Xc\nd|Xf"],
    ["<C-v>jsX<Esc>", "a|bc\ndef", "a|Xc\nd|Xf"],
    ["<C-v>jI-<Esc>", "a|b\ncd", "a|-b\nc|-d"],
    ["<C-v>jA-<Esc>", "|ab\ncd", "a|-b\nc|-d"],
    ["<C-v>2jI#<Esc>", "|a\n\nb", "|#a\n\n|#b"],
    ["<C-v>j$A;<Esc>", "|ab\ncdef", "ab|;\ncdef|;"],
    ["<C-v>jA;<Esc>", "abc|d\nx", "abcd|;\nx   |;"],
    ["<C-v>j$d", "a|bc\ndefg", "|a\nd"],
    ["<C-v>jrx", "a|bc\ndef", "a|xc\ndxf"],
    ["<C-v>jU", "a|bc\ndef", "a|Bc\ndEf"],
    ["<C-v>ljd", "|abc\ndef", "|c\nf"],
    ["<C-v>jdP", "|abc\ndef", "|abc\ndef"],
    ["<C-v>jD", "a|bc\ndef", "|a\nd"],
    ["<C-v>jI-<Esc>u", "a|b\ncd", "a|b\ncd"],
    ["<C-v>j<Esc>x", "|ab\ncd", "ab\n|d"],
    ["<C-v>jd.", "|abc\ndef", "|c\nf"],
    ["<C-v>jI> <Esc>", "|a\nb", ">| a\n>| b"],
  ],
  "several cursors with gl": [
    ["glcX<Esc>", "|foo bar foo", "|X bar |X"],
    ["glglcX<Esc>", "|a a a", "|X |X |X"],
    ["gld", "f|oo x foo", "| x| "],
    ["gLd", "foo x f|oo", "| x| "],
    ["glIz<Esc>", "|ab ab", "|zab |zab"],
    ["glAz<Esc>", "|ab ab", "ab|z ab|z"],
    ["glU", "|ab cab ab", "|AB cab |AB"],
    ["gl<Esc>x", "|ab ab", "a| |a"],
    ["gl<Esc><Esc>x", "|ab ab", "ab |a"],
    ["gl<Esc>ix<Esc>", "|ab ab", "a|xb a|xb"],
    ["gl<Esc>dw", "|ab ab", "a|a"],
    ["gl<Esc>ywP", "|a b a", "a| a b |aa"],
    ["viwgl~", "|ab ab", "|AB |AB"],
  ],
  "dot repeat of visual": [
    ["vld.", "|abcdef", "|ef"],
    ["Vd.", "|a\nb\nc", "|c"],
    ["V>j.", "|a\nb\nc", "  a\n  |b\nc"],
    ["vlU$h.", "|abcd", "AB|CD"],
    ["viwcX<Esc>w.", "|foo bar", "X |X"],
  ],
};

for (const [group, rows] of Object.entries(cases)) {
  test(`visual: ${group}`, async () => {
    expect(await run(rows)).toEqual([]);
  });
}

test("visual selections are what the editor is told to show", async () => {
  const state = setup("|abc\ndef");
  const shown = () => state.host.selections_.map((s) => `${s.anchor.line}:${s.anchor.column}-${s.head.line}:${s.head.column}`);
  await type(state, "v");
  expect(shown()).toEqual(["0:0-0:1"]);
  await type(state, "l");
  expect(shown()).toEqual(["0:0-0:2"]);
  await type(state, "o");
  expect(shown()).toEqual(["0:2-0:0"]);
  await type(state, "<Esc>V");
  expect(shown()).toEqual(["0:0-0:3"]);
  await type(state, "j");
  expect(shown()).toEqual(["0:0-1:3"]);
  await type(state, "<Esc>0<C-v>kl");
  expect(shown()).toEqual(["1:0-1:2", "0:0-0:2"]);
});

test("a selection made with the mouse is visual mode", async () => {
  const state = setup("|hello world");
  state.vim.adopt([{ anchor: { line: 0, column: 0 }, head: { line: 0, column: 5 } }]);
  expect(state.vim.mode).toBe("visual");
  await type(state, "d");
  expect(marked(state)).toBe("| world");
  state.vim.adopt([{ anchor: { line: 0, column: 6 }, head: { line: 0, column: 6 } }]);
  expect(state.vim.mode).toBe("normal");
  expect(marked(state)).toBe(" worl|d");
});

test("tree-sitter objects ask the parse", async () => {
  const state = setup("fn a() {\n  |x\n}\nfn b() {}");
  state.host.object = { start: { line: 0, column: 0 }, end: { line: 2, column: 1 } };
  await type(state, "daf");
  expect(state.host.text).toBe("\nfn b() {}");
  await type(state, "vic<Esc>dia");
  expect(state.host.calls.filter((c) => c.startsWith("object"))).toEqual([
    "object function true",
    "object class false",
    "object argument false",
  ]);
});
