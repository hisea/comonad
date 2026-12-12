import { expect } from "nsh/test";
import { openPathRanker } from "./pathRank";
import { test, timed, median, expectWithinBudget } from "../testing/testing";

test("Quick Open ranks 100,000 paths in under 30 ms per keystroke", async () => {
  const paths: string[] = [];
  for (let i = 0; i < 50_000; i++) {
    paths.push(`src/feature-${i % 97}/Component${i}.tsx`);
    paths.push(`lib/conversion-${i % 89}/helper${i}.ts`);
  }
  const ranker = await openPathRanker(paths);
  try {
    // Warm the matcher once, as the first keystroke of a session does.
    await ranker.rank("zzzz", 50);
    const times: number[] = [];
    let top: Awaited<ReturnType<typeof ranker.rank>> = [];
    for (const query of ["c", "cv", "cod", "helper12", "src/feature42/comp"]) {
      const samples: number[] = [];
      for (let attempt = 0; attempt < 5; attempt++) {
        const ranked = await timed(() => ranker.rank(query, 50));
        top = ranked.result;
        samples.push(ranked.ms);
      }
      times.push(median(samples));
    }
    console.log(`pathRank: 100,000 paths, ${times.map((t) => t.toFixed(1)).join("/")} ms per query (medians of 5)`);
    expect(top.length).toBe(50);
    // The per-keystroke budget: TSX renders the top 50 and does no scoring.
    expectWithinBudget("Quick Open ranking, slowest query", Math.max(...times), 30);

    const cv = await ranker.rank("cv", 50);
    expect(cv.length).toBe(50);
    expect(cv[0].path.toLowerCase()).toContain("c");
    expect(cv[0].positions.length).toBeGreaterThan(0);
  } finally {
    ranker.dispose();
  }
});

test("an empty file index ranks nothing instead of panicking", async () => {
  const ranker = await openPathRanker([]);
  try {
    expect(await ranker.rank("a", 50)).toEqual([]);
  } finally {
    ranker.dispose();
  }
});
