import { expect, open, test } from "nsh/test";
import fs from "fs/promises";
import { copyFixture, removeCopy } from "../testing/testing";

const NOT_REPO = {
  code: 128,
  stderr: "fatal: not a git repository (or any of the parent directories): .git\n",
};

function native(args: string[]) {
  return {
    "comonad-native": {
      "Folders.pick": () => null,
      "Launch.args": () => args,
      "Launch.cwd": () => "/",
    },
  };
}

type App = Awaited<ReturnType<typeof open>>;

interface Answer {
  code?: number;
  stdout?: string;
  stderr?: string;
}

/** Stands in for git in `folder`, keyed by the arguments after `git -C <folder>`. */
function fakeGit(folder: string, answers: Record<string, Answer>) {
  const calls: string[] = [];
  const run = (command: string, args: string[]) => {
    if (command !== "git" || args[0] !== "--no-optional-locks" || args[1] !== "-C" || args[2] !== folder) {
      throw Object.assign(new Error(`unexpected ${command} ${args.join(" ")}`), { code: "ERR_ACCESS_DENIED" });
    }
    const key = args.slice(3).join(" ");
    calls.push(key);
    const answer = answers[key] ?? { code: 1, stdout: "", stderr: "" };
    return { code: answer.code ?? 0, stdout: answer.stdout ?? "", stderr: answer.stderr ?? "" };
  };
  return { answers, calls, run };
}

async function start(dir: string, run?: ReturnType<typeof fakeGit>["run"]): Promise<App> {
  const modules = run ? { ...native([dir]), process: { run } } : native([dir]);
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1000,
    height: 700,
    modules,
  });
  await app.waitFor("id:file-tree");
  return app;
}

async function openSearch(app: App): Promise<void> {
  await app.keyboard.press("mod+shift+f");
  await app.waitFor("id:search-files-panel");
  await app.waitFor("id:search-files-input");
}

function record(file: string, line: number, column: number, text: string): string {
  return `${file}\0${line}\0${column}\0${text}\n`;
}

test("exact search groups git's matches by file and opens one with its match selected", async () => {
  const dir = await copyFixture("search-git-exact");
  await fs.writeFile(`${dir}/search.txt`, "one\nneedle here\nthree\nneedle again\n");
  const args = "grep -n -I --column --no-color -z --untracked --exclude-standard -i -F -e needle -- .";
  const git = fakeGit(dir, {
    "rev-parse --show-prefix": { stdout: "\n" },
    [args]: {
      stdout: record("search.txt", 2, 1, "needle here") + record("search.txt", 4, 1, "needle again"),
    },
  });
  const app = await start(dir, git.run);
  await openSearch(app);
  // Exact mode: the fuzzy toggle is on by default.
  await app.press("id:search-toggle-fuzzy");
  await app.type("id:search-files-input", "needle");
  await app.waitFor("id:search-result:search.txt:1");
  await app.waitFor("id:search-file:search.txt");
  expect(app.shows("id:search-result:search.txt:3")).toBe(true);
  expect(app.spanStyle("id:search-match:search.txt:1").backgroundColor).toBeTruthy();
  expect(git.calls).toContain(args);

  const started = performance.now();
  await app.press("id:search-result:search.txt:1");
  await app.waitUntil(() => (app.value("id:code-editor") ?? "").includes("needle here"));
  const elapsed = performance.now() - started;
  // Opening has been about 0.1-0.2 s; a search result must not be slower.
  expect(elapsed).toBeLessThan(500);
  await app.wait(50);
  await app.keyboard.press("mod+c");
  await app.waitUntil(() => app.clipboard() === "needle");
  await removeCopy(dir);
});

test("fuzzy search prefilters with the rarest term and ranks the lines", async () => {
  const dir = await copyFixture("search-git-fuzzy");
  await fs.writeFile(`${dir}/search.txt`, "needle here\nother line\n");
  const count = (pattern: string) =>
    `grep -l -I -z --untracked --exclude-standard -i -E -e ${pattern} -- .`;
  const candidate = `grep -n -I --column --no-color -z --untracked --exclude-standard -i -E -e n.*d.*l -- .`;
  const git = fakeGit(dir, {
    "rev-parse --show-prefix": { stdout: "\n" },
    [count("n.*d.*l")]: { stdout: "search.txt\0" },
    [count("h.*r.*e")]: { stdout: "search.txt\0" },
    [candidate]: { stdout: record("search.txt", 1, 1, "needle here") },
  });
  const app = await start(dir, git.run);
  await openSearch(app);
  // Fuzzy stays on: `ndl` and `hre` are subsequences of "needle here".
  expect(String(app.accessibility("id:search-toggle-fuzzy")?.checked)).toBe("true");
  await app.type("id:search-files-input", "ndl hre");
  await app.waitFor("id:search-result:search.txt:0");
  expect(git.calls).toContain(count("n.*d.*l"));
  expect(git.calls).toContain(count("h.*r.*e"));
  expect(git.calls).toContain(candidate);

  await app.press("id:search-result:search.txt:0");
  await app.waitUntil(() => (app.value("id:code-editor") ?? "").includes("needle here"));
  await app.wait(50);
  await app.keyboard.press("mod+c");
  await app.waitUntil(() => app.clipboard() === "needle here");
  await removeCopy(dir);
});

test("outside git the walk honors match case and include/exclude globs", async () => {
  const dir = await copyFixture("search-walk-globs");
  await fs.mkdir(`${dir}/src`, { recursive: true });
  await fs.writeFile(`${dir}/src/a.ts`, "Needle here\nneedle there\n");
  await fs.writeFile(`${dir}/src/a.test.ts`, "needle test\n");
  await fs.writeFile(`${dir}/README.md`, "needle readme\n");
  const git = fakeGit(dir, { "rev-parse --show-prefix": NOT_REPO });
  const app = await start(dir, git.run);
  await openSearch(app);
  await app.press("id:search-toggle-fuzzy");
  await app.press("id:search-toggle-case");
  await app.type("id:search-globs-input", "src/a*, !**/*.test.ts");
  await app.type("id:search-files-input", "Needle");
  await app.waitFor("id:search-result:src/a.ts:0");
  await app.waitFor("id:search-file:src/a.ts");
  expect(app.shows("id:search-result:src/a.ts:1")).toBe(false);
  expect(app.shows("id:search-result:src/a.test.ts:0")).toBe(false);
  expect(app.shows("id:search-result:README.md:0")).toBe(false);
  await app.waitFor("text:1 result in 1 files");
  await removeCopy(dir);
});

test("more than 2,000 matches are capped, with a note", async () => {
  const dir = await copyFixture("search-cap");
  const lines: string[] = [];
  for (let i = 0; i < 2_005; i++) lines.push(`needle ${i}`);
  await fs.writeFile(`${dir}/many.txt`, lines.join("\n") + "\n");
  const git = fakeGit(dir, { "rev-parse --show-prefix": NOT_REPO });
  const app = await start(dir, git.run);
  await openSearch(app);
  await app.press("id:search-toggle-fuzzy");
  await app.type("id:search-files-input", "needle");
  await app.waitFor("id:search-files-capped");
  expect(app.texts().some((text) => text.startsWith("2000+ results in"))).toBe(true);
  expect(app.texts()).toContain("Showing the first 2,000 matches; narrow the search.");
  await removeCopy(dir);
});
