import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import type { Git } from "../diff/git";
import { FileIndex, parseGitFiles, parseQuickQuery, walkFiles } from "./fileIndex";
import { arrange } from "../files/tree";
import { removeCopy, WORK, test } from "../testing/testing";

async function tempDir(name: string): Promise<string> {
  const dir = path.join(WORK, `${name}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

test("the walk skips build folders and dot-folders, but keeps dot-files", async () => {
  const dir = await tempDir("quick-walk");
  for (const folder of ["src", "docs", "node_modules", "target", "dist", "build", ".git", ".github"]) {
    await fs.mkdir(path.join(dir, folder), { recursive: true });
    await fs.writeFile(path.join(dir, folder, "file.txt"), folder);
  }
  await fs.writeFile(path.join(dir, "README.md"), "read me");
  await fs.writeFile(path.join(dir, ".gitignore"), "ignored\n");
  const files = await walkFiles(dir);
  expect([...files].sort()).toEqual([".gitignore", "README.md", "docs/file.txt", "src/file.txt"]);
  await removeCopy(dir);
});

test("the walk stops at its limit", async () => {
  const dir = await tempDir("quick-limit");
  for (let i = 0; i < 5; i++) await fs.writeFile(path.join(dir, `f${i}.txt`), String(i));
  expect((await walkFiles(dir, 3)).length).toBe(3);
  await removeCopy(dir);
});

test("git's NUL-separated output is read as relative paths", async () => {
  expect(await parseGitFiles("a.ts\0src/b.ts\0")).toEqual(["a.ts", "src/b.ts"]);
  expect(await parseGitFiles("a.ts\r\nsrc/b.ts\n")).toEqual(["a.ts", "src/b.ts"]);
  expect(await parseGitFiles("")).toEqual([]);
});

test("path:line is parsed, and a colon without a number stays a path", () => {
  expect(parseQuickQuery("app.ts:42")).toEqual({ text: "app.ts", line: 41 });
  expect(parseQuickQuery("src/app.ts:1")).toEqual({ text: "src/app.ts", line: 0 });
  expect(parseQuickQuery("app.ts:0")).toEqual({ text: "app.ts", line: 0 });
  expect(parseQuickQuery("app.ts")).toEqual({ text: "app.ts", line: null });
  expect(parseQuickQuery("app.ts:main")).toEqual({ text: "app.ts:main", line: null });
  expect(parseQuickQuery(":42")).toEqual({ text: ":42", line: null });
});

test("the file list is read lazily from git, and a tree listing refreshes it", async () => {
  let files = "a.ts\0src/b.ts\0";
  const calls: string[][] = [];
  const git: Git = async (args) => {
    calls.push([...args]);
    return { code: 0, stdout: files, stderr: "" };
  };
  const index = new FileIndex("/repo", git);
  expect(calls).toEqual([]);
  await index.ensureLoaded();
  expect(calls).toEqual([["ls-files", "-co", "--exclude-standard", "-z"]]);
  expect(index.files()).toEqual(["a.ts", "src/b.ts"]);

  // The tree saw a directory change: git is read again, with its own answer.
  files = "a.ts\0src/c.ts\0";
  index.syncListing(
    "/repo",
    arrange("/repo", [
      { name: "a.ts", isDirectory: () => false },
      { name: "src", isDirectory: () => true },
    ]),
  );
  await index.refresh();
  expect(index.files()).toEqual(["a.ts", "src/c.ts"]);
  expect(calls.length).toBeGreaterThanOrEqual(2);
});

test("without git, the walk's list is changed in place by tree listings", async () => {
  const dir = await tempDir("quick-index");
  await fs.mkdir(path.join(dir, "src"));
  await fs.writeFile(path.join(dir, "a.ts"), "a");
  await fs.writeFile(path.join(dir, "src/b.ts"), "b");
  const index = new FileIndex(dir, async () => ({ code: 128, stdout: "", stderr: "not a repo" }));
  await index.ensureLoaded();
  expect([...index.files()].sort()).toEqual(["a.ts", "src/b.ts"]);

  // a.ts is gone, c.ts appeared, and the src directory is still there.
  await fs.unlink(path.join(dir, "a.ts"));
  await fs.writeFile(path.join(dir, "c.ts"), "c");
  index.syncListing(
    dir,
    arrange(dir, [
      { name: "c.ts", isDirectory: () => false },
      { name: "src", isDirectory: () => true },
    ]),
  );
  expect([...index.files()].sort()).toEqual(["c.ts", "src/b.ts"]);

  // The src listing brings a new file; removing the directory drops its files.
  index.syncListing(
    path.join(dir, "src"),
    arrange(path.join(dir, "src"), [
      { name: "d.ts", isDirectory: () => false },
      { name: "b.ts", isDirectory: () => false },
    ]),
  );
  expect([...index.files()].sort()).toEqual(["c.ts", "src/b.ts", "src/d.ts"]);
  index.syncListing(dir, arrange(dir, [{ name: "c.ts", isDirectory: () => false }]));
  expect(index.files()).toEqual(["c.ts"]);
  await removeCopy(dir);
});
