// Tests must not depend on how fast the machine goes (README.md, "Writing
// tests"): this fails a test file that sleeps, reads a clock or asserts a time
// by itself, instead of through `testing.ts` (in Rust, `testing.rs`).

import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { test } from "./testing";

const ROOT = decodeURIComponent(new URL("../../", import.meta.url).pathname).replace(/\/$/, "");

/**
 * The `app.wait` calls each file had when this check came: there is no new one.
 * A wait for something to happen is `app.waitFor`, `app.waitUntil` or
 * `waitFor`; showing that nothing happens is `expectStays`. Lower a number when
 * its file loses a wait; never raise one.
 */
const OLD_WAITS: Record<string, number> = {
  "src/App.test.tsx": 1,
  "src/annotations/Annotate.test.tsx": 2,
  "src/annotations/Copy.test.tsx": 2,
  "src/annotations/SidebarLayout.test.tsx": 1,
  "src/app/Fonts.test.tsx": 2,
  "src/app/Navigation.test.tsx": 4,
  "src/app/ReadingFirst.test.tsx": 6,
  "src/app/SidebarScreenshots.test.tsx": 1,
  "src/app/ThemeImport.test.ts": 2,
  "src/app/ThemeScreenshots.test.tsx": 2,
  "src/app/Zoom.test.tsx": 2,
  "src/code/Find.test.tsx": 1,
  "src/code/Highlight.test.tsx": 6,
  "src/diff/Changes.test.tsx": 1,
  "src/diff/Diff.test.tsx": 3,
  "src/diff/DiffAnnotate.test.tsx": 1,
  "src/diff/DiffScreenshots.test.tsx": 2,
  "src/diff/DiffScroll.test.tsx": 4,
  "src/editor/Editing.test.tsx": 3,
  "src/files/Edit.test.tsx": 4,
  "src/files/FileOperations.test.tsx": 6,
  "src/files/FileState.test.tsx": 6,
  "src/files/Sync.test.tsx": 1,
  "src/git/Switch.test.tsx": 1,
  "src/images/ImageView.test.tsx": 1,
  "src/keybindings/Keybindings.test.tsx": 9,
  "src/markdown/Completion.test.tsx": 3,
  "src/markdown/Markdown.test.tsx": 6,
  "src/markdown/MarkdownAnnotate.test.tsx": 2,
  "src/markdown/MarkdownEditing.test.tsx": 15,
  "src/markdown/Mermaid.test.tsx": 3,
  "src/markdown/Split.test.tsx": 4,
  "src/markdown/VaultEditing.test.tsx": 4,
  "src/search/SearchPanel.test.tsx": 2,
};

/** Reading a clock, or arithmetic on one. A stamp in a file's name is neither. */
const CLOCK = /\bperformance\.now\b|\bDate\.now\(\)\s*-|-\s*Date\.now\(\)|\bhrtime\b/;

/** What a time is called. A file's `mtimeMs` and its like are stamps, not timings. */
const TIME_NAMES = /\bms\b|\b(?![amc]timeMs\b|birthtimeMs\b)\w+Ms\b|\belapsed\b|\btook\b|\btimes\b|\bduration\b/;

const RULES: readonly { pattern: RegExp; instead: string }[] = [
  {
    pattern: /\bsetTimeout\b|\bsetInterval\b/,
    instead: "a bare sleep: wait with waitFor, or use expectStays, elapse or tick",
  },
  {
    pattern: CLOCK,
    instead: "a clock of its own: use timed, stopwatch or bestOf",
  },
  {
    pattern: /import\s*\{[^}]*\b(test|open)\b[^}]*\}\s*from\s*"nsh\/test"/,
    instead: "nsh/test's own `test` or `open`: import them from testing.ts",
  },
];

/** `source` with its comments and literals blanked, its lines kept. */
function scriptCode(source: string): string {
  return source.replace(
    /`(?:\\[\s\S]|[^`\\])*`|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
    (literal) => literal.replace(/[^\n]/g, " "),
  );
}

/**
 * The expression that starts at `start`, over as many lines as it takes: up to
 * a `;`, a bracket it did not open, a `{` that ends its line (a block, not part
 * of the value) or a line's end that no bracket or operator carries over.
 */
function expressionAt(code: string, start: number): string {
  const operator = /[-+*/<>=!&|?:.]/;
  let end = start;
  for (let depth = 0; end < code.length && code[end] !== ";"; end++) {
    const char = code[end];
    if (char === "{" && /^[ \t\r]*\n/.test(code.slice(end + 1))) break;
    if ("([{".includes(char)) depth++;
    else if (")]}".includes(char)) {
      if (depth-- === 0) break;
    } else if (char === "\n" && depth === 0) {
      const before = code.slice(start, end).trimEnd().slice(-1);
      const after = /\S/.exec(code.slice(end))?.[0] ?? "";
      if (!operator.test(before) && !operator.test(after)) break;
    }
  }
  return code.slice(start, end);
}

/**
 * The variables of `code` that hold a time or something made from one: from a
 * clock, from a `stopwatch`, a `ms` renamed, or worked out from another such.
 */
function timeVariables(code: string): Set<string> {
  const names = new Set<string>();
  for (const [, name] of code.matchAll(/\bms:\s*([a-zA-Z_]\w*)\s*[,}]/g)) names.add(name);
  const values = [
    ...code.matchAll(/\b(?:const|let)\s+(\w+)\s*(?::[^=;\n]+)?=(?!>)\s*/g),
    ...code.matchAll(/\b(\w+)\.push\(\s*/g),
  ].map((match) => [match[1], expressionAt(code, match.index + match[0].length)]);
  for (let found = -1; found !== names.size; ) {
    found = names.size;
    for (const [name, value] of values) {
      // What `timed` and `bestOf` give holds the time as `ms`, beside the result.
      const clock = CLOCK.test(value) || /^(performance\.now|Date\.now|stopwatch)\(\)/.test(value);
      if (clock || computesWithTime(value, names)) names.add(name);
    }
  }
  return names;
}

/** The names in `expression` that are times, and where each is. */
function timeWords(expression: string, variables: Set<string>): { at: number; end: number }[] {
  return [...expression.matchAll(/[a-zA-Z_]\w*/g)]
    .filter(([word]) => TIME_NAMES.test(word) || variables.has(word))
    .map((match) => ({ at: match.index, end: match.index + match[0].length }));
}

/** Whether `value` works something out from a time, rather than only passing one on. */
function computesWithTime(value: string, variables: Set<string>): boolean {
  return timeWords(value, variables).some(
    ({ at, end }) =>
      /([-+*/<]|(?<!=)>|[<>=!]=)\s*(\w+\.)*$/.test(value.slice(0, at)) ||
      /^(\(\))?\s*([-+*/<>]|[=!]==?)/.test(value.slice(end)) ||
      /\bMath\.\w+\([^)]*$/.test(value.slice(0, at)),
  );
}

/** Where the parenthesis that opens just before `start` closes. */
function closing(code: string, start: number): number {
  let end = start;
  for (let depth = 1; end < code.length; end++) {
    if (code[end] === "(") depth++;
    else if (code[end] === ")" && --depth === 0) break;
  }
  return end;
}

/**
 * The `expect`s on a time, whatever their matcher: `toBeLessThan`, a comparison
 * held `toBe(true)`, an exact `toEqual`. The time may be what is expected or
 * what the matcher is given.
 */
function timingExpects(file: string, source: string): string[] {
  const code = scriptCode(source);
  const variables = timeVariables(code);
  const out: string[] = [];
  for (const match of code.matchAll(/\bexpect(\.soft)?\(/g)) {
    const start = match.index + match[0].length;
    const end = closing(code, start);
    const compared = [code.slice(start, end)];
    // The matcher's own arguments, behind `.not` and the like.
    const matcher = /^\)(\s*\.\s*\w+)+\s*\(/.exec(code.slice(end));
    if (matcher) compared.push(code.slice(end + matcher[0].length, closing(code, end + matcher[0].length)));
    if (!compared.some((value) => CLOCK.test(value) || timeWords(value, variables).length > 0)) continue;
    const line = code.slice(0, match.index).split("\n").length;
    out.push(`${file}:${line}: a timing expect: use expectWithinBudget`);
  }
  return out;
}

/** What a test file's `source` does that it must not, one line each. */
function problems(file: string, source: string): string[] {
  const out = timingExpects(file, source);
  let waits = 0;
  source.split("\n").forEach((line, i) => {
    if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
    for (const rule of RULES) if (rule.pattern.test(line)) out.push(`${file}:${i + 1}: ${rule.instead}`);
    waits += line.split(".wait(").length - 1;
  });
  const allowed = OLD_WAITS[file] ?? 0;
  if (waits > allowed) out.push(`${file}: ${waits} fixed app.wait calls, ${allowed} allowed: wait for a condition, or use expectStays`);
  return out;
}

/** `source` with its comments and literals blanked, its lines kept. */
function rustCode(source: string): string {
  return source.replace(
    /\br(#*)"[\s\S]*?"\1|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[^\n']+|[^'\\\n])'|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
    (literal) => literal.replace(/[^\n]/g, " "),
  );
}

/** The sleeps in a Rust file's test code: what is under `#[cfg(test)]` or `#[test]`. */
function rustSleeps(file: string, source: string): string[] {
  const code = rustCode(source);
  const lines = new Set<number>();
  for (const marker of code.matchAll(/#\[(cfg\(test\)|test)\]/g)) {
    // The item's block: from its first brace to the one that closes it.
    const open = code.slice(marker.index).search(/[{;]/) + marker.index;
    if (code[open] !== "{") continue;
    let depth = 0;
    let end = open;
    for (; end < code.length; end++) {
      if (code[end] === "{") depth++;
      else if (code[end] === "}" && --depth === 0) break;
    }
    for (const sleep of code.slice(open, end).matchAll(/\bsleep(_ms|_until)?\b/g))
      lines.add(code.slice(0, open + sleep.index).split("\n").length);
  }
  return [...lines].map((line) => `${file}:${line}: a bare sleep: use testing::wait_until or testing::elapse`);
}

/** A Rust file's sleeps in tests, and its `assert`s that compare a time themselves. */
function rustProblems(file: string, source: string): string[] {
  const out = rustSleeps(file, source);
  for (const match of source.matchAll(/\b(debug_)?assert(_eq|_ne)?!\([\s\S]*?\);/g)) {
    // What a message says is not what is compared.
    const code = match[0].replace(/"(\\.|[^"\\])*"/g, '""');
    if (!/\b(elapsed|took|waited)\b|\.as_(secs|millis|micros|nanos)|Duration::from_/.test(code)) continue;
    const line = source.slice(0, match.index).split("\n").length;
    out.push(`${file}:${line}: a timing assert: use testing::expect_within_budget`);
  }
  return out;
}

/** The files under `dir` (relative to the root) whose names pass `wanted`. */
async function files(dir: string, wanted: RegExp): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await fs.readdir(path.join(ROOT, dir), { withFileTypes: true })) {
    const name = `${dir}/${entry.name}`;
    if (entry.isDirectory()) out.push(...(await files(name, wanted)));
    else if (wanted.test(entry.name)) out.push(name);
  }
  return out;
}

test("no test file sleeps or times by itself", async () => {
  const found: string[] = [];
  const tests = (await files("src", /\.test\.tsx?$/)).filter((file) => file !== "src/testing/lint.test.ts");
  expect(tests.length).toBeGreaterThan(50);
  for (const file of tests) found.push(...problems(file, await fs.readFile(path.join(ROOT, file), "utf8")));
  const crate = (await files("ext/comonad-native/src", /\.rs$/)).filter((file) => !file.endsWith("/src/testing.rs"));
  expect(crate.length).toBeGreaterThan(10);
  for (const file of crate) found.push(...rustProblems(file, await fs.readFile(path.join(ROOT, file), "utf8")));
  expect(found).toEqual([]);
});

test("the check sees a bare sleep, a clock, a timing expect and a new fixed wait", () => {
  const bad = [
    "await new Promise((resolve) => setTimeout(resolve, 100));",
    "const start = performance.now();",
    "times.push(Date.now() - start);",
    "expect(times[2]).toBeLessThan(100);",
    "expect(info.parseMs).toBeLessThan(50);",
    'import { expect, test } from "nsh/test";',
    "await app.wait(300);",
  ];
  for (const line of bad) expect(problems("src/new.test.ts", line).length).toBe(1);
  const good = [
    'const dir = `${WORK}/copy-${Date.now()}`;',
    "expect(rows.length).toBeLessThan(100);",
    "// setTimeout is what the helpers use",
    'import { expect } from "nsh/test";',
    'await app.waitFor("id:file-tree");',
  ];
  for (const line of good) expect(problems("src/new.test.ts", line)).toEqual([]);
  // A time asserted as a boolean or an exact value, however it was come by.
  const asserted = [
    "expect(took < 100).toBe(true);",
    "expect(elapsed <= budget).toBeTruthy();",
    "expect(elapsed > budget).toBeFalsy();",
    "expect(ms).toEqual(99);",
    "expect(elapsed).toEqual(99);",
    "expect(info.parseMs).toBe(3);",
    "expect(\n  took < 100,\n).toBe(true);",
    "const spent = performance.now() - from;\nexpect(spent < 100).toBe(true);",
    "const from = Date.now();\nconst spent = Date.now() - from;\nexpect(spent).toEqual(99);",
    "const clock = stopwatch();\nexpect(clock() < 100).toBe(true);",
    "const { ms: spent } = await timed(run);\nexpect(spent <= budget).toBeTruthy();",
    "const fast = ms < 100;\nexpect(fast).toBe(true);",
    "laps.push(Date.now() - from);\nexpect(Math.max(...laps)).toEqual(99);",
    "expect(true).toBe(took < 100);",
    "expect(99).toEqual(elapsed);",
    "expect(budget).not.toBeLessThan(info.parseMs);",
    "expect(limit)\n  .toBeGreaterThan(\n    Math.round(took),\n  );",
    "const spent = performance.now() - from;\nexpect(true).toBe(spent < 100);",
    // The value the `expect` is given, worked out over several lines.
    "const fast = took\n  < 100;\nexpect(fast).toBe(true);",
    "const fast = (\n  took < 100\n);\nexpect(fast).toBe(true);",
    "const clock = stopwatch();\nconst spent = Math.round(\n  clock(),\n);\nexpect(spent).toEqual(99);",
    "const slowest = Math.max(\n  ...times,\n);\nexpect(slowest).toEqual(99);",
    "laps.push(\n  Math.round(took),\n);\nexpect(laps).toEqual([99]);",
  ];
  const timingExpect = (source: string) =>
    problems("src/new.test.ts", source).filter((problem) => problem.endsWith("use expectWithinBudget"));
  for (const source of asserted) expect([source, timingExpect(source).length]).toEqual([source, 1]);
  const untimed = [
    "expect(rows.length === 3).toBe(true);",
    "expect(rows.length).toBe(count(files));\nlog(took);",
    "expect((await fs.stat(file)).mtimeMs).toBe(mtimeMs);",
    "const opened = await bestOf(open);\nexpect(opened.result).toEqual(rows);",
    'expect(label).toBe("took 3 ms");',
    "const run = await scroll(app, times);\nexpect(run.steps).toBe(3);",
    // A value ends where its statement does, and a block is not part of it.
    "const label = name\nconst wide = took\nexpect(label).toBe(name);",
    "const check = () => {\n  return took < 100\n};\nexpect(check).toBeDefined();",
  ];
  for (const source of untimed) expect(problems("src/new.test.ts", source)).toEqual([]);
  expect(rustProblems("x.rs", "assert!(\n    took < Duration::from_millis(5),\n);").length).toBe(1);
  expect(rustProblems("x.rs", "assert!(rows.len() < 5);")).toEqual([]);
  const sleep = "std::thread::sleep(Duration::from_millis(5));";
  const inTest = `#[cfg(test)]\nmod tests {\n    fn a() {\n        let brace = "}";\n        ${sleep}\n    }\n}\n`;
  expect(rustProblems("x.rs", inTest)).toEqual(["x.rs:5: a bare sleep: use testing::wait_until or testing::elapse"]);
  expect(rustProblems("x.rs", `#[test]\nfn a() {\n    ${sleep}\n}\n`).length).toBe(1);
  // Outside the tests the app's own code may sleep.
  expect(rustProblems("x.rs", `#[cfg(test)]\nmod tests {}\nfn retry() {\n    ${sleep}\n}\n`)).toEqual([]);
  expect(rustProblems("x.rs", `#[cfg(test)]\nmod tests {\n    // ${sleep}\n}\n`)).toEqual([]);
  expect(rustProblems("x.rs", 'assert_eq!(runs, 0, "ran while the thread waited");')).toEqual([]);
});
