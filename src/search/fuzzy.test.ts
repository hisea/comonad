import { expect } from "nsh/test";
import { fuzzyMatch, rankPaths, searchPaths } from "./fuzzy";
import { test, expectWithinBudget } from "../testing/testing";

const paths = (items: string[]) => items;

test("fuzzy matching keeps the query's characters in order", () => {
  expect(fuzzyMatch("abc", "a/b/c.ts")).not.toBe(null);
  expect(fuzzyMatch("cba", "a/b/c.ts")).toBe(null);
  expect(fuzzyMatch("cv", "src/CodeView.tsx")?.positions).toEqual([4, 8]);
});

test("cv ranks CodeView.tsx above conversion.ts", () => {
  const ranked = rankPaths("cv", paths(["src/conversion.ts", "src/CodeView.tsx"]));
  expect(ranked.map((r) => r.path)).toEqual(["src/CodeView.tsx", "src/conversion.ts"]);
});

test("an exact file name comes first", () => {
  const ranked = rankPaths("main.rs", paths(["src/main.test.rs", "docs/main.rs", "src/main.rs"]));
  expect(ranked[0].path).toBe("src/main.rs");
});

test("the file name counts more than the folders", () => {
  const ranked = rankPaths("util", paths(["util/other.ts", "src/utils/util.ts", "src/utility.ts"]));
  expect(ranked.map((r) => r.path)).toEqual(["src/utils/util.ts", "src/utility.ts", "util/other.ts"]);
});

test("boundaries and contiguous runs score higher", () => {
  const ranked = rankPaths("bar", paths(["src/foobar.ts", "src/foo_bar.ts", "src/bar.ts"]));
  expect(ranked.map((r) => r.path)).toEqual(["src/bar.ts", "src/foo_bar.ts", "src/foobar.ts"]);
  const camel = rankPaths("fb", paths(["src/football.ts", "src/fooBar.ts"]));
  expect(camel[0].path).toBe("src/fooBar.ts");
});

test("matching ignores case and highlights the path's own characters", () => {
  const match = fuzzyMatch("CV", "src/CodeView.tsx");
  expect(match).not.toBe(null);
  expect(match!.positions.map((p) => "src/CodeView.tsx"[p])).toEqual(["C", "V"]);
});

test("an empty query matches nothing to rank", () => {
  expect(rankPaths("", paths(["a.ts", "b.ts"]))).toEqual([]);
});

test("100,000 paths are scored in chunks of under 30 ms", () => {
  const many: string[] = [];
  for (let i = 0; i < 50_000; i++) {
    many.push(`src/feature-${i % 97}/Component${i}.tsx`);
    many.push(`lib/conversion-${i % 89}/helper${i}.ts`);
  }
  // The app keeps the lower-case paths beside the originals.
  const lower = many.map((p) => p.toLowerCase());
  // The longest turn of one search, the fastest search of five.
  let worst = Infinity;
  let last: ReturnType<typeof rankPaths> = [];
  let results = 0;
  for (let run = 0; run < 6; run++) {
    const turns: number[] = [];
    let started = performance.now();
    results = 0;
    searchPaths(
      "cv",
      many,
      (ranked) => {
        results++;
        last = ranked;
      },
      {
        limit: 50,
        lowerPaths: lower,
        chunk: 5_000,
        // The palette yields between chunks, so this is what one keystroke waits for.
        schedule: (run) => {
          turns.push(performance.now() - started);
          started = performance.now();
          run();
        },
      },
    );
    turns.push(performance.now() - started);
    // The first run warms up.
    if (run > 0) worst = Math.min(worst, Math.max(...turns));
  }
  expect(results).toBe(20);
  expect(last.length).toBe(50);
  expectWithinBudget("longest turn of a 100,000-path search", worst, 30);
});
