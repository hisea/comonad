import { expect } from "nsh/test";
import {
  locationsFromArgs,
  parseTarget,
  resolved,
  targetFromUrl,
  targetsFromArgs,
} from "./location";
import { folderForFile, resolveTarget } from "./target";
import { openFiles, openLaunch, openLink, openTargets, type OpenHost, type OpenWindow } from "./windows";
import { test } from "../testing/testing";

const fakeStat = (paths: Record<string, "file" | "dir">) => async (p: string) => {
  const kind = paths[p];
  if (!kind) throw Object.assign(new Error(`ENOENT: ${p}`), { code: "ENOENT" });
  return { isDirectory: kind === "dir", isFile: kind === "file" };
};

const roots: Record<string, string | null> = {
  "/repo/src": "/repo",
  "/repo/docs": "/repo",
  "/other": "/other",
};
const fakeRoot = async (folder: string) => roots[folder] ?? null;

/** A host that records what opening asks of it. */
function fakeHost(windows: OpenWindow[] = []): OpenHost & {
  created: { folder: string; file: string | null; line: number; column: number }[];
  notices: string[];
  opened: string[];
  focused: string[];
} {
  const created: { folder: string; file: string | null; line: number; column: number }[] = [];
  const notices: string[] = [];
  const opened: string[] = [];
  const focused: string[] = [];
  // The windows `create` opens are visible to the requests after them.
  const all = [...windows];
  return {
    created,
    notices,
    opened,
    focused,
    windows: () => all,
    create(target) {
      created.push(target);
      all.push({
        folder: () => target.folder,
        open: (t) => opened.push(t.file ?? t.folder),
        focus: () => focused.push(target.folder),
      });
    },
    notice: (message) => notices.push(message),
  };
}

function windowFor(folder: string, opened: string[], focused: string[]): OpenWindow {
  return {
    folder: () => folder,
    open: (t) => opened.push(t.file ?? t.folder),
    focus: () => focused.push(folder),
  };
}

test("parseTarget reads a path, a line and a column, 1-based on input", () => {
  expect(parseTarget("/repo/src/a.rs")).toEqual({ path: "/repo/src/a.rs", line: 0, column: 0 });
  expect(parseTarget("/repo/src/a.rs:12")).toEqual({ path: "/repo/src/a.rs", line: 11, column: 0, explicit: true });
  expect(parseTarget("/repo/src/a.rs:12:3")).toEqual({ path: "/repo/src/a.rs", line: 11, column: 2, explicit: true });
  // A Windows drive letter's colon stays part of the path.
  expect(parseTarget("C:\\repo\\a.rs:4:5")).toEqual({ path: "C:\\repo\\a.rs", line: 3, column: 4, explicit: true });
  // A folder keeps its name.
  expect(parseTarget("/repo")).toEqual({ path: "/repo", line: 0, column: 0 });
});

test("parseTarget refuses an empty or path-less target", () => {
  expect(parseTarget("")).toBe(null);
  expect(parseTarget(":12")).toBe(null);
  expect(parseTarget(":12:3")).toBe(null);
});

test("parseTarget treats a line 0 as the first line", () => {
  expect(parseTarget("/a.rs:0:0")).toEqual({ path: "/a.rs", line: 0, column: 0, explicit: true });
});

test("resolved makes a relative target absolute against the start directory", () => {
  expect(resolved({ path: "src/a.rs", line: 11, column: 2 }, "/work/repo")).toEqual({
    path: "/work/repo/src/a.rs",
    line: 11,
    column: 2,
  });
  expect(resolved({ path: "/repo/a.rs", line: 0, column: 0 }, "/work/repo").path).toBe("/repo/a.rs");
});

test("targetsFromArgs skips flags and their values, as the development host passes them", () => {
  expect(targetsFromArgs(["src/a.rs"])).toEqual(["src/a.rs"]);
  expect(targetsFromArgs(["--name", "Comonad", "-ApplePersistenceIgnoreState", "YES"])).toEqual([]);
  expect(targetsFromArgs(["--name=Comonad", "src/a.rs:3:4"])).toEqual(["src/a.rs:3:4"]);
  expect(targetsFromArgs(["--verbose", "--", "src/a.rs"])).toEqual(["src/a.rs"]);
});

test("locationsFromArgs resolves a later launch's relative path against its working directory", () => {
  expect(locationsFromArgs(["src/main.rs:12:3"], "/work/repo")).toEqual([
    { path: "/work/repo/src/main.rs", line: 11, column: 2, explicit: true },
  ]);
  expect(locationsFromArgs(["../notes.md"], "/work/repo")).toEqual([
    { path: "/work/notes.md", line: 0, column: 0 },
  ]);
});

test("targetFromUrl reads the target of a comonad://open link", () => {
  expect(targetFromUrl("comonad://open?target=%2Frepo%2Fsrc%2Fa.rs%3A12%3A3")).toBe("/repo/src/a.rs:12:3");
  expect(targetFromUrl("comonad://open?target=/repo/a%20b.rs")).toBe("/repo/a b.rs");
  expect(targetFromUrl("comonad://other?target=/repo/a.rs")).toBe(null);
  expect(targetFromUrl("https://example.com/?target=/repo/a.rs")).toBe(null);
  expect(targetFromUrl("comonad://open")).toBe(null);
  expect(targetFromUrl("not a url")).toBe(null);
});

test("folderForFile chooses the repository root, or the parent outside one", () => {
  expect(folderForFile("/repo/src/a.rs", "/repo")).toBe("/repo");
  expect(folderForFile("/repo/README.md", "/repo")).toBe("/repo");
  expect(folderForFile("/tmp/notes.md", null)).toBe("/tmp");
});

test("resolveTarget gives a folder for a directory and the repository root for a file", async () => {
  const stat = fakeStat({ "/repo": "dir", "/repo/src/a.rs": "file" });
  expect(await resolveTarget({ path: "/repo", line: 0, column: 0 }, { stat, gitRoot: fakeRoot })).toEqual({
    folder: "/repo",
    file: null,
    line: 0,
    column: 0,
  });
  expect(await resolveTarget({ path: "/repo/src/a.rs", line: 11, column: 2, explicit: true }, { stat, gitRoot: fakeRoot })).toEqual({
    folder: "/repo",
    file: "/repo/src/a.rs",
    line: 11,
    column: 2,
    explicit: true,
  });
});

test("resolveTarget gives the parent folder for a file outside a repository", async () => {
  const stat = fakeStat({ "/tmp/notes.md": "file" });
  expect(await resolveTarget({ path: "/tmp/notes.md", line: 0, column: 0 }, { stat, gitRoot: fakeRoot })).toEqual({
    folder: "/tmp",
    file: "/tmp/notes.md",
    line: 0,
    column: 0,
  });
});

test("resolveTarget refuses a path", async () => {
  const stat = fakeStat({});
  expect(await resolveTarget({ path: "/nope", line: 0, column: 0 }, { stat, gitRoot: fakeRoot })).toBe(null);
});

test("resolveTarget accepts a file with no mode read bits when the read succeeds", async () => {
  const stat = async () => ({ isDirectory: false, isFile: true, mode: 0o200 });
  expect(
    await resolveTarget(
      { path: "/repo/secret", line: 0, column: 0 },
      { stat, readable: async () => true, gitRoot: fakeRoot },
    ),
  ).toEqual({ folder: "/repo", file: "/repo/secret", line: 0, column: 0 });
});

test("resolveTarget accepts a directory with no mode read bits when the listing succeeds", async () => {
  const stat = async () => ({ isDirectory: true, isFile: false, mode: 0o111 });
  expect(
    await resolveTarget(
      { path: "/repo/locked", line: 0, column: 0 },
      { stat, readable: async () => true, gitRoot: fakeRoot },
    ),
  ).toEqual({ folder: "/repo/locked", file: null, line: 0, column: 0 });
});

test("resolveTarget refuses a path the current user cannot read, whatever its mode bits", async () => {
  const stat = fakeStat({ "/repo/a.rs": "file", "/repo/private": "dir" });
  const unreadable = async () => false;
  expect(await resolveTarget({ path: "/repo/a.rs", line: 0, column: 0 }, { stat, readable: unreadable, gitRoot: fakeRoot })).toBe(null);
  expect(await resolveTarget({ path: "/repo/private", line: 0, column: 0 }, { stat, readable: unreadable, gitRoot: fakeRoot })).toBe(null);
});

test("openFiles opens a file in its repository window, with the file selected", async () => {
  const host = fakeHost();
  await openFiles(["/repo/src/a.rs"], host, { stat: fakeStat({ "/repo/src/a.rs": "file" }), gitRoot: fakeRoot });
  expect(host.created).toEqual([{ folder: "/repo", file: "/repo/src/a.rs", line: 0, column: 0 }]);
  expect(host.notices).toEqual([]);
});

test("openFiles opens a file outside a repository in a window of its parent folder", async () => {
  const host = fakeHost();
  await openFiles(["/tmp/notes.md"], host, { stat: fakeStat({ "/tmp/notes.md": "file" }), gitRoot: fakeRoot });
  expect(host.created).toEqual([{ folder: "/tmp", file: "/tmp/notes.md", line: 0, column: 0 }]);
});

test("openFiles says quietly that a missing path cannot be opened", async () => {
  const host = fakeHost();
  await openFiles(["/missing.md"], host, { stat: fakeStat({}), gitRoot: fakeRoot });
  expect(host.created).toEqual([]);
  expect(host.notices).toEqual(["Cannot open /missing.md"]);
});

test("openFiles opens one window per folder for files in two repositories", async () => {
  const host = fakeHost();
  await openFiles(["/repo/src/a.rs", "/other/b.ts"], host, {
    stat: fakeStat({ "/repo/src/a.rs": "file", "/other/b.ts": "file" }),
    gitRoot: fakeRoot,
  });
  expect(host.created).toEqual([
    { folder: "/repo", file: "/repo/src/a.rs", line: 0, column: 0 },
    { folder: "/other", file: "/other/b.ts", line: 0, column: 0 },
  ]);
});

test("openFiles reuses a window already showing the folder, and brings it forward", async () => {
  const opened: string[] = [];
  const focused: string[] = [];
  const host = fakeHost([windowFor("/repo", opened, focused)]);
  await openFiles(["/repo/docs/notes.txt"], host, {
    stat: fakeStat({ "/repo/docs/notes.txt": "file" }),
    gitRoot: fakeRoot,
  });
  expect(host.created).toEqual([]);
  expect(opened).toEqual(["/repo/docs/notes.txt"]);
  expect(focused).toEqual(["/repo"]);
});

test("openTargets shows the last of several files of one folder in its one window", async () => {
  const host = fakeHost();
  await openTargets(
    [
      { path: "/repo/src/a.rs", line: 1, column: 0 },
      { path: "/repo/docs/notes.txt", line: 4, column: 0 },
    ],
    host,
    {
      stat: fakeStat({ "/repo/src/a.rs": "file", "/repo/docs/notes.txt": "file" }),
      gitRoot: fakeRoot,
    },
  );
  expect(host.created).toEqual([{ folder: "/repo", file: "/repo/docs/notes.txt", line: 4, column: 0 }]);
  expect(host.opened).toEqual([]);
  expect(host.focused).toEqual([]);
});

test("openLaunch opens path:line:column from a later launch, relative to its cwd", async () => {
  const host = fakeHost();
  await openLaunch({ args: ["src/main.rs:12:3"], cwd: "/repo" }, host, {
    stat: fakeStat({ "/repo/src/main.rs": "file" }),
    gitRoot: fakeRoot,
  });
  expect(host.created).toEqual([{ folder: "/repo", file: "/repo/src/main.rs", line: 11, column: 2, explicit: true }]);
});

test("openLaunch opens a folder named on the command line, and ignores flags", async () => {
  const host = fakeHost();
  await openLaunch({ args: ["--verbose", "docs"], cwd: "/repo" }, host, {
    stat: fakeStat({ "/repo/docs": "dir" }),
    gitRoot: fakeRoot,
  });
  expect(host.created).toEqual([{ folder: "/repo/docs", file: null, line: 0, column: 0 }]);
});

test("openLink opens the target of a comonad://open link", async () => {
  const host = fakeHost();
  await openLink("comonad://open?target=%2Frepo%2Fsrc%2Fa.rs%3A3%3A2", host, {
    stat: fakeStat({ "/repo/src/a.rs": "file" }),
    gitRoot: fakeRoot,
  });
  expect(host.created).toEqual([{ folder: "/repo", file: "/repo/src/a.rs", line: 2, column: 1, explicit: true }]);
  await openLink("comonad://open?target=/missing", host, { stat: fakeStat({}), gitRoot: fakeRoot });
  expect(host.notices).toEqual(["Cannot open /missing"]);
});
