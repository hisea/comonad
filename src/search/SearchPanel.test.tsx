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

/** Waits until `file` holds `text` (the replacement writes off the UI thread). */
async function untilFile(file: string, text: string, timeout = 3_000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if ((await fs.readFile(file, "utf8")) === text) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`${file} did not become ${JSON.stringify(text)}`);
}

test("exact search groups matches by file and opens one with its match selected", async () => {
  const dir = await copyFixture("search-exact");
  await fs.writeFile(`${dir}/search.txt`, "one\nneedle here\nthree\nneedle again\n");
  const git = fakeGit(dir, { "rev-parse --show-prefix": NOT_REPO });
  const app = await start(dir, git.run);
  await openSearch(app);
  // Exact mode: the fuzzy toggle is on by default.
  await app.press("id:search-toggle-fuzzy");
  await app.type("id:search-files-input", "needle");
  await app.waitFor("id:search-result:search.txt:1");
  await app.waitFor("id:search-file:search.txt");
  expect(app.shows("id:search-result:search.txt:3")).toBe(true);
  expect(app.spanStyle("id:search-match:search.txt:1").backgroundColor).toBeTruthy();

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

test("fuzzy search finds subsequences and selects the whole match", async () => {
  const dir = await copyFixture("search-fuzzy");
  await fs.writeFile(`${dir}/search.txt`, "needle here\nother line\n");
  const git = fakeGit(dir, { "rev-parse --show-prefix": NOT_REPO });
  const app = await start(dir, git.run);
  await openSearch(app);
  // Fuzzy stays on: `ndl` and `hre` are subsequences of "needle here".
  expect(String(app.accessibility("id:search-toggle-fuzzy")?.checked)).toBe("true");
  await app.type("id:search-files-input", "ndl hre");
  await app.waitFor("id:search-result:search.txt:0");
  await app.waitFor("text:1 result in 6 files");
  expect(app.shows("id:search-result:search.txt:1")).toBe(false);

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

test("replace previews each match, dismisses a file, and replaces in an open file without saving it", async () => {
  const dir = await copyFixture("search-replace-one");
  await fs.writeFile(`${dir}/a.txt`, "needle one\nkeep needle\n");
  await fs.writeFile(`${dir}/b.txt`, "needle two\n");
  const git = fakeGit(dir, { "rev-parse --show-prefix": NOT_REPO });
  const app = await start(dir, git.run);
  await app.press("text:a.txt");
  await app.waitFor("id:code-editor");
  await openSearch(app);
  await app.press("id:search-toggle-fuzzy");
  await app.type("id:search-files-input", "needle");
  await app.waitFor("id:search-result:a.txt:0");

  await app.keyboard.press("mod+shift+h");
  await app.waitFor("id:search-replace-input");
  await app.type("id:search-replace-input", "thread");
  await app.waitFor("id:search-replace-preview:a.txt:0:0");
  expect(app.texts().some((text) => text.includes("+ thread"))).toBe(true);

  // A dismissed file is left out of the replacement.
  await app.press("id:search-dismiss-file:b.txt");
  await app.waitFor("id:search-file:b.txt", { state: "gone" });
  // So is a dismissed match: the second "needle" in a.txt.
  await app.press("id:search-dismiss:a.txt:1:5");
  await app.waitFor("id:search-result:a.txt:1", { state: "gone" });

  await app.press("id:search-replace-file:a.txt");
  await app.waitUntil(() => (app.value("id:code-editor") ?? "").includes("thread one"));
  expect(app.value("id:code-editor")).toContain("keep needle");
  expect(app.value("id:code-editor")).not.toContain("keep thread");
  // The open file is unsaved; its disk text is untouched.
  expect(await fs.readFile(`${dir}/a.txt`, "utf8")).toBe("needle one\nkeep needle\n");
  await removeCopy(dir);
});

test("replace all names the counts, skips a file changed since the search, and one undo puts every file back", async () => {
  const dir = await copyFixture("search-replace-all");
  await fs.writeFile(`${dir}/a.txt`, "needle one\n");
  await fs.writeFile(`${dir}/b.txt`, "needle two\n");
  await fs.writeFile(`${dir}/c.txt`, "needle three\n");
  const git = fakeGit(dir, { "rev-parse --show-prefix": NOT_REPO });
  const app = await start(dir, git.run);
  await openSearch(app);
  await app.press("id:search-toggle-fuzzy");
  await app.type("id:search-files-input", "needle");
  await app.waitFor("id:search-result:a.txt:0");
  // The search's file stamps are taken when it finishes; change b.txt after
  // that and before the replace row opens: Replace All must still skip it.
  await app.wait(300);
  await fs.writeFile(`${dir}/b.txt`, "mine now\n");
  await app.keyboard.press("mod+shift+h");
  await app.waitFor("id:search-replace-input");
  await app.type("id:search-replace-input", "thread");
  await app.waitFor("id:search-replace-preview:c.txt:0:0");

  let asked = "";
  app.onDialog((dialog) => {
    asked = dialog.message ?? "";
    return "Replace";
  });
  await app.press("id:search-replace-all");
  await app.waitUntil(() => app.shows("id:search-replace-status"));
  await untilFile(`${dir}/a.txt`, "thread one\n");
  expect(await fs.readFile(`${dir}/c.txt`, "utf8")).toBe("thread three\n");
  expect(await fs.readFile(`${dir}/b.txt`, "utf8")).toBe("mine now\n");
  expect(asked).toContain("Replace 2 matches in 2 files?");
  expect(app.texts().some((text) => text.includes("Skipped"))).toBe(true);

  await app.press("id:search-undo-replace");
  await untilFile(`${dir}/a.txt`, "needle one\n");
  expect(await fs.readFile(`${dir}/c.txt`, "utf8")).toBe("needle three\n");
  expect(await fs.readFile(`${dir}/b.txt`, "utf8")).toBe("mine now\n");
  await removeCopy(dir);
});

test("replace all leaves a dismissed open file alone", async () => {
  const dir = await copyFixture("search-replace-dismiss-open");
  await fs.writeFile(`${dir}/a.txt`, "needle one\n");
  await fs.writeFile(`${dir}/b.txt`, "needle two\n");
  const git = fakeGit(dir, { "rev-parse --show-prefix": NOT_REPO });
  const app = await start(dir, git.run);
  await app.press("text:a.txt");
  await app.waitFor("id:code-editor");
  await openSearch(app);
  await app.press("id:search-toggle-fuzzy");
  await app.type("id:search-files-input", "needle");
  await app.wait(500);

  await app.waitFor("id:search-result:a.txt:0");
  await app.keyboard.press("mod+shift+h");
  await app.waitFor("id:search-replace-input");
  await app.type("id:search-replace-input", "thread");
  await app.press("id:search-dismiss-file:a.txt");
  app.onDialog(() => "Replace");
  await app.press("id:search-replace-all");
  await untilFile(`${dir}/b.txt`, "thread two\n");
  expect(app.value("id:code-editor")).toBe("needle one\n");
  await removeCopy(dir);
});

test("undo replace all refuses when an open file was saved after the replacement", async () => {
  const dir = await copyFixture("search-replace-saved");
  await fs.writeFile(`${dir}/a.txt`, "needle one\n");
  const git = fakeGit(dir, { "rev-parse --show-prefix": NOT_REPO });
  const app = await start(dir, git.run);
  await app.press("text:a.txt");
  await app.waitFor("id:code-editor");
  await app.keyboard.press("mod+shift+e");
  await app.waitFor("label:Stop editing");
  await openSearch(app);
  await app.press("id:search-toggle-fuzzy");
  await app.type("id:search-files-input", "needle");
  await app.waitFor("id:search-result:a.txt:0");
  await app.keyboard.press("mod+shift+h");
  await app.waitFor("id:search-replace-input");
  await app.type("id:search-replace-input", "thread");
  app.onDialog(() => "Replace");
  await app.press("id:search-replace-all");
  await app.waitUntil(() => (app.value("id:code-editor") ?? "").includes("thread one"));
  // The open file is unsaved; the disk still has the original.
  expect(await fs.readFile(`${dir}/a.txt`, "utf8")).toBe("needle one\n");
  await app.keyboard.press("mod+s");
  await app.waitFor("id:status:unsaved", { state: "gone" });
  await app.press("id:search-undo-replace");
  await app.waitUntil(() => app.texts().some((text) => text.includes("Cannot undo")));
  // The disk still holds the replacement; undo must not claim it was put back.
  expect(await fs.readFile(`${dir}/a.txt`, "utf8")).toBe("thread one\n");
  expect(app.value("id:code-editor")).toBe("thread one\n");
  await removeCopy(dir);
});

test("replace all respects an open file's unsaved edits and the include/exclude globs", async () => {
  const dir = await copyFixture("search-replace-open");
  await fs.writeFile(`${dir}/a.txt`, "needle one\n");
  await fs.writeFile(`${dir}/b.test.ts`, "needle test\n");
  await fs.writeFile(`${dir}/c.txt`, "needle c\n");
  const git = fakeGit(dir, { "rev-parse --show-prefix": NOT_REPO });
  const app = await start(dir, git.run);

  // A match the search on disk cannot see: unsaved edits in an open file.
  await app.press("text:a.txt");
  await app.waitFor("id:code-editor");
  await app.keyboard.press("mod+shift+e");
  await app.waitFor("label:Stop editing");
  await app.keyboard.press("mod+down");
  await app.type("id:code-editor", "needle added\n");
  // b.test.ts is open too, but the exclude glob keeps it out of the search.
  await app.press("text:b.test.ts");
  await app.waitFor("id:code-editor");
  await app.press("id:file-tree >> text:a.txt");
  await app.waitUntil(() => (app.value("id:code-editor") ?? "").includes("needle added"));

  await openSearch(app);
  await app.press("id:search-toggle-fuzzy");
  await app.type("id:search-globs-input", "!**/*.test.ts");
  await app.type("id:search-files-input", "needle");
  await app.waitFor("id:search-result:c.txt:0");
  await app.keyboard.press("mod+shift+h");
  await app.waitFor("id:search-replace-input");
  await app.type("id:search-replace-input", "thread");
  await app.waitFor("id:search-replace-preview:c.txt:0:0");

  let asked = "";
  app.onDialog((dialog) => {
    asked = dialog.message ?? "";
    return "Replace";
  });
  await app.press("id:search-replace-all");
  await app.waitUntil(() => (app.value("id:code-editor") ?? "").includes("thread added"));
  expect(app.value("id:code-editor")).toContain("thread one");
  expect(asked).toContain("Replace 3 matches in 2 files?");
  // The open file stays unsaved; the disk file that was not open is written.
  expect(await fs.readFile(`${dir}/a.txt`, "utf8")).toBe("needle one\n");
  expect(await fs.readFile(`${dir}/c.txt`, "utf8")).toBe("thread c\n");
  // The excluded glob kept the test file out.
  expect(await fs.readFile(`${dir}/b.test.ts`, "utf8")).toBe("needle test\n");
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

test("replace all waits for the whole match list, not only the capped results", async () => {
  const dir = await copyFixture("search-replace-early");
  const lines: string[] = [];
  for (let i = 0; i < 2_005; i++) lines.push(`needle ${i}`);
  await fs.writeFile(`${dir}/many.txt`, lines.join("\n") + "\n");
  await fs.writeFile(`${dir}/a.txt`, "needle a\n");
  const git = fakeGit(dir, { "rev-parse --show-prefix": NOT_REPO });
  const app = await start(dir, git.run);
  await openSearch(app);
  await app.press("id:search-toggle-fuzzy");
  await app.type("id:search-files-input", "needle");
  await app.waitFor("id:search-files-capped");
  // Press Replace All at once: it must wait for the complete file list and stamps.
  await app.keyboard.press("mod+shift+h");
  await app.waitFor("id:search-replace-input");
  await app.type("id:search-replace-input", "thread");
  let asked = "";
  app.onDialog((dialog) => {
    asked = dialog.message ?? "";
    return "Replace";
  });
  await app.press("id:search-replace-all");
  await untilFile(`${dir}/a.txt`, "thread a\n", 5_000);
  const all = await fs.readFile(`${dir}/many.txt`, "utf8");
  expect(all.startsWith("thread 0\nthread 1\n")).toBe(true);
  expect(all.trim().split("\n").length).toBe(2_005);
  expect(asked).toContain("Replace 2006 matches in 2 files?");
  await removeCopy(dir);
});

test("replace all refuses to run when the complete match list cannot be read", async () => {
  const dir = await copyFixture("search-replace-capture-fails");
  await fs.writeFile(`${dir}/a.txt`, "needle one\n");
  const git = fakeGit(dir, {
    "rev-parse --show-prefix": { code: 0, stdout: "\n" },
    "grep -n -I --column --no-color -z --untracked --exclude-standard -i -F -e needle -- .": {
      code: 0,
      stdout: record("a.txt", 1, 1, "needle one"),
    },
    // The search found its matches, but the follow-up list of every matching
    // file fails: nothing may be replaced from the capped results on screen.
    "grep -l -I -z --untracked --exclude-standard -i -F -e needle -- .": {
      code: 128,
      stdout: "",
      stderr: "fatal: the index is broken\n",
    },
  });
  const app = await start(dir, git.run);
  await openSearch(app);
  await app.press("id:search-toggle-fuzzy");
  await app.type("id:search-files-input", "needle");
  await app.wait(800);
  expect(git.calls.join(" | ")).toBe("none");
  await app.waitFor("id:search-result:a.txt:0");
  await app.keyboard.press("mod+shift+h");
  await app.waitFor("id:search-replace-input");
  await app.type("id:search-replace-input", "thread");
  let asked = "";
  app.onDialog((dialog) => {
    asked = dialog.message ?? "";
    return "Replace";
  });
  await app.press("id:search-replace-all");
  await app.waitUntil(() => app.texts().some((text) => text.includes("Search results changed, search again.")));
  expect(asked).toBe("");
  expect(await fs.readFile(`${dir}/a.txt`, "utf8")).toBe("needle one\n");
  await removeCopy(dir);
});

test("replace all replaces a match that only an open file's unsaved text has", async () => {
  const dir = await copyFixture("search-replace-unsaved-only");
  await fs.writeFile(`${dir}/a.txt`, "keep this\n");
  await fs.writeFile(`${dir}/b.txt`, "needle b\n");
  const git = fakeGit(dir, { "rev-parse --show-prefix": NOT_REPO });
  const app = await start(dir, git.run);
  // a.txt is open, and its match exists only in the unsaved edit.
  await app.press("text:a.txt");
  await app.waitFor("id:code-editor");
  await app.keyboard.press("mod+shift+e");
  await app.waitFor("label:Stop editing");
  await app.keyboard.press("mod+down");
  await app.type("id:code-editor", "needle added\n");
  await openSearch(app);
  await app.press("id:search-toggle-fuzzy");
  await app.type("id:search-files-input", "needle");
  await app.waitFor("id:search-result:b.txt:0");
  await app.keyboard.press("mod+shift+h");
  await app.waitFor("id:search-replace-input");
  await app.type("id:search-replace-input", "thread");
  await app.waitFor("id:search-replace-preview:b.txt:0:0");
  let asked = "";
  app.onDialog((dialog) => {
    asked = dialog.message ?? "";
    return "Replace";
  });
  await app.press("id:search-replace-all");
  await untilFile(`${dir}/b.txt`, "thread b\n");
  await app.waitUntil(() => (app.value("id:code-editor") ?? "").includes("thread added"));
  expect(asked).toContain("Replace 2 matches in 2 files?");
  // The open file's edit stays unsaved; the other file is written.
  expect(await fs.readFile(`${dir}/a.txt`, "utf8")).toBe("keep this\n");
  await removeCopy(dir);
});
