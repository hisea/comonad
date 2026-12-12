import { expect, test } from "nsh/test";
import fs from "fs/promises";
import { Search, type SearchOptions } from "comonad-native";
import { copyFixture, removeCopy } from "../testing/testing";
import { FileIndex } from "./fileIndex";
import {
  filesWithMatches,
  folderSearchSource,
  gitPathspecs,
  parseGlobs,
  SEARCH_HIT_LIMIT,
  SEARCH_INDEX_MAX_AGE_MS,
  SEARCH_MAX_FILE_BYTES,
  searchFolder,
  streamHits,
  type SearchRequest,
  type SearchSource,
  type SearchUpdate,
} from "./search";
import type { Git, GitOutput, GitStreamHandlers } from "../diff/git";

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

test("highlight offsets are UTF-16 units into the snippet, as TSX strings slice it", async () => {
  const line = "😀 needle\n";
  const [short] = await Search.textExact(line, "needle", PLAIN, 10);
  expect(short.text.slice(short.matchStart, short.matchEnd)).toBe("needle");
  expect(short.matchStart).toBe(3);
  expect(short.column).toBe(3);

  // A snippet with the ellipsis prefix and a match after astral characters.
  const long = "😀".repeat(100) + " needle " + "x".repeat(100) + "\n";
  const [snippet] = await Search.textExact(long, "needle", PLAIN, 10);
  expect(snippet.text.startsWith("…")).toBe(true);
  expect(snippet.text.slice(snippet.matchStart, snippet.matchEnd)).toBe("needle");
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
  // A leading `**/` also matches no directories at all.
  expect(await Search.filterPaths(["a.test.ts", "src/a.test.ts", "a.ts"], ["**/*.test.ts"], [])).toEqual([
    "a.test.ts",
    "src/a.test.ts",
  ]);
  expect(await Search.filterPaths(["src/a.ts", "lib/src/a.ts"], ["**/src/**"], [])).toEqual(["src/a.ts", "lib/src/a.ts"]);
  expect(await Search.filterPaths(paths, ["*.ts"], [])).toEqual(["src/a.ts", "src/a.test.ts", "lib/b.ts"]);
  expect(await Search.filterPaths(paths, ["src"], [])).toEqual(["src/a.ts", "src/a.test.ts", "src/deep/c.rs"]);
});

test("200,000 paths are glob-filtered in under 2,000 ms", async () => {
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
  expect(elapsed).toBeLessThan(2_000);
}, 20_000);

test("a 26,000-line file is fuzzy-searched in under 2,000 ms", async () => {
  const lines: string[] = [];
  for (let i = 0; i < 26_000; i++) lines.push(`  pub fn feature_${i}(value: usize) -> usize { value + ${i} }`);
  const text = lines.join("\n");
  const started = performance.now();
  const hits = await Search.textFuzzy(text, "pfn value", false, 2_001);
  const elapsed = performance.now() - started;
  console.log(`textFuzzy: ${lines.length} lines in ${elapsed.toFixed(1)} ms, ${hits.length} hits`);
  expect(hits.length).toBe(2_001);
  expect(elapsed).toBeLessThan(2_000);
}, 20_000);

test("20,000 git grep matches are parsed in under 2,000 ms", async () => {
  let output = "";
  for (let i = 0; i < 20_000; i++) output += record(`src/file-${i % 700}.ts`, (i % 900) + 1, 7, `const needle = ${i};`);
  const started = performance.now();
  const hits = await Search.grepExact(output, "needle", PLAIN, 2_001);
  const elapsed = performance.now() - started;
  console.log(`grepExact: 20,000 matches in ${elapsed.toFixed(1)} ms, ${hits.length} hits`);
  expect(hits.length).toBe(2_001);
  expect(elapsed).toBeLessThan(2_000);
}, 20_000);


const PLAIN_REQUEST: SearchRequest = {
  query: "needle",
  matchCase: false,
  wholeWord: false,
  regex: false,
  fuzzy: false,
  globs: "",
};

function sourceWith(git: Git, smallFiles: readonly string[], allFiles: readonly string[] = smallFiles): SearchSource {
  return {
    git,
    files: async () => allFiles,
    read: async () => null,
    size: async () => 100,
    small: async (paths) => paths.filter((path) => smallFiles.includes(path)),
  };
}

function hooksFor() {
  const updates: SearchUpdate[] = [];
  const state = { cancelled: false };
  return {
    updates,
    state,
    hooks: {
      update: (update: SearchUpdate) => updates.push(update),
      cancelled: () => state.cancelled,
    },
  };
}

async function until(condition: () => boolean, timeout = 2_000): Promise<void> {
  const started = Date.now();
  while (!condition()) {
    if (Date.now() - started > timeout) throw new Error("condition did not happen");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

test("filesWithMatches asks git for every matching file, with the search's modes and globs", async () => {
  const calls: string[] = [];
  const git = ((args: readonly string[]) => {
    calls.push(args.join(" "));
    if (args[0] === "rev-parse") return Promise.resolve({ code: 0, stdout: "\n", stderr: "" });
    if (args.includes("-l")) return Promise.resolve({ code: 0, stdout: "src/a.ts\0src/b.ts\0", stderr: "" });
    return Promise.resolve({ code: 1, stdout: "", stderr: "" });
  }) as Git;
  const { hooks } = hooksFor();
  const found = await filesWithMatches(
    sourceWith(git, ["src/a.ts", "src/b.ts"], ["src/a.ts", "src/b.ts", "large.txt"]),
    { ...PLAIN_REQUEST, wholeWord: true, globs: "" },
    hooks,
  );
  expect(found.error).toBe(null);
  expect(found.files).toEqual(["src/a.ts", "src/b.ts"]);
  const grep = calls.find((call) => call.startsWith("grep "))!;
  expect(grep).toContain("-l");
  expect(grep).toContain("-w");
  expect(grep).toContain("-F");
  expect(grep).toContain(" -- . ");
  expect(grep).toContain(":(exclude,literal)large.txt");
});

test("large files are left out before the git hit cap, so a later small file shows", async () => {
  const calls: string[] = [];
  const git = ((args: readonly string[]) => {
    const key = args.join(" ");
    calls.push(key);
    if (args[0] === "rev-parse") return Promise.resolve({ code: 0, stdout: "\n", stderr: "" });
    if (args.includes("-l")) {
      return Promise.resolve({ code: 0, stdout: "large.txt\0small.txt\0", stderr: "" });
    }
    return Promise.resolve({ code: 0, stdout: record("small.txt", 1, 1, "needle here"), stderr: "" });
  }) as Git;
  const { hooks, updates } = hooksFor();
  const outcome = await searchFolder(sourceWith(git, ["small.txt"], ["large.txt", "small.txt"]), PLAIN_REQUEST, hooks);
  expect(outcome.state).toBe("ok");
  const greps = calls.filter((call) => call.startsWith("grep "));
  expect(greps.length).toBeGreaterThan(0);
  for (const call of greps) expect(call).toContain(":(exclude,literal)large.txt");
  expect(updates[updates.length - 1].hits.map((hit) => hit.file)).toEqual(["small.txt"]);
});

test("fuzzy prefilter greps skip oversized files too", async () => {
  const calls: string[] = [];
  const git = ((args: readonly string[]) => {
    calls.push(args.join(" "));
    if (args[0] === "rev-parse") return Promise.resolve({ code: 0, stdout: "\n", stderr: "" });
    if (args.includes("-l")) {
      return Promise.resolve({ code: 0, stdout: "large.txt\0small.txt\0", stderr: "" });
    }
    return Promise.resolve({ code: 0, stdout: record("small.txt", 1, 1, "needle here"), stderr: "" });
  }) as Git;
  const { hooks, updates } = hooksFor();
  const outcome = await searchFolder(
    sourceWith(git, ["small.txt"], ["large.txt", "small.txt"]),
    { ...PLAIN_REQUEST, fuzzy: true, query: "ndl hre" },
    hooks,
  );
  expect(outcome.state).toBe("ok");
  const greps = calls.filter((call) => call.startsWith("grep "));
  expect(greps.length).toBeGreaterThan(2);
  for (const call of greps) expect(call).toContain(":(exclude,literal)large.txt");
  expect(updates[updates.length - 1].hits.map((hit) => hit.file)).toEqual(["small.txt"]);
});

test("a git search streams matches before grep exits", async () => {
  let release: () => void = () => {};
  const git = ((args: readonly string[]) => {
    if (args[0] === "rev-parse") return Promise.resolve({ code: 0, stdout: "\n", stderr: "" });
    return Promise.resolve({ code: 1, stdout: "", stderr: "" });
  }) as Git;
  git.stream = async (args: readonly string[], handlers: GitStreamHandlers) => {
    if (args.includes("-l")) {
      handlers.stdout?.("small.txt\0");
      return {
        done: Promise.resolve<GitOutput>({ code: 0, stdout: "small.txt\0", stderr: "" }),
        kill: () => {},
      };
    }
    const output = record("small.txt", 1, 1, "needle here");
    const done = new Promise<GitOutput>((resolve) => {
      release = () => resolve({ code: 0, stdout: output, stderr: "" });
    });
    setTimeout(() => handlers.stdout?.(output), 0);
    return { done, kill: release };
  };
  const { hooks, updates } = hooksFor();
  const search = searchFolder(sourceWith(git, ["small.txt"]), PLAIN_REQUEST, hooks);
  await until(() => updates.some((update) => !update.done && update.hits.length > 0));
  expect(updates[updates.length - 1].hits[0].file).toBe("small.txt");
  release();
  expect((await search).state).toBe("ok");
  expect(updates[updates.length - 1].done).toBe(true);
});

test("a changed query kills a running git search and reports nothing more", async () => {
  let killed = false;
  let release: () => void = () => {};
  const git = ((args: readonly string[]) => {
    if (args[0] === "rev-parse") return Promise.resolve({ code: 0, stdout: "\n", stderr: "" });
    return Promise.resolve({ code: 1, stdout: "", stderr: "" });
  }) as Git;
  git.stream = async (args: readonly string[], handlers: GitStreamHandlers) => {
    if (args.includes("-l")) {
      handlers.stdout?.("small.txt\0");
      return {
        done: Promise.resolve<GitOutput>({ code: 0, stdout: "small.txt\0", stderr: "" }),
        kill: () => {},
      };
    }
    const done = new Promise<GitOutput>((resolve) => {
      release = () => resolve({ code: null, stdout: "", stderr: "" });
    });
    return {
      done,
      kill: () => {
        killed = true;
        release();
      },
    };
  };
  const { hooks, state, updates } = hooksFor();
  const search = searchFolder(sourceWith(git, ["small.txt"]), PLAIN_REQUEST, hooks);
  await new Promise((resolve) => setTimeout(resolve, 80));
  state.cancelled = true;
  const outcome = await search;
  expect(killed).toBe(true);
  expect(outcome.state).toBe("cancelled");
  const before = updates.length;
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(updates.length).toBe(before);
});

test("a changed query kills a fuzzy prefilter too", async () => {
  let killed = false;
  let release: () => void = () => {};
  const git = ((args: readonly string[]) => {
    if (args[0] === "rev-parse") return Promise.resolve({ code: 0, stdout: "\n", stderr: "" });
    return Promise.resolve({ code: 1, stdout: "", stderr: "" });
  }) as Git;
  git.stream = async (_args: readonly string[], _handlers: GitStreamHandlers) => {
    const done = new Promise<GitOutput>((resolve) => {
      release = () => resolve({ code: null, stdout: "", stderr: "" });
    });
    return {
      done,
      kill: () => {
        killed = true;
        release();
      },
    };
  };
  const { hooks, state } = hooksFor();
  const search = searchFolder(
    sourceWith(git, ["small.txt"]),
    { ...PLAIN_REQUEST, fuzzy: true, query: "ndl hre" },
    hooks,
  );
  await new Promise((resolve) => setTimeout(resolve, 80));
  state.cancelled = true;
  const outcome = await search;
  expect(killed).toBe(true);
  expect(outcome.state).toBe("cancelled");
});


test("streaming parses each complete record once and equals a one-shot parse", async () => {
  const records: string[] = [];
  for (let file = 0; file < 5; file++) {
    for (let line = 1; line <= 12; line++) {
      records.push(record(`src/f${file}.ts`, line, 1, `needle ${file}-${line}`));
    }
  }
  const output = records.join("");
  const sizes = [127, 83, 151, 61, 109];
  const chunks: string[] = [];
  for (let at = 0, i = 0; at < output.length; i++) {
    const size = sizes[i % sizes.length];
    chunks.push(output.slice(at, at + size));
    at += size;
  }

  const git = ((_args: readonly string[]) => Promise.resolve({ code: 0, stdout: "", stderr: "" })) as Git;
  git.stream = async (_args: readonly string[], handlers: GitStreamHandlers) => {
    let cancelled = false;
    const done = new Promise<GitOutput>((resolve) => {
      let i = 0;
      const tick = () => {
        if (cancelled) {
          resolve({ code: null, stdout: "", stderr: "" });
          return;
        }
        if (i >= chunks.length) {
          resolve({ code: 0, stdout: output, stderr: "" });
          return;
        }
        handlers.stdout?.(chunks[i++]);
        setTimeout(tick, 55);
      };
      setTimeout(tick, 0);
    });
    return {
      done,
      kill: () => {
        cancelled = true;
      },
    };
  };

  const { hooks, updates } = hooksFor();
  const parsed: string[] = [];
  const streamed = await streamHits(
    sourceWith(git, []),
    ["grep"],
    hooks,
    async (chunk) => {
      parsed.push(chunk);
      return Search.grepExact(chunk, "needle", PLAIN, SEARCH_HIT_LIMIT + 1);
    },
    (running, hits) => running.concat(hits),
  );
  const oneShot = await Search.grepExact(output, "needle", PLAIN, SEARCH_HIT_LIMIT + 1);

  expect(parsed.length).toBeGreaterThan(1);
  expect(parsed.join("")).toBe(output);
  expect(parsed.reduce((count, chunk) => count + chunk.split("\n").length - 1, 0)).toBe(records.length);
  expect(streamed.hits).toEqual(oneShot);
  expect(updates[updates.length - 1].hits).toEqual(oneShot);

  const fuzzyHooks = hooksFor();
  const fuzzyParsed: string[] = [];
  const fuzzyStream = await streamHits(
    sourceWith(git, []),
    ["grep"],
    fuzzyHooks.hooks,
    async (chunk) => {
      fuzzyParsed.push(chunk);
      return Search.grepFuzzy(chunk, "needle", false, SEARCH_HIT_LIMIT + 1);
    },
    (running, hits) => Search.topHits([...running, ...hits], SEARCH_HIT_LIMIT + 1),
  );
  const fuzzyOneShot = await Search.grepFuzzy(output, "needle", false, SEARCH_HIT_LIMIT + 1);
  expect(fuzzyParsed.join("")).toBe(output);
  expect(fuzzyParsed.reduce((count, chunk) => count + chunk.split("\n").length - 1, 0)).toBe(records.length);
  expect(fuzzyStream.hits).toEqual(fuzzyOneShot);
}, 10_000);


test("a stale index refresh excludes a large untracked file", async () => {
  const dir = await copyFixture("search-stale-large");
  await fs.writeFile(`${dir}/small.txt`, "needle small\n");
  let listed = "small.txt\0";
  const calls: string[] = [];
  const git = ((args: readonly string[]) => {
    calls.push(args.join(" "));
    if (args[0] === "rev-parse") return Promise.resolve({ code: 0, stdout: "\n", stderr: "" });
    if (args[0] === "ls-files") return Promise.resolve({ code: 0, stdout: listed, stderr: "" });
    if (args.includes("-l")) return Promise.resolve({ code: 0, stdout: "small.txt\0", stderr: "" });
    return Promise.resolve({ code: 0, stdout: record("small.txt", 1, 1, "needle small"), stderr: "" });
  }) as Git;
  const index = new FileIndex(dir, git);
  await index.ensureLoaded();
  expect(index.files()).toEqual(["small.txt"]);

  // A file made now may still be searched until the list is five seconds old;
  // that is accepted. This list is already stale, so the next search refreshes it.
  await fs.writeFile(`${dir}/large.txt`, "x".repeat(SEARCH_MAX_FILE_BYTES + 1));
  listed = "large.txt\0small.txt\0";
  expect(await index.refreshIfOlderThan(SEARCH_INDEX_MAX_AGE_MS, Date.now() + SEARCH_INDEX_MAX_AGE_MS + 1)).toBe(true);
  expect(index.files()).toContain("large.txt");

  const source = folderSearchSource(dir, index, git);
  const { hooks, updates } = hooksFor();
  const outcome = await searchFolder(source, PLAIN_REQUEST, hooks);
  expect(outcome.state).toBe("ok");
  const greps = calls.filter((call) => call.startsWith("grep "));
  expect(greps.length).toBeGreaterThan(0);
  for (const call of greps) expect(call).toContain(":(exclude,literal)large.txt");
  expect(updates[updates.length - 1].hits.map((hit) => hit.file)).toEqual(["small.txt"]);
  await removeCopy(dir);
});
