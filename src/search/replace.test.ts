import { expect, test } from "nsh/test";
import fs from "fs/promises";
import { Replace, Search, type SearchHit } from "comonad-native";
import { copyFixture, removeCopy } from "../testing/testing";

const PLAIN = { matchCase: false, wholeWord: false, regex: false, preserveCase: false };

function hit(file: string, line: number, column: number, text: string): SearchHit {
  return {
    file,
    line,
    text,
    matchStart: column,
    matchEnd: column + "needle".length,
    column,
    length: "needle".length,
    score: 0,
  };
}

test("preserve case follows a lowercase replacement: lower, UPPER and Title", async () => {
  const result = await Replace.text(
    "alpha Alpha ALPHA alphabet\n",
    "alpha",
    "omega",
    { ...PLAIN, preserveCase: true, wholeWord: true },
    [],
    null,
  );
  expect(result.text).toBe("omega Omega OMEGA alphabet\n");
  expect(result.count).toBe(3);
});

test("regular expression groups and whole words replace as the editor's find matches them", async () => {
  const groups = await Replace.text(
    "name: ada\nname: grace\n",
    "name: (\\w+)",
    "$1 is here",
    { ...PLAIN, regex: true },
    [],
    null,
  );
  expect(groups.text).toBe("ada is here\ngrace is here\n");
  expect(groups.count).toBe(2);

  const words = await Replace.text(
    "needle needles needle\n",
    "needle",
    "thread",
    { ...PLAIN, wholeWord: true },
    [],
    null,
  );
  expect(words.text).toBe("thread needles thread\n");
  expect(words.count).toBe(2);
});

test("an in-file replacement may span lines, as Rust's regex does", async () => {
  const result = await Replace.text("foo\nbar\nfoo bar\n", "foo\\nbar", "baz", { ...PLAIN, regex: true }, [], null);
  expect(result.text).toBe("baz\nfoo bar\n");
  expect(result.count).toBe(1);
});

test("a scope keeps a partial selection's columns", async () => {
  const result = await Replace.text(
    "one two one\nzero\n",
    "o",
    "0",
    PLAIN,
    [],
    { startLine: 0, startColumn: 4, endLine: 0, endColumn: 7 },
  );
  expect(result.text).toBe("one tw0 one\nzero\n");
  expect(result.count).toBe(1);
});

test("a line with several matches has a hit, preview and dismiss for each", async () => {
  const hits = await Search.textExact("needle and needle\n", "needle", PLAIN, 10);
  expect(hits.map((hit) => hit.column)).toEqual([0, 11]);
  const previews = await Replace.preview(hits, "needle", "thread", PLAIN);
  expect(previews).toEqual(["thread", "thread"]);
  const replaced = await Replace.text(
    "needle and needle\n",
    "needle",
    "thread",
    PLAIN,
    [{ line: 0, column: 0 }],
    null,
  );
  expect(replaced.text).toBe("needle and thread\n");
  expect(replaced.count).toBe(1);
});

test("20,000 matches across 2,000 files preview in under 2,000 ms", async () => {
  const hits: SearchHit[] = [];
  for (let i = 0; i < 20_000; i++) {
    hits.push(hit(`src/file-${i % 2_000}.ts`, i % 10, 6, `const needle = ${i};`));
  }
  const started = performance.now();
  const previews = await Replace.preview(hits, "needle", "thread", PLAIN);
  const elapsed = performance.now() - started;
  console.log(`Replace.preview: ${hits.length} matches in ${elapsed.toFixed(1)} ms`);
  expect(previews.length).toBe(20_000);
  expect(previews[0]).toBe("thread");
  expect(elapsed).toBeLessThan(2_000);
}, 20_000);

test("replace all over 20,000 matches in 2,000 files finishes in under 3,000 ms", async () => {
  const dir = await copyFixture("replace-timing");
  try {
    const files: string[] = [];
    for (let f = 0; f < 2_000; f++) {
      const name = `src/file-${f}.ts`;
      await fs.mkdir(`${dir}/src`, { recursive: true });
      const lines: string[] = [];
      for (let i = 0; i < 10; i++) lines.push(`const needle = ${f * 10 + i};`);
      await fs.writeFile(`${dir}/${name}`, lines.join("\n") + "\n");
      files.push(name);
    }
    const read = await Search.fileReads(dir, files, "needle", PLAIN, 1_000_000);
    expect(read.length).toBe(2_000);
    expect(read.every((file) => file.matches === 10)).toBe(true);
    const targets = read.map((file) => ({ file: file.file, size: file.size, mtimeMs: file.mtimeMs, dismissed: [] }));
    const started = performance.now();
    const result = await Replace.commit("timing", dir, targets, "needle", "thread", PLAIN, 1_000_000);
    const elapsed = performance.now() - started;
    console.log(`Replace.commit: ${result.matches} matches in ${result.files} files, ${elapsed.toFixed(1)} ms`);
    expect(result.matches).toBe(20_000);
    expect(result.files).toBe(2_000);
    expect(elapsed).toBeLessThan(3_000);
    expect(await fs.readFile(`${dir}/src/file-7.ts`, "utf8")).toBe(
      Array.from({ length: 10 }, (_, i) => `const thread = ${70 + i};`).join("\n") + "\n",
    );
    const undone = await Replace.undo("timing");
    expect(undone.undone).toBe(2_000);
    expect(await fs.readFile(`${dir}/src/file-7.ts`, "utf8")).toBe(
      Array.from({ length: 10 }, (_, i) => `const needle = ${70 + i};`).join("\n") + "\n",
    );
  } finally {
    await removeCopy(dir);
  }
}, 30_000);

test("a file's stamp comes from the read that found its matches, so a later change is skipped", async () => {
  const dir = await copyFixture("replace-stamp");
  try {
    await fs.writeFile(`${dir}/a.txt`, "needle one\n");
    const [read] = await Search.fileReads(dir, ["a.txt"], "needle", PLAIN, 1_000_000);
    expect(read.matches).toBe(1);
    const stats = await fs.stat(`${dir}/a.txt`);
    expect(read.size).toBe(stats.size);
    // The file changes after the search read its matches: the stamp is that
    // read's, so the replacement refuses and the edit stays.
    await fs.writeFile(`${dir}/a.txt`, "needle one, edited afterwards\n");
    const result = await Replace.commit(
      "stamp",
      dir,
      [{ file: "a.txt", size: read.size, mtimeMs: read.mtimeMs, dismissed: [] }],
      "needle",
      "thread",
      PLAIN,
      1_000_000,
    );
    expect(result.written).toBe(0);
    expect(result.skipped.map((skip) => skip.reason)).toEqual(["changed on disk since the search"]);
    expect(await fs.readFile(`${dir}/a.txt`, "utf8")).toBe("needle one, edited afterwards\n");
  } finally {
    await removeCopy(dir);
  }
});

test("a file the search could not read keeps a negative stamp, is skipped and is reported", async () => {
  const dir = await copyFixture("replace-unread");
  try {
    const [read] = await Search.fileReads(dir, ["late.txt"], "needle", PLAIN, 1_000_000);
    expect(read.size).toBeLessThan(0);
    expect(read.mtimeMs).toBeLessThan(0);
    expect(read.matches).toBe(0);
    // A file that appears after the search could not read it is never written.
    await fs.writeFile(`${dir}/late.txt`, "needle later\n");
    const targets = [{ file: "late.txt", size: read.size, mtimeMs: read.mtimeMs, dismissed: [] }];
    const plan = await Replace.plan(dir, targets, "needle", "thread", PLAIN, 1_000_000);
    expect(plan.matches).toBe(0);
    expect(plan.skipped.map((skip) => skip.reason)).toEqual(["could not be read when the search ran"]);
    const result = await Replace.commit("unread", dir, targets, "needle", "thread", PLAIN, 1_000_000);
    expect(result.written).toBe(0);
    expect(result.skipped.map((skip) => skip.reason)).toEqual(["could not be read when the search ran"]);
    expect(await fs.readFile(`${dir}/late.txt`, "utf8")).toBe("needle later\n");
  } finally {
    await removeCopy(dir);
  }
});
