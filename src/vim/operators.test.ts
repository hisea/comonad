// Operators, edits, registers and repeating: keys to text, as Vim leaves it.
// `|` marks the cursor before and after.

import { expect } from "nsh/test";
import { test } from "../testing/testing";
import { marked, run, setup, type, type Setup } from "./testHost";

type Case = [keys: string, before: string, after: string];

const cases: Record<string, Case[]> = {
  delete: [
    ["dw", "|foo bar", "|bar"],
    ["dw", "foo |bar", "foo| "],
    ["dw", "|foo\nbar", "|\nbar"],
    ["d2w", "|a b c", "|c"],
    ["2dw", "|a b c", "|c"],
    ["2d2w", "|a b c d e", "|e"],
    ["dW", "|a.b c", "|c"],
    ["de", "|foo bar", "| bar"],
    ["db", "foo |bar", "|bar"],
    ["dge", "foo ba|r", "f|o"],
    ["d$", "ab|cd", "a|b"],
    ["D", "ab|cd\nef", "a|b\nef"],
    ["d0", "ab|cd", "|cd"],
    ["d^", "  ab|cd", "  |cd"],
    ["dl", "ab|c", "a|b"],
    ["dh", "a|bc", "|bc"],
    ["dd", "a\n|b\nc", "a\n|c"],
    ["dd", "a\nb\n|c", "a\n|b"],
    ["dd", "a\nb\n|c\n", "a\n|b\n"],
    ["dd", "|a", "|"],
    ["2dd", "|a\nb\nc", "|c"],
    ["d2d", "|a\nb\nc", "|c"],
    ["9dd", "a\n|b\nc", "|a"],
    ["dj", "|a\nb\nc", "|c"],
    ["dk", "a\nb\n|c\nd", "a\n|d"],
    ["dj", "a\nb\n|c", "a\nb\n|c"],
    ["dG", "a\n|b\nc", "|a"],
    ["dgg", "a\n|b\nc", "|c"],
    ["d2G", "|a\nb\nc", "|c"],
    ["dfc", "|abcd", "|d"],
    ["dtc", "|abcd", "|cd"],
    ["dFa", "abc|d", "|d"],
    ["df.;", "|a.b.c", "b|.c"],
    ["d%", "|(a b) c", "| c"],
    ["d}", "|a\nb\n\nc", "|\nc"],
    ["d{", "a\n\nb\n|c", "a\n|c"],
    ["d)", "|One. Two.", "|Two."],
    ["d/c<CR>", "|abcd", "|cd"],
    ["d?a<CR>", "abc|d", "|d"],
    ["d*", "|foo x foo", "|foo"],
    ["x", "a|bc", "a|c"],
    ["x", "ab|c", "a|b"],
    ["3x", "|abcd", "|d"],
    ["9x", "a|bc", "|a"],
    ["x", "|\na", "|\na"],
    ["X", "ab|c", "a|c"],
    ["X", "|abc", "|abc"],
    ["<Del>", "|ab", "|b"],
    ["dv<Esc>", "|abc", "|abc"],
    ["d<Esc>x", "|abc", "|bc"],
    ["dH", "a\nb\n|c", "|"],
  ],
  change: [
    ["cwX<Esc>", "|foo bar", "|X bar"],
    ["cwX<Esc>", "f|oo bar", "f|X bar"],
    ["cwX<Esc>", "fo|o bar", "fo|X bar"],
    ["cw-<Esc>", "a| b", "a|-b"],
    ["c2wX<Esc>", "|a b c", "|X c"],
    ["ceX<Esc>", "|foo bar", "|X bar"],
    ["c$X<Esc>", "ab|cd", "ab|X"],
    ["CX<Esc>", "ab|cd\ne", "ab|X\ne"],
    ["ccX<Esc>", "a\n  b|c\nd", "a\n  |X\nd"],
    ["SX<Esc>", "  a|b", "  |X"],
    ["2ccX<Esc>", "|a\nb\nc", "|X\nc"],
    ["sX<Esc>", "a|bc", "a|Xc"],
    ["3sX<Esc>", "|abcd", "|Xd"],
    ["cbX<Esc>", "foo |bar", "|Xbar"],
    ["cjX<Esc>", "|a\nb\nc", "|X\nc"],
    ["cc<Esc>", "  a|b", "|"],
  ],
  insert: [
    ["iX<Esc>", "a|b", "a|Xb"],
    ["aX<Esc>", "a|b", "ab|X"],
    ["aX<Esc>", "|", "|X"],
    ["IX<Esc>", "  a|b", "  |Xab"],
    ["AX<Esc>", "|ab", "ab|X"],
    ["gIX<Esc>", "  a|b", "|X  ab"],
    ["oX<Esc>", "|a\nb", "a\n|X\nb"],
    ["OX<Esc>", "a\n|b", "a\n|X\nb"],
    ["oX<Esc>", "  a|b", "  ab\n  |X"],
    ["OX<Esc>", "  a|b", "  |X\n  ab"],
    ["oX<Esc>", "|if a {\n}", "if a {\n  |X\n}"],
    // A file without a final newline gains one here: its empty line is not a line.
    ["o<Esc>", "  |a", "|  a\n"],
    ["o<Esc>", "  |a\n", "  a\n|\n"],
    ["3iab<Esc>", "|", "ababa|b"],
    ["3a-<Esc>", "|x", "x--|-"],
    ["2oX<Esc>", "|a", "a\nX\n|X"],
    ["iab<BS>c<Esc>", "|", "a|c"],
    ["ia<CR>b<Esc>", "|", "a\n|b"],
    ["i<Tab>x<Esc>", "|", "  |x"],
    ["ifoo bar<C-w><Esc>", "|", "foo| "],
    ["ifoo<C-u><Esc>", "  |", " | "],
    ["i<C-c>", "ab|c", "a|bc"],
    ["ia<C-r>\"<Esc>", "|", "|a"],
    ["yiwA <C-r>0<Esc>", "|foo", "foo fo|o"],
    ["A!<C-o>0?<Esc>", "|abc", "|?abc!"],
    ["gi!<Esc>", "|abc", "|!abc"],
    ["aX<Esc>ggjgi!<Esc>", "a|\nb", "aX|!\nb"],
    ["<C-a>", "|x", "|x"],
  ],
  "replace mode": [
    ["RXY<Esc>", "a|bcd", "aX|Yd"],
    ["RXY<Esc>", "a|b", "aX|Y"],
    ["RXYZ<BS><Esc>", "|abcd", "X|Ycd"],
    ["RXY<BS><BS><Esc>", "|abcd", "|abcd"],
    ["2Rab<Esc>", "|123456", "aba|b56"],
    ["R<CR><Esc>", "a|bc", "a\n|bc"],
  ],
  "case operators": [
    ["guw", "|FOO Bar", "|foo Bar"],
    ["gUw", "|foo bar", "|FOO bar"],
    ["g~w", "|fOo bar", "|FoO bar"],
    ["gUiw", "f|oo bar", "|FOO bar"],
    ["guu", "AB|C\nD", "|abc\nD"],
    ["gugu", "AB|C\nD", "|abc\nD"],
    ["gUU", "a|bc", "|ABC"],
    ["gUgU", "a|bc", "|ABC"],
    ["g~~", "aB|c", "|AbC"],
    ["gUj", "|a\nb\nc", "|A\nB\nc"],
    ["gU$", "a|bc", "a|BC"],
    ["~", "|abc", "A|bc"],
    ["3~", "|aBcd", "AbC|d"],
    ["9~", "|ab", "A|B"],
  ],
  indent: [
    [">>", "|a\nb", "  |a\nb"],
    ["2>>", "|a\nb\nc", "  |a\n  b\nc"],
    [">j", "|a\nb\nc", "  |a\n  b\nc"],
    [">ip", "|a\nb\n\nc", "  |a\n  b\n\nc"],
    ["<<", "    |a", "  |a"],
    ["<<", " |a", "|a"],
    ["<<", "|a", "|a"],
    ["<j", "  |a\n    b", "|a\n  b"],
    [">>", "|\nb", "|\nb"],
    [">G", "a\n|b\nc", "a\n  |b\n  c"],
    ["=G", "|fn a() {\nb();\n}", "|fn a() {\n  b();\n}"],
    ["=j", "if x {\n|      y\n  z", "if x {\n  |y\n  z"],
    ["==", "{\n|x", "{\n  |x"],
    ["==", "  a\n      |b", "  a\n  |b"],
    ["gg=G", "{\n[\n1\n]\n|}", "|{\n  [\n    1\n  ]\n}"],
  ],
  "gq and gc": [
    ["gcc", "|let a;", "|// let a;"],
    ["gcc", "  // |let a;", "  |let a;"],
    ["2gcc", "|a\nb\nc", "|// a\n// b\nc"],
    ["gcj", "|  a\n    b", "  |// a\n  //   b"],
    ["gcip", "|a\n\nb", "|// a\n\nb"],
    ["gcG", "// a\n|// b\nc", "// a\n|// // b\n// c"],
    ["gqq", "|aaaaaaaaaa bbbbbbbbbb cccccccccc dddddddddd eeeeeeeeee ffffffffff gggggggggg hhhhhhhhhh", "aaaaaaaaaa bbbbbbbbbb cccccccccc dddddddddd eeeeeeeeee ffffffffff gggggggggg\n|hhhhhhhhhh"],
    ["gqj", "// short\n|// lines", "// short\n|// lines"],
    ["gqip", "|one\ntwo\nthree\n\nfour", "|one two three\n\nfour"],
  ],
  "join and replace char": [
    ["J", "|foo\nbar", "foo| bar"],
    ["J", "|foo\n   bar", "foo| bar"],
    ["J", "|foo(\n)", "foo(|)"],
    ["J", "|foo \nbar", "foo |bar"],
    ["J", "|a\n\nb", "|a\nb"],
    ["3J", "|a\nb\nc\nd", "a b| c\nd"],
    ["J", "a\n|b", "a\n|b"],
    ["gJ", "|foo\n  bar", "foo|  bar"],
    ["rx", "a|bc", "a|xc"],
    ["3rx", "|abcd", "xx|xd"],
    ["5rx", "|abc", "|abc"],
    ["r<CR>", "a|bc", "a\n|c"],
    ["r(", "|x", "|("],
  ],
  numbers: [
    ["<C-a>", "|9", "1|0"],
    ["<C-a>", "a| = 41;", "a = 4|2;"],
    ["<C-x>", "|0", "-|1"],
    ["<C-a>", "|-1", "|0"],
    ["5<C-a>", "v|10", "v1|5"],
    ["10<C-x>", "|5", "-|5"],
    ["<C-a>", "|007", "00|8"],
    ["<C-a>", "|0x0f", "0x1|0"],
    ["<C-a>", "1 |x 2", "1 x |3"],
    ["<C-a>", "|abc", "|abc"],
  ],
  "yank and put": [
    ["yyp", "|a\nb", "a\n|a\nb"],
    ["yyP", "a\n|b", "a\n|b\nb"],
    ["Yp", "|a", "a\n|a"],
    ["2yyGp", "|a\nb\nc", "a\nb\nc\n|a\nb"],
    ["yyGp", "|  a\nb", "  a\nb\n  |a"],
    ["yy3p", "|a", "a\n|a\na\na"],
    ["yyp", "a|\n", "a\n|a\n"],
    ["ywP", "|foo bar", "foo| foo bar"],
    ["yiwA <Esc>p", "|foo", "foo fo|o"],
    ["yw$p", "|ab cd", "ab cdab| "],
    ["yl2p", "|ab", "aa|ab"],
    ["xp", "|ab", "b|a"],
    ["ddp", "|a\nb\nc", "b\n|a\nc"],
    ["ddkP", "a\n|b\nc", "|b\na\nc"],
    ["y$p", "a|b", "ab|b"],
    ["yjjp", "|a\nb\nc", "a\nb\n|a\nb\nc"],
    ["ykp", "a\n|b", "a\n|a\nb\nb"],
    ["yy", "a|b\nc", "a|b\nc"],
    ["yk", "a\n|b", "|a\nb"],
    ["yb", "foo |bar", "|foo bar"],
    ["y}P", "|a\nb\n\nc", "|a\nb\na\nb\n\nc"],
    ["P", "|abc", "|abc"],
  ],
  registers: [
    ["\"ayiwwviw\"ap", "|foo bar", "foo fo|o"],
    ["\"ayyj\"Ayy\"ap", "|a\nb\nc", "a\nb\n|a\nb\nc"],
    ["\"add\"ap", "|a\nb", "b\n|a"],
    ["yiw\"_diwP", "|foo", "fo|o"],
    ["yiwj\"_ddP", "|x\ny", "|xx"],
    ["yiwjdd\"0P", "|x\ny", "|xx"],
    ["dddd\"2p", "|a\nb\nc", "c\n|a"],
    ["dddd\"1p", "|a\nb\nc", "c\n|b"],
    ["\"+yiw$\"+p", "|ab c", "ab ca|b"],
    ["\"*yiw$\"*p", "|ab c", "ab ca|b"],
    ["\"zp", "|a", "|a"],
  ],
  "dot repeat": [
    ["x.", "|abc", "|c"],
    ["2x.", "|abcdef", "|ef"],
    ["x3.", "|abcdef", "|ef"],
    ["dw.", "|a b c", "|c"],
    ["dd.", "|a\nb\nc", "|c"],
    ["cwX<Esc>w.", "|a b", "X |X"],
    ["iab<Esc>.", "|", "aa|bb"],
    ["A;<Esc>j.", "|a\nb", "a;\nb|;"],
    ["oX<Esc>.", "|a", "a\nX\n|X"],
    [">>.", "|a", "    |a"],
    ["rxl.", "|abc", "x|xc"],
    ["~.", "|abc", "AB|c"],
    ["J.", "|a\nb\nc", "a b| c"],
    ["yyp.", "|a", "a\na\n|a"],
    ["<C-a>.", "|1", "|3"],
    ["3<C-a>.", "|1", "|7"],
    ["ciwX<Esc>w.", "|foo bar", "X |X"],
    ["sX<Esc>l.", "|ab", "X|X"],
    ["df,.", "|a,b,c", "|c"],
    ["d/b<CR>.", "|a b c b d", "|b d"],
    ["v$<Esc>x.", "|abcd", "a|b"],
    ["iX<BS>Y<Esc>.", "|", "|YY"],
  ],
  "undo and redo": [
    ["xu", "a|bc", "a|bc"],
    ["xxuu", "|abc", "|abc"],
    ["xxu<C-r>", "|abc", "|c"],
    ["iabc<Esc>u", "|x", "|x"],
    ["cwfoo<Esc>u", "|bar", "|bar"],
    ["ox<Esc>u", "|a", "|a"],
    ["3iab<Esc>u", "|z", "|z"],
    ["ddu", "a\n|b\nc", "a\n|b\nc"],
    ["x2u", "|ab", "|ab"],
    ["xx2u", "|abc", "|abc"],
    ["u", "|a", "|a"],
  ],
  surround: [
    ["ysiw\"", "he|llo w", "|\"hello\" w"],
    ["ysiw)", "|foo", "|(foo)"],
    ["ysiw(", "|foo", "|( foo )"],
    ["ysiwb", "|foo", "|(foo)"],
    ["ysiw]", "|foo", "|[foo]"],
    ["ysiwB", "|foo", "|{foo}"],
    ["ysiw{", "|foo", "|{ foo }"],
    ["ysiw>", "|foo", "|<foo>"],
    ["ysiw'", "|foo", "|'foo'"],
    ["ysiw<em>", "|foo", "|<em>foo</em>"],
    ["ysiwtdiv class=\"a\"><Esc>", "|foo", "|<div class=\"a\">foo</div>"],
    ["ysw\"", "|foo bar", "|\"foo\" bar"],
    ["ys$\"", "a |b c", "a |\"b c\""],
    ["yss)", "  |foo bar", "  |(foo bar)"],
    ["ysa\")", "a \"b|c\" d", "a |(\"bc\") d"],
    ["ds\"", "\"a|b\" c", "|ab c"],
    ["ds)", "f(a|b)", "f|ab"],
    ["ds(", "f( a|b )", "f|ab"],
    ["dsB", "{a|}", "|a"],
    ["ds]", "[|a]", "|a"],
    ["dst", "<b>x|y</b>", "|xy"],
    ["cs\"'", "\"a|b\"", "|'ab'"],
    ["cs)]", "(a|b)", "|[ab]"],
    ["cs){", "(a|b)", "|{ ab }"],
    ["cs(]", "( a|b )", "|[ab]"],
    ["cs\"<q>", "\"a|b\"", "|<q>ab</q>"],
    ["cst<h1>", "<b>x|</b>", "|<h1>x</h1>"],
    ["ds\"", "|no quotes", "|no quotes"],
    ["ds\".", "\"a|\" \"b\"", "a |b"],
  ],
};

for (const [group, rows] of Object.entries(cases)) {
  test(`operators: ${group}`, async () => {
    expect(await run(rows)).toEqual([]);
  });
}

function read(before: string, adjust?: (state: Setup) => void): Setup {
  const state = setup(before);
  state.host.readOnly = true;
  adjust?.(state);
  return state;
}

test("a read-only view moves, searches and yanks, and says editing keys cannot", async () => {
  for (const keys of ["x", "dd", "cc", "i", "a", "o", "p", "rx", "J", ">>", "u", ".", "D", "s", "~", "gUw", "ysiw)", "<C-a>", "R", "vd", "Vc"]) {
    const state = read("|foo bar\nbaz");
    await type(state, keys);
    expect(`${keys} ${state.host.state?.message}`).toBe(`${keys} This view is read-only`);
    expect(state.host.text).toBe("foo bar\nbaz");
  }
  const state = read("|foo bar\nbaz");
  await type(state, "w");
  expect(marked(state)).toBe("foo |bar\nbaz");
  await type(state, "yy");
  expect(state.host.clipboard).toBe("foo bar\n");
  await type(state, "/baz<CR>yiw");
  expect(state.host.clipboard).toBe("baz");
});

test("the unnamed register is the system clipboard, and text copied elsewhere pastes", async () => {
  const state = setup("|ab");
  state.host.clipboard = "from outside";
  await type(state, "P");
  expect(state.host.text).toBe("from outsideab");
  const lines = setup("|ab");
  lines.host.clipboard = "line\n";
  await type(lines, "p");
  expect(lines.host.text).toBe("ab\nline");
  await type(lines, "yiw");
  expect(lines.host.clipboard).toBe("line");
});

test("q and @ do nothing in normal mode", async () => {
  const state = setup("|abc");
  await type(state, "q@");
  expect(marked(state)).toBe("|abc");
  expect(state.host.state?.mode).toBe("normal");
  expect(state.host.state?.pending).toBe("");
});

test("the status names the mode, the pending keys and the line being typed", async () => {
  const state = setup("|abc");
  const status = () => `${state.host.state?.mode} ${state.host.state?.pending}|${state.host.state?.line ?? ""}`;
  await type(state, "2d");
  expect(status()).toBe("operator 2d|");
  await type(state, "<Esc>i");
  expect(status()).toBe("insert |");
  await type(state, "<Esc>R");
  expect(status()).toBe("replace |");
  await type(state, "<Esc>v");
  expect(status()).toBe("visual |");
  await type(state, "V");
  expect(status()).toBe("vline |");
  await type(state, "<C-v>");
  expect(status()).toBe("vblock |");
  await type(state, "<Esc>:se");
  expect(status()).toBe("command |:se");
});

test("escape with nothing to cancel is the app's", async () => {
  const state = setup("|abc");
  await type(state, "<Esc>");
  expect(state.host.calls).toEqual(["escape"]);
});
