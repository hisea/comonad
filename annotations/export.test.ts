import { expect, test } from "nsh/test";
import { exportMarkdown } from "./export";
import { type Content, type Range, createAnnotation } from "./model";

const MAIN = [
  "fn main() {", // 1
  "    let config = load();", // 2
  "    println!(\"{config:?}\");", // 3
  "    run(config);", // 4
  "}", // 5
  "",
].join("\n");

const UTIL = [
  "export function clamp(n: number, lo: number, hi: number): number {", // 1
  "  return Math.min(Math.max(n, lo), hi);", // 2
  "}", // 3
  "",
].join("\n");

function make(id: string, path: string, text: string, r: [number, number, number, number], content: Content) {
  const range: Range = { start: { line: r[0], column: r[1] }, end: { line: r[2], column: r[3] } };
  return createAnnotation({ path, text, range, content, id, now: new Date(0) });
}

const annotations = [
  make("u1", "src/util.ts", UTIL, [1, 9, 1, 39], { kind: "comment", text: "This breaks when lo > hi.\nAssert lo <= hi first." }),
  make("m3", "src/main.rs", MAIN, [3, 4, 3, 16], { kind: "insertion", text: "run(&config);" }),
  make("u2", "src/util.ts", UTIL, [0, 0, 3, 0], { kind: "deletion" }),
  make("u3", "src/util.ts", UTIL, [1, 0, 1, 0], { kind: "insertion", text: "  // `lo` must not exceed `hi`.\n" }),
  make("u4", "src/util.ts", UTIL, [1, 25, 1, 25], { kind: "insertion", text: " /* n */" }),
  make("u5", "src/util.ts", UTIL, [1, 39, 1, 39], { kind: "insertion", text: " // ```" }),
  make("m1", "src/main.rs", MAIN, [2, 0, 3, 0], { kind: "deletion", note: "Debug output." }),
  make("m2", "src/main.rs", MAIN, [3, 16, 3, 16], { kind: "insertion", text: "\n    println!(\"done\");" }),
  make("m0", "src/main.rs", MAIN, [1, 8, 1, 14], { kind: "comment", text: "Name it `settings`." }),
];

const EXPECTED = `# Review notes

9 notes on 2 files. Line numbers are 1-based and refer to the files as they were when the notes were made.

## \`src/main.rs\`

### 1. Comment on line 2

\`\`\`rust
config
\`\`\`

Name it \`settings\`.

### 2. Suggested deletion, line 3

\`\`\`rust
    println!("{config:?}");
\`\`\`

Delete this line.

Note: Debug output.

### 3. Suggested replacement, line 4

\`\`\`rust
run(config);
\`\`\`

Replace this text with:

\`\`\`rust
run(&config);
\`\`\`

### 4. Suggested insertion, line 4

Insert after line 4 (\`run(config);\`):

\`\`\`rust
    println!("done");
\`\`\`

## \`src/util.ts\`

### 5. Suggested deletion, lines 1–3

\`\`\`ts
export function clamp(n: number, lo: number, hi: number): number {
  return Math.min(Math.max(n, lo), hi);
}
\`\`\`

Delete these lines.

### 6. Suggested insertion, line 2

Insert after line 1 (\`…: number, hi: number): number {\`):

\`\`\`ts
  // \`lo\` must not exceed \`hi\`.
\`\`\`

### 7. Comment on line 2

\`\`\`ts
Math.min(Math.max(n, lo), hi);
\`\`\`

This breaks when lo > hi.
Assert lo <= hi first.

(This code has changed since the note was made: the quoted text is no longer in the file.)

### 8. Suggested insertion, line 2

Insert in line 2, at column 26, between \`return Math.min(Math.ma\` and \`x(n, lo), hi);\`:

\`\`\`ts
 /* n */
\`\`\`

### 9. Suggested insertion, line 2

Add at the end of line 2 (\`…n Math.min(Math.max(n, lo), hi);\`):

\`\`\`\`ts
 // \`\`\`
\`\`\`\`
`;

test("exportMarkdown groups by file and says what to do in plain words", () => {
  expect(exportMarkdown(annotations, { stale: new Set(["u1"]) })).toBe(EXPECTED);
});

test("exportMarkdown names the lines a range covers", () => {
  const comment: Content = { kind: "comment", text: "Hm." };
  const label = (r: [number, number, number, number]) =>
    exportMarkdown([make("x", "a.rs", MAIN, r, comment)]).split("\n").find((l) => l.startsWith("### "));
  expect(label([1, 0, 4, 0])).toBe("### 1. Comment on lines 2–4"); // ends at the start of line 5
  expect(label([1, 0, 4, 1])).toBe("### 1. Comment on lines 2–5");
  expect(label([2, 4, 2, 11])).toBe("### 1. Comment on line 3");
});

test("exportMarkdown inserts at the start of a line and of the file", () => {
  const atStart = exportMarkdown([make("x", "a.rs", MAIN, [0, 0, 0, 0], { kind: "insertion", text: "// Entry.\n" })]);
  expect(atStart).toContain("Insert at the start of the file:\n\n```rust\n// Entry.\n```");
  const inLine = exportMarkdown([make("x", "a.rs", MAIN, [3, 0, 3, 0], { kind: "insertion", text: "  " })]);
  expect(inLine).toContain("Insert at the start of line 4 (`run(config);`):");
});

test("exportMarkdown of a whole-line replacement and a partial deletion", () => {
  const text = exportMarkdown([
    make("r", "a.rs", MAIN, [1, 0, 2, 0], { kind: "insertion", text: "    let config = Config::load();\n" }),
    make("d", "a.rs", MAIN, [2, 13, 2, 25], { kind: "deletion" }),
  ]);
  expect(text).toContain("Replace this line with:");
  expect(text).toContain('```rust\n"{config:?}"\n```\n\nDelete this text.');
});

test("exportMarkdown of no annotations", () => {
  expect(exportMarkdown([])).toBe("# Review notes\n\nNo annotations.\n");
});
