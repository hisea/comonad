// The command line: `:s`, `:g`, `:sort`, line numbers and the file commands.
// Every one acts on the open file alone.

import { expect } from "nsh/test";
import { test } from "../testing/testing";
import { marked, run, setup, type } from "./testHost";

type Case = [keys: string, before: string, after: string];

const cases: Record<string, Case[]> = {
  "line numbers": [
    [":3<CR>", "|a\nb\n  c\nd", "a\nb\n  |c\nd"],
    [":$<CR>", "|a\nb\nc\n", "a\nb\n|c\n"],
    [":1<CR>", "a\nb\n|c", "|a\nb\nc"],
    [":99<CR>", "|a\nb", "a\n|b"],
    [":+2<CR>", "|a\nb\nc\nd", "a\nb\n|c\nd"],
    [":-1<CR>", "a\n|b", "|a\nb"],
    [":<CR>", "a|b", "a|b"],
  ],
  substitute: [
    [":s/a/X/<CR>", "|a a a\na", "|X a a\na"],
    [":s/a/X/g<CR>", "|a a a\na", "|X X X\na"],
    [":%s/a/X/<CR>", "|a a\na a", "X a\n|X a"],
    [":%s/a/X/g<CR>", "|a a\na a", "X X\n|X X"],
    [":2s/a/X/<CR>", "|a\na\na", "a\n|X\na"],
    [":1,2s/a/X/<CR>", "|a\na\na", "X\n|X\na"],
    [":.,$s/a/X/<CR>", "a\n|a\na", "a\nX\n|X"],
    [":s/b//<CR>", "|abc", "|ac"],
    [":s/b<CR>", "|abc", "|ac"],
    [":s#/#-#g<CR>", "|a/b/c", "|a-b-c"],
    [":s/\\//-/g<CR>", "|a/b/c", "|a-b-c"],
    [":s/(\\w+) (\\w+)/\\2 \\1/<CR>", "|hello world", "|world hello"],
    [":s/(\\w+)/$1$1/<CR>", "|ab cd", "|abab cd"],
    [":s/(?P<x>b)/[${x}]/<CR>", "|abc", "|a[b]c"],
    [":s/b/&&/<CR>", "|abc", "|abbc"],
    [":s/,/\\r/g<CR>", "|a,b,c", "a\nb\n|c"],
    [":s/A/x/<CR>", "|a A", "|a x"],
    [":s/a/x/<CR>", "|A a", "|x a"],
    [":s/a/x/I<CR>", "|A a", "|A x"],
    [":s/A/x/i<CR>", "|a", "|x"],
    [":s/\\d+/N/g<CR>", "|a1 b22", "|aN bN"],
    [":s/^/> /<CR>", "|a\nb", "|> a\nb"],
    [":%s/$/;/<CR>", "|a\nb\n", "a;\n|b;\n"],
    [":s/é/e/<CR>", "|é😀é", "|e😀é"],
    [":%s/\\s+$//<CR>", "|a  \nb \n", "a\n|b\n"],
    [":s/nothing/x/<CR>", "|abc", "|abc"],
    [":s/(/x/<CR>", "|a(c", "|a(c"],
    [":s/a/X/<CR>j&", "|a\na", "X\n|X"],
    [":s/a/X/<CR>j:s<CR>", "|a\na", "X\n|X"],
    [":s/a/X/<CR>j:&<CR>", "|a\na", "X\n|X"],
    ["/b<CR>:s//X/<CR>", "|abc", "|aXc"],
    ["Vj:s/a/X/<CR>", "|a\na\na", "X\n|X\na"],
    [":%s/a/X/gc<CR>yny", "|a a a", "|X a X"],
    [":%s/a/X/gc<CR>nya", "|a a\na a", "a X\n|X X"],
    [":%s/a/XX/gc<CR>yq", "|a a a", "XX |a a"],
    [":%s/a/X/gc<CR>l", "|a a", "|X a"],
    [":%s/a/\\r/gc<CR>yy", "|a-a", "\n|-\n"],
    [":s/a/b/<CR>u", "|a", "|a"],
    [":%s/a/b/gc<CR>yyu", "|a a", "|a a"],
  ],
  global: [
    [":g/x/d<CR>", "|x1\ny\nx2\nz", "y\n|z"],
    [":v/x/d<CR>", "|x1\ny\nx2\nz", "x1\n|x2"],
    [":g!/x/d<CR>", "|x1\ny\nx2", "x1\n|x2"],
    [":g/a/d<CR>", "|a\na\na", "|"],
    [":g/x/normal A;<CR>", "|x\ny\nx", "x;\ny\nx|;"],
    [":g/x/norm Iy<CR>", "|x\nx", "yx\n|yx"],
    [":g/x/normal dd<CR>", "|x\ny\nx\nx\nz", "y\n|z"],
    [":g/a/normal yyp<CR>", "|a\nb\na", "a\na\nb\na\n|a"],
    [":2,3g/x/d<CR>", "x\n|x\ny\nx", "x\n|y\nx"],
    [":g/x/d<CR>u", "|x\ny", "|x\ny"],
    [":g/zz/d<CR>", "|a", "|a"],
  ],
  "sort, delete, yank, normal, join, indent": [
    [":sort<CR>", "|b\nc\na\n", "|a\nb\nc\n"],
    [":sort!<CR>", "|b\nc\na", "|c\nb\na"],
    [":sort u<CR>", "|b\na\nb", "|a\nb"],
    [":sort i<CR>", "|b\nA\nC", "|A\nb\nC"],
    [":sort n<CR>", "|a10\na9\na1", "|a1\na9\na10"],
    [":2,3sort<CR>", "|z\nc\nb\na", "z\n|b\nc\na"],
    ["Vj:sort<CR>", "|b\na\n0", "|a\nb\n0"],
    [":d<CR>", "a\n|b\nc", "a\n|c"],
    [":2,3d<CR>", "|a\nb\nc\nd", "a\n|d"],
    [":%d<CR>", "|a\nb", "|"],
    [":y<CR>p", "|a\nb", "a\n|a\nb"],
    [":1y a<CR>G\"ap", "|a\nb", "a\nb\n|a"],
    [":%normal A.<CR>", "|a\nb", "a.\nb|."],
    [":2normal x<CR>", "|ab\ncd", "ab\n|d"],
    [":normal Ix<Esc><CR>", "|a", "|a"],
    [":j<CR>", "|a\nb\nc", "a| b\nc"],
    [":%j<CR>", "|a\nb\nc", "a b| c"],
    [":><CR>", "|a", "  |a"],
    [":%<<CR>", "  |a\n  b", "|a\nb"],
  ],
};

for (const [group, rows] of Object.entries(cases)) {
  test(`command line: ${group}`, async () => {
    expect(await run(rows)).toEqual([]);
  });
}

test("the file commands go to the app", async () => {
  const state = setup("|a");
  await type(state, ":w<CR>:wq<CR>:x<CR>:q<CR>:q!<CR>:e src/a.ts<CR>:e!<CR>ZZZQ");
  expect(state.host.calls).toEqual(["save", "save", "quit", "save", "quit", "quit", "quit!", "open src/a.ts", "reload", "save", "quit", "quit!"]);
});

test("a read-only view refuses to write or change", async () => {
  for (const line of ["w", "s/a/b/", "%s/a/b/g", "d", "g/a/d", "sort", "%normal x"]) {
    const state = setup("|a\nb");
    state.host.readOnly = true;
    await type(state, `:${line}<CR>`);
    expect(`${line}: ${state.host.state?.message}`).toBe(`${line}: This view is read-only`);
    expect(state.host.text).toBe("a\nb");
  }
});

test("there is no substitute over several files", async () => {
  for (const line of ["cdo s/a/b/", "cfdo %s/a/b/g", "bufdo %s/a/b/g", "argdo %s/a/b/g", "windo %s/a/b/g", "tabdo s/a/b/"]) {
    const state = setup("|a");
    await type(state, `:${line}<CR>`);
    expect(state.host.state?.message).toContain("Not an editor command");
    expect(state.host.text).toBe("a");
  }
});

test(":set changes the options and says them", async () => {
  const state = setup("|A a");
  await type(state, ":set nonu rnu wrap noic nosmartcase<CR>");
  expect(state.vim.options).toEqual({ number: false, relativenumber: true, ignorecase: false, smartcase: false, wrap: true });
  await type(state, "/a<CR>");
  expect(marked(state)).toBe("A |a");
  await type(state, ":set ic?<CR>");
  expect(state.host.state?.message).toBe("noignorecase");
  await type(state, ":set invnumber wrap!<CR>");
  expect(state.vim.options.number).toBe(true);
  expect(state.vim.options.wrap).toBe(false);
  await type(state, ":set nothing<CR>");
  expect(state.host.state?.error).toBe(true);
});

test("the command line edits, recalls and can be left", async () => {
  const state = setup("|a");
  await type(state, ":s/a/b<Esc>");
  expect(state.host.text).toBe("a");
  await type(state, ":s/a/bx<BS>/<CR>");
  expect(state.host.text).toBe("b");
  await type(state, "u:<Up><CR>");
  expect(state.host.text).toBe("b");
  await type(state, ":qqq<CR>");
  expect(state.host.state?.message).toBe("Not an editor command: qqq");
  await type(state, ":<C-u><BS>");
  expect(state.host.state?.line).toBe(null);
});
