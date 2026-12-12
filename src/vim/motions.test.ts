// Motions, keys to cursor: each row is the keys, the text with `|` at the
// cursor, and the text with `|` where the cursor ends, as Vim moves it.

import { expect } from "nsh/test";
import { test } from "../testing/testing";
import { marked, run, setup, type } from "./testHost";

type Case = [keys: string, before: string, after: string];

const CODE = "fn main() {\n    let total = add(1, 2);\n\n    print(total);\n}\n";

const cases: Record<string, Case[]> = {
  "h j k l": [
    ["l", "|abc", "a|bc"],
    ["lll", "|abc", "ab|c"],
    ["h", "ab|c", "a|bc"],
    ["h", "|abc", "|abc"],
    ["2l", "|abcd", "ab|cd"],
    ["j", "a|bc\ndef", "abc\nd|ef"],
    ["k", "abc\nd|ef", "a|bc\ndef"],
    ["j", "abc|d\nx\nlonger", "abcd\n|x\nlonger"],
    ["jj", "abc|d\nx\nlonger", "abcd\nx\nlon|ger"],
    ["$jj", "|ab\nxxxxx\nc", "ab\nxxxxx\n|c"],
    ["$j", "|ab\nxxxxx\nc", "ab\nxxxx|x\nc"],
    ["2j", "|a\nb\nc\nd", "a\nb\n|c\nd"],
    ["9j", "|a\nb\nc\n", "a\nb\n|c\n"],
    ["<Down><Right>", "|ab\ncd", "ab\nc|d"],
    ["<Up><Left>", "ab\nc|d", "|ab\ncd"],
    ["<Space><Space>", "a|b\ncd", "ab\nc|d"],
    ["<BS>", "ab\n|cd", "a|b\ncd"],
    ["l", "|😀x", "😀|x"],
    ["h", "😀|x", "|😀x"],
  ],
  words: [
    ["w", "|foo bar", "foo |bar"],
    ["w", "f|oo.bar", "foo|.bar"],
    ["ww", "|foo.bar", "foo.|bar"],
    ["W", "|foo.bar baz", "foo.bar |baz"],
    ["w", "foo |bar\nbaz", "foo bar\n|baz"],
    ["w", "|foo\n\nbar", "foo\n|\nbar"],
    ["ww", "|foo\n\nbar", "foo\n\n|bar"],
    ["2w", "|a b c", "a b |c"],
    ["w", "fo|o", "fo|o"],
    ["e", "|foo bar", "fo|o bar"],
    ["ee", "|foo bar", "foo ba|r"],
    ["E", "|a.b c", "a.|b c"],
    ["e", "fo|o\n\nbar", "foo\n\nba|r"],
    ["b", "foo |bar", "|foo bar"],
    ["b", "foo b|ar", "foo |bar"],
    ["bb", "foo.bar| x", "foo|.bar x"],
    ["B", "a foo.bar| x", "a |foo.bar x"],
    ["b", "foo\n|bar", "|foo\nbar"],
    ["b", "foo\n\n|bar", "foo\n|\nbar"],
    ["ge", "foo ba|r", "fo|o bar"],
    ["ge", "foo |bar", "fo|o bar"],
    ["gE", "a.b c.d| x", "a.b c.|d x"],
    ["w", "|héllo wörld", "héllo |wörld"],
  ],
  "line ends": [
    ["0", "  ab|c", "|  abc"],
    ["^", "  ab|c", "  |abc"],
    ["$", "|abc", "ab|c"],
    ["2$", "|ab\ncd", "ab\nc|d"],
    ["g_", "|abc   ", "ab|c   "],
    ["<End>", "|abc", "ab|c"],
    ["<Home>", "ab|c", "|abc"],
    ["3|", "|abcdef", "ab|cdef"],
    ["+", "a|b\n  cd", "ab\n  |cd"],
    ["-", "  ab\nc|d", "  |ab\ncd"],
    ["<CR>", "a|b\n cd", "ab\n |cd"],
    ["2_", "|ab\n cd", "ab\n |cd"],
  ],
  "gg G": [
    ["gg", "a\nb\nc|c", "|a\nb\ncc"],
    ["G", "|a\nb\n  c\n", "a\nb\n  |c\n"],
    ["2G", "|a\n  b\nc", "a\n  |b\nc"],
    ["2gg", "a\n  b\n|c", "a\n  |b\nc"],
    ["99G", "|a\nb", "a\n|b"],
    ["50%", "|a\nb\nc\nd", "a\n|b\nc\nd"],
    ["100%", "|a\nb\nc\nd", "a\nb\nc\n|d"],
  ],
  "f t ; ,": [
    ["fc", "|abcabc", "ab|cabc"],
    ["2fc", "|abcabc", "abcab|c"],
    ["Fa", "abcab|c", "abc|abc"],
    ["tc", "|abcabc", "a|bcabc"],
    ["Ta", "abcab|c", "abca|bc"],
    ["fc;", "|abcabc", "abcab|c"],
    ["fc;,", "|abcabc", "ab|cabc"],
    ["tc;", "|abcabc", "abca|bc"],
    ["fz", "|abc", "|abc"],
    ["Fc,", "abcab|c", "abcab|c"],
    ["f<Space>", "|ab cd", "ab| cd"],
  ],
  brackets: [
    ["%", "|(a(b)c)", "(a(b)c|)"],
    ["%", "(a(b)c|)", "|(a(b)c)"],
    ["%", "x = |foo[1]", "x = foo[1|]"],
    ["%", CODE.replace("fn main() {", "fn main() |{"), CODE.replace("\n}\n", "\n|}\n")],
    ["%", CODE.replace("\n}\n", "\n|}\n"), CODE.replace("fn main() {", "fn main() |{")],
    ["%", "|no brackets", "|no brackets"],
    ["[(", "(a (b) |c)", "|(a (b) c)"],
    ["])", "(|a (b) c)", "(a (b) c|)"],
    ["[{", "{ {a} |}", "|{ {a} }"],
    ["]}", "{| {a} }", "{ {a} |}"],
  ],
  "paragraphs and sentences": [
    ["}", "|a\nb\n\nc\nd", "a\nb\n|\nc\nd"],
    ["}}", "|a\nb\n\nc\nd", "a\nb\n\nc\n|d"],
    ["{", "a\nb\n\nc\n|d", "a\nb\n|\nc\nd"],
    ["{{", "a\nb\n\nc\n|d", "|a\nb\n\nc\nd"],
    [")", "|One two. Three! Four?", "One two. |Three! Four?"],
    ["2)", "|One two. Three! Four?", "One two. Three! |Four?"],
    ["(", "One two. Three! |Four?", "One two. |Three! Four?"],
    ["(", "One two. Thr|ee! Four?", "One two. |Three! Four?"],
    [")", "|End.\nNext one.", "End.\n|Next one."],
  ],
  "H M L": [
    ["H", "a\n  b\nc\n|d", "|a\n  b\nc\nd"],
    ["L", "|a\nb\nc\n  d", "a\nb\nc\n  |d"],
    ["M", "|a\nb\nc\nd\ne", "a\nb\n|c\nd\ne"],
    ["2H", "a\nb\nc\n|d", "a\n|b\nc\nd"],
    ["2L", "|a\nb\nc\nd", "a\nb\n|c\nd"],
  ],
  search: [
    ["/bar<CR>", "|foo bar", "foo |bar"],
    ["/o<CR>n", "|foo boo", "fo|o boo"],
    ["/o<CR>nn", "|foo boo", "foo b|oo"],
    ["/o<CR>N", "|foo boo", "foo bo|o"],
    ["?a<CR>", "abc a|bc", "abc |abc"],
    ["?a<CR>n", "a a a|", "a |a a"],
    ["/a<CR>", "x|a", "x|a"],
    ["2/a<CR>", "|.a a", ".a |a"],
    ["/b.r<CR>", "|foo bar", "foo |bar"],
    ["/Bar<CR>", "|bar Bar", "bar |Bar"],
    ["/bar<CR>", "|x Bar", "x |Bar"],
    ["/bar\\C<CR>", "|x Bar bar", "x Bar |bar"],
    ["/nothing<CR>", "|abc", "|abc"],
    ["/(<CR>", "|abc", "|abc"],
    ["/bar<Esc>", "|foo bar", "|foo bar"],
    ["/bar<BS><BS><BS>foo<CR>", "|x bar foo", "x bar |foo"],
    ["*", "|foo foobar foo", "foo foobar |foo"],
    ["g*", "|foo foobar foo", "foo |foobar foo"],
    ["#", "foo foobar f|oo", "|foo foobar foo"],
    ["**", "|a b a b a", "a b a b |a"],
    ["*n", "|a b a b a", "a b a b |a"],
    ["*N", "|a b a b a", "|a b a b a"],
    ["/x<CR>", "|\nx", "\n|x"],
    ["/^b<CR>", "|ab\nb", "ab\n|b"],
  ],
  marks: [
    ["majj'a", "  a|b\nc\nd", "  |ab\nc\nd"],
    ["majj`a", "  a|b\nc\nd", "  a|b\nc\nd"],
    ["mbG`b", "a|a\nb\nc", "a|a\nb\nc"],
    ["G''", "a\n  |b\nc", "a\n  |b\nc"],
    ["G``", "a\n |b\nc", "a\n |b\nc"],
    ["'z", "|ab", "|ab"],
    ["majOx<Esc>`a", "one\nt|wo", "one\nx\nt|wo"],
  ],
};

for (const [group, rows] of Object.entries(cases)) {
  test(`motions: ${group}`, async () => {
    expect(await run(rows)).toEqual([]);
  });
}

test("jumps are told to the app's history, and ctrl+o and ctrl+i walk it", async () => {
  const state = setup("|a\nb\nc\n(d\n)e");
  await type(state, "Ggg4G%");
  await type(state, "<C-o><C-i><Tab>");
  expect(state.host.calls).toEqual(["jump 0 4", "jump 4 0", "jump 0 3", "jump 3 4", "history -1", "history 1", "history 1"]);
});

test("gd asks for the definition at the cursor", async () => {
  const state = setup("let |x = 1;");
  await type(state, "gd");
  expect(state.host.calls).toEqual(["definition 0:4"]);
});

test("n repeats a query typed into the find bar", async () => {
  const state = setup("|x foo y foo");
  state.host.bar = { text: "foo", regex: false, caseSensitive: false, wholeWord: false };
  await type(state, "n");
  expect(marked(state)).toBe("x |foo y foo");
  await type(state, "n");
  expect(marked(state)).toBe("x foo y |foo");
});

test("a search highlights as it is typed, and :noh takes it away", async () => {
  const state = setup("|abc abc");
  await type(state, "/ab");
  expect(state.host.highlighted?.text).toBe("ab");
  await type(state, "<CR>:noh<CR>");
  expect(state.host.highlighted).toBe(null);
});

test("scrolling moves by half and whole screens", async () => {
  const text = Array.from({ length: 100 }, (_, i) => `line ${i}`).join("\n");
  const state = setup(text);
  await type(state, "<C-d>");
  expect(state.vim.head.line).toBe(9);
  await type(state, "<C-f>");
  expect(state.vim.head.line).toBe(28);
  await type(state, "zzztzb");
  expect(state.host.calls.filter((c) => c.startsWith("scroll center"))).toHaveLength(1);
});
