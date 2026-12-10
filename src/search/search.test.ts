import { expect, test } from "nsh/test";
import { Search, type SearchOptions } from "comonad-native";
import { gitPathspecs, parseGlobs } from "./search";

const PLAIN: SearchOptions = { matchCase: false, wholeWord: false, regex: false };

/** One `git grep -n --column -z` record, as git prints it. */
function record(file: string, line: number, column: number, text: string): string {
  return `${file}\0${line}\0${column}\0${text}\n`;
}

test("the fuzzy line matcher takes spaces as terms that may match in any order", async () => {
  const line = "CodeView = 1;";
  const match = await Search.fuzzyLine("cv", line, false);
  expect(match).not.toBe(null);
  expect(match!.positions.map((p) => line[p])).toEqual(["C", "V"]);

  // "view" comes after "code" in the line but before it in the query.
  expect(await Search.fuzzyLine("view code", line, false)).not.toBe(null);
  // A term's characters still have to appear in order.
  expect(await Search.fuzzyLine("vc", line, false)).toBe(null);
  expect(await Search.fuzzyLine("Cv", line, true)).toBe(null);
  expect(await Search.fuzzyLine("cv", line, true)).toBe(null);
});

test("git grep's NUL-separated output is parsed into file, line and column", async () => {
  const output =
    record("src/a.ts", 1, 7, "const needle = 1;") +
    record("src/b.ts", 3, 1, "needle here") +
    record("src/c.ts", 9, 2, "one needle, two");
  const hits = await Search.grepExact(output, "needle", PLAIN, 10);
  expect(hits.map((hit) => [hit.file, hit.line, hit.column])).toEqual([
    ["src/a.ts", 0, 6],
    ["src/b.ts", 2, 0],
    ["src/c.ts", 8, 4],
  ]);
  expect(hits[0].text).toBe("const needle = 1;");
  expect(hits[0].length).toBe(6);
  expect(hits[0].matchStart).toBe(6);
  expect(hits[0].matchEnd).toBe(12);
});

test("exact, case, whole-word and regex matching work on git output and text", async () => {
  const output = record("a.ts", 1, 1, "Needle here") + record("a.ts", 2, 1, "needle there");
  expect((await Search.grepExact(output, "needle", PLAIN, 10)).length).toBe(2);
  expect((await Search.grepExact(output, "needle", { ...PLAIN, matchCase: true }, 10)).length).toBe(1);
  expect((await Search.grepExact(output, "need", { ...PLAIN, wholeWord: true }, 10)).length).toBe(0);
  const regex = await Search.grepExact(output, "n[a-z]+", { ...PLAIN, regex: true }, 10);
  expect(regex.length).toBe(2);
  expect(regex[0].length).toBe(6);

  const text = "Needle here\nneedle there\nneedless\n";
  expect((await Search.textExact(text, "needle", PLAIN, 10)).length).toBe(3);
  expect((await Search.textExact(text, "needle", { ...PLAIN, matchCase: true }, 10)).length).toBe(2);
  expect((await Search.textExact(text, "needle", { ...PLAIN, wholeWord: true }, 10)).length).toBe(2);
  expect((await Search.textExact(text, "there$", { ...PLAIN, regex: true }, 10)).length).toBe(1);
});

test("fuzzy lines are ranked with Quick Open's scoring across files", async () => {
  const output =
    record("a.ts", 1, 1, "a bad fit") +
    record("a.ts", 2, 1, "fitter") +
    record("b.ts", 1, 1, "fittest");
  const hits = await Search.grepFuzzy(output, "fit", false, 10);
  expect(hits.map((hit) => hit.file)).toEqual(["a.ts", "b.ts", "a.ts"]);
  expect(hits[0].line).toBe(1);
  expect(hits[0].score).toBeGreaterThan(hits[1].score);
  // A candidate whose line does not hold every term is dropped.
  expect((await Search.grepFuzzy(output, "fit missing", false, 10)).length).toBe(0);
  expect((await Search.textFuzzy("fit\nmisfit\n", "fit", false, 10))[0].line).toBe(0);
});

test("include and exclude globs filter paths as the panel describes", async () => {
  const globs = parseGlobs("src/**, !**/*.test.ts");
  expect(globs).toEqual({ include: ["src/**"], exclude: ["**/*.test.ts"] });
  expect(gitPathspecs(globs)).toEqual([":(glob)src/**", ":(glob,exclude)**/*.test.ts"]);
  expect(gitPathspecs(parseGlobs(""))).toEqual(["."]);

  const paths = ["src/a.ts", "src/a.test.ts", "README.md", "lib/b.ts", "src/deep/c.rs"];
  expect(await Search.filterPaths(paths, ["src/**"], ["**/*.test.ts"])).toEqual([
    "src/a.ts",
    "src/deep/c.rs",
  ]);
  expect(await Search.filterPaths(paths, ["*.ts"], [])).toEqual(["src/a.ts", "src/a.test.ts", "lib/b.ts"]);
  expect(await Search.filterPaths(paths, ["src"], [])).toEqual(["src/a.ts", "src/a.test.ts", "src/deep/c.rs"]);
});

test("200,000 paths are glob-filtered in under 500 ms", async () => {
  const paths: string[] = [];
  for (let i = 0; i < 100_000; i++) {
    paths.push(`src/feature-${i % 97}/File${i}.ts`);
    paths.push(`test/feature-${i % 89}/File${i}.test.ts`);
  }
  const started = performance.now();
  const kept = await Search.filterPaths(paths, ["src/**"], ["**/*.test.ts"]);
  const elapsed = performance.now() - started;
  console.log(`filterPaths: ${paths.length} paths in ${elapsed.toFixed(1)} ms`);
  expect(kept.length).toBe(100_000);
  expect(elapsed).toBeLessThan(500);
}, 20_000);

test("a 26,000-line file is fuzzy-searched in under 500 ms", async () => {
  const lines: string[] = [];
  for (let i = 0; i < 26_000; i++) lines.push(`  pub fn feature_${i}(value: usize) -> usize { value + ${i} }`);
  const text = lines.join("\n");
  const started = performance.now();
  const hits = await Search.textFuzzy(text, "pfn value", false, 2_001);
  const elapsed = performance.now() - started;
  console.log(`textFuzzy: ${lines.length} lines in ${elapsed.toFixed(1)} ms, ${hits.length} hits`);
  expect(hits.length).toBe(2_001);
  expect(elapsed).toBeLessThan(500);
}, 20_000);

test("20,000 git grep matches are parsed in under 100 ms", async () => {
  let output = "";
  for (let i = 0; i < 20_000; i++) output += record(`src/file-${i % 700}.ts`, (i % 900) + 1, 7, `const needle = ${i};`);
  const started = performance.now();
  const hits = await Search.grepExact(output, "needle", PLAIN, 2_001);
  const elapsed = performance.now() - started;
  console.log(`grepExact: 20,000 matches in ${elapsed.toFixed(1)} ms, ${hits.length} hits`);
  expect(hits.length).toBe(2_001);
  expect(elapsed).toBeLessThan(100);
}, 20_000);
