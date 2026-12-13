// The folders scroll-bench opens, generated at realistic scale. Everything is
// deterministic, so two runs scroll over the same text.

import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";

export const CODE_LINES = 26_000;
export const DIFF_LINES = 5_000;
export const DIFF_HUNKS = 200;
export const TREE_ENTRIES = 20_000;
export const QUICK_OPEN_PATHS = 100_000;
export const CHANGED_FILES = 500;
export const ANNOTATIONS = 50;

/** Exactly `count` lines of `block(i)`, the blocks numbered from 0. */
function lines(count: number, block: (i: number) => string[]): string {
  const out: string[] = [];
  for (let i = 0; out.length < count; i++) out.push(...block(i));
  return `${out.slice(0, count).join("\n")}\n`;
}

const typescript = (i: number) => [
  `export interface Item${i} {`,
  "  id: number;",
  "  name: string;",
  "}",
  "",
  "/** Joins the parts that are not empty. */",
  `export function make${i}(input: string[]): Item${i} {`,
  '  const name = input.filter((part) => part.length > 0).join("-");',
  '  if (name === "") {',
  "    throw new Error(`empty input: ${input.length}`);",
  "  }",
  `  return { id: ${i}, name };`,
  "}",
  "",
];

const rust = (i: number) => [
  "#[derive(Clone, Debug)]",
  `pub struct Item${i} {`,
  "    pub id: u32,",
  "    pub name: String,",
  "}",
  "",
  "/// Joins the parts that are not empty.",
  `pub fn make_${i}(input: &[&str]) -> Result<Item${i}, String> {`,
  '    let name = input.iter().filter(|part| !part.is_empty()).copied().collect::<Vec<_>>().join("-");',
  "    if name.is_empty() {",
  '        return Err(format!("empty input: {}", input.len()));',
  "    }",
  `    Ok(Item${i} { id: ${i}, name })`,
  "}",
  "",
];

const markdown = (i: number) => [
  `## Section ${i}: what the agent changed`,
  "",
  `The function \`make${i}\` now rejects an empty name. It used to return an item with no name at all,`,
  "which the list then showed as a blank row. See [the plan](plan.md) and **do not** merge before the test.",
  "",
  "- [x] read the old behaviour",
  "- [ ] add the test",
  "  - with an empty input",
  "  - with blank parts",
  "",
  "```ts",
  `export function make${i}(input: string[]): Item {`,
  '  const name = input.filter(Boolean).join("-");',
  `  return { id: ${i}, name };`,
  "}",
  "```",
  "",
  "| case | before | after |",
  "|---|---|---|",
  "| empty | blank row | error |",
  "",
  "> Note: the error is shown to the user.",
  "",
];

function write(file: string, content: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
}

function git(cwd: string, ...args: string[]): void {
  execFileSync("git", ["-c", "user.name=bench", "-c", "user.email=bench@localhost", "-c", "commit.gpgsign=false", ...args], {
    cwd,
    stdio: "ignore",
  });
}

function commitAll(folder: string): void {
  git(folder, "init", "-q", "-b", "main");
  git(folder, "add", "-A");
  git(folder, "commit", "-q", "-m", "fixture");
}

/** The annotation store file of a folder outside a repository (see `src/annotations/store.ts`). */
function storeFileName(folder: string): string {
  const readable = folder.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(-80);
  return `${readable}-${createHash("sha256").update(folder).digest("hex")}.json`;
}

/** The store of `ANNOTATIONS` comments, deletions and insertions spread over the first 2,000 lines of `file`. */
function annotationStore(folder: string, file: string, text: string): { name: string; content: string } {
  const all = text.split("\n");
  const annotations = Array.from({ length: ANNOTATIONS }, (_, i) => {
    const line = 6 + i * 28;
    const kind = (["comment", "deletion", "insertion"] as const)[i % 3];
    const quote = all[line];
    return {
      id: randomUUID(),
      kind,
      path: file,
      range: { start: { line, column: 0 }, end: { line, column: quote.length } },
      quote,
      before: `${all[line - 1]}\n`.slice(-32),
      after: `\n${all[line + 1]}`.slice(0, 32),
      createdAt: "2026-01-01T00:00:00.000Z",
      status: "pending",
      ...(kind === "comment" ? { text: `Check this: note ${i} for the agent.` } : {}),
      ...(kind === "insertion" ? { text: "\n  // handle the empty case here" } : {}),
    };
  });
  const store = {
    version: 2,
    kind: "folder",
    repo: "",
    folder,
    root: folder,
    branch: null,
    commit: "",
    short: "",
    worktrees: [folder],
    annotations,
  };
  return { name: storeFileName(folder), content: JSON.stringify(store) };
}

export interface Fixtures {
  ts: string;
  rs: string;
  annotated: string;
  /** The annotation store file for `annotated`, to put in the app's data directory. */
  annotationStore: { name: string; content: string };
  markdown: string;
  diff: string;
  tree: string;
  quickOpen: string;
  changes: string;
}

/** Makes the fixtures under `root` (an empty directory) for the views named in `wanted`. */
export function makeFixtures(root: string, wanted: ReadonlySet<keyof Fixtures>): Fixtures {
  const base = realpathSync(root);
  const at = (name: string) => path.join(base, name);
  const code = lines(CODE_LINES, typescript);
  const fixtures: Fixtures = {
    ts: path.join(at("ts"), "big.ts"),
    rs: path.join(at("rs"), "big.rs"),
    annotated: path.join(at("annotated"), "big.ts"),
    annotationStore: annotationStore(at("annotated"), "big.ts", code),
    markdown: path.join(at("markdown"), "note.md"),
    diff: at("diff"),
    tree: at("tree"),
    quickOpen: at("quick"),
    changes: at("changes"),
  };
  if (wanted.has("ts")) write(fixtures.ts, code);
  if (wanted.has("rs")) write(fixtures.rs, lines(CODE_LINES, rust));
  if (wanted.has("annotated")) write(fixtures.annotated, code);
  if (wanted.has("markdown")) write(fixtures.markdown, lines(5_000, markdown));
  if (wanted.has("diff")) {
    const before = lines(DIFF_LINES, typescript).split("\n");
    write(path.join(fixtures.diff, "big.ts"), before.join("\n"));
    commitAll(fixtures.diff);
    const after = [...before];
    const step = Math.floor(DIFF_LINES / DIFF_HUNKS);
    for (let hunk = 0; hunk < DIFF_HUNKS; hunk++) {
      const line = hunk * step + 3;
      after[line] = `${after[line]} // changed in hunk ${hunk}`;
    }
    write(path.join(fixtures.diff, "big.ts"), after.join("\n"));
  }
  if (wanted.has("tree")) {
    mkdirSync(fixtures.tree, { recursive: true });
    for (let i = 0; i < TREE_ENTRIES; i++) writeFileSync(path.join(fixtures.tree, `file-${String(i).padStart(5, "0")}.ts`), "");
  }
  if (wanted.has("quickOpen")) {
    for (let d = 0; d < 1_000; d++) {
      const dir = path.join(fixtures.quickOpen, `module-${String(d).padStart(4, "0")}`);
      mkdirSync(dir, { recursive: true });
      for (let i = 0; i < QUICK_OPEN_PATHS / 1_000; i++) writeFileSync(path.join(dir, `component-${d}-${i}.ts`), "");
    }
  }
  if (wanted.has("changes")) {
    for (let i = 0; i < CHANGED_FILES; i++) write(path.join(fixtures.changes, `file-${String(i).padStart(3, "0")}.ts`), `export const v${i} = 1;\n`);
    commitAll(fixtures.changes);
    for (let i = 0; i < CHANGED_FILES; i++) write(path.join(fixtures.changes, `file-${String(i).padStart(3, "0")}.ts`), `export const v${i} = 2;\n`);
  }
  return fixtures;
}
