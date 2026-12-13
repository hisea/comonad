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
  "src/app/MenuScope.test.tsx": 2,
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

const RULES: readonly { pattern: RegExp; instead: string }[] = [
  {
    pattern: /\bsetTimeout\b|\bsetInterval\b/,
    instead: "a bare sleep: wait with waitFor, or use expectStays, elapse or tick",
  },
  {
    pattern: /\bperformance\.now\b|\bDate\.now\(\)\s*-|-\s*Date\.now\(\)|\bhrtime\b/,
    instead: "a clock of its own: use timed, stopwatch or bestOf",
  },
  {
    pattern: /\bexpect\(.*(\bms\b|\w+Ms\b|\belapsed\b|\btook\b|\btimes\b|\bduration\b).*\)\.(not\.)?toBe(LessThan|GreaterThan)/,
    instead: "a timing expect: use expectWithinBudget",
  },
  {
    pattern: /import\s*\{[^}]*\b(test|open)\b[^}]*\}\s*from\s*"nsh\/test"/,
    instead: "nsh/test's own `test` or `open`: import them from testing.ts",
  },
];

/** What a test file's `source` does that it must not, one line each. */
function problems(file: string, source: string): string[] {
  const out: string[] = [];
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
