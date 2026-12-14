import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { removeCopy, WORK, test, bestOf, expectWithinBudget } from "../testing/testing";
import { arrange, withoutVaultConfig, finishTree, listDirectory, READDIR_LIMIT, RECENT_MS, RECENT_STAT_LIMIT, recentlyChanged, refreshTree, sameListing } from "./tree";

const file = (name: string) => ({ name, isDirectory: () => false });
const dir = (name: string) => ({ name, isDirectory: () => true });

test("arrange puts folders first, then files, each by name", () => {
  const listing = arrange("/r", [file("b.ts"), dir("src"), file("A.md"), dir("Docs"), file("a.md")]);
  expect(listing.entries.map((e) => e.name)).toEqual(["Docs", "src", "A.md", "a.md", "b.ts"]);
  expect(listing.entries[0]).toEqual({ path: "/r/Docs", name: "Docs", isDirectory: true });
  expect(listing.truncated).toBe(false);
});

test("arrange leaves .git out", () => {
  const listing = arrange("/r", [dir(".git"), file(".gitignore"), dir(".github")]);
  expect(listing.entries.map((e) => e.name)).toEqual([".github", ".gitignore"]);
});

test("only the opened folder's own .obsidian is left out", () => {
  const listing = arrange("/r", [dir(".obsidian"), dir("docs")]);
  expect(withoutVaultConfig("/r", "/r", listing).entries.map((e) => e.name)).toEqual(["docs"]);
  const nested = arrange("/r/docs", [dir(".obsidian"), file("a.md")]);
  expect(withoutVaultConfig("/r", "/r/docs", nested).entries.map((e) => e.name)).toEqual([".obsidian", "a.md"]);
});

test("listDirectory lists what readdir gives, not cut", async () => {
  const listing = await listDirectory("/r", {
    readdir: async () => [file("b"), dir("a")],
    listFirst: async () => {
      throw new Error("not called");
    },
  });
  expect(listing.entries.map((e) => e.name)).toEqual(["a", "b"]);
  expect(listing.truncated).toBe(false);
});

test("listDirectory shows the first entries of a directory readdir refuses as too large", async () => {
  let asked: [string, number] | null = null;
  const listing = await listDirectory("/r", {
    // nsh 0.9.0's readdir on a directory of more than 10,000 entries.
    readdir: async () => {
      throw Object.assign(new Error("directory exceeded the fs.readdir limit"), { code: "ERR_OUT_OF_RANGE" });
    },
    listFirst: async (d, limit) => {
      asked = [d, limit];
      return ["f2", "sub/", ".git/", "f1"];
    },
  });
  expect(asked).toEqual(["/r", READDIR_LIMIT + 1]);
  expect(listing.entries).toEqual([
    { path: "/r/sub", name: "sub", isDirectory: true },
    { path: "/r/f1", name: "f1", isDirectory: false },
    { path: "/r/f2", name: "f2", isDirectory: false },
  ]);
  // Fewer than 10,000 entries (refused for 1 MiB of names): all of them, not cut.
  expect(listing.truncated).toBe(false);
});

test("listDirectory cuts a directory of more than 10,000 entries at 10,000", async () => {
  const listing = await listDirectory("/r", {
    readdir: async () => {
      throw Object.assign(new Error("directory exceeded the fs.readdir limit"), { code: "ERR_OUT_OF_RANGE" });
    },
    listFirst: async (_d, limit) => Array.from({ length: limit }, (_, i) => `f${i}`),
  });
  expect(listing.entries.length).toBe(READDIR_LIMIT);
  expect(listing.truncated).toBe(true);
});

test("listDirectory does not cut a directory of exactly 10,000 entries", async () => {
  const listing = await listDirectory("/r", {
    readdir: async () => {
      throw Object.assign(new Error("directory exceeded the fs.readdir limit"), { code: "ERR_OUT_OF_RANGE" });
    },
    listFirst: async () => Array.from({ length: READDIR_LIMIT }, (_, i) => `f${i}`),
  });
  expect(listing.entries.length).toBe(READDIR_LIMIT);
  expect(listing.truncated).toBe(false);
});

test("listDirectory passes on other errors", async () => {
  const denied = Object.assign(new Error("denied"), { code: "EACCES" });
  await expect(
    listDirectory("/r", {
      readdir: async () => {
        throw denied;
      },
      listFirst: async () => [],
    }),
  ).rejects.toMatchObject({ code: "EACCES" });
});

test("sameListing compares the entries and the cut", () => {
  const a = arrange("/r", [file("a"), dir("d")]);
  expect(sameListing(a, arrange("/r", [dir("d"), file("a")]))).toBe(true);
  expect(sameListing(a, arrange("/r", [file("a"), file("d")]))).toBe(false);
  expect(sameListing(a, arrange("/r", [file("a")]))).toBe(false);
  expect(sameListing(a, arrange("/r", [file("a"), dir("d")], true))).toBe(false);
});

test("recentlyChanged gives the files changed in the last minute", async () => {
  const now = 1_000_000;
  const times: Record<string, number> = { "/r/new": now - 5_000, "/r/old": now - RECENT_MS - 1 };
  const listing = arrange("/r", [file("new"), file("old"), file("gone"), dir("d")]);
  const stat = async (f: string) => {
    if (!(f in times)) throw Object.assign(new Error("missing"), { code: "ENOENT" });
    return { mtimeMs: times[f] };
  };
  expect(Array.from(await recentlyChanged([listing], now, stat))).toEqual(["/r/new"]);
});

test("a 12,000-entry directory lists and polls in under 200 ms, and an idle poll under 50 ms", async () => {
  const dir = path.join(WORK, `tree-bench-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  await fs.mkdir(dir, { recursive: true });
  for (let start = 0; start < 12_000; start += 1_000) {
    await Promise.all(
      Array.from({ length: 1_000 }, (_, i) => fs.writeFile(path.join(dir, `file-${String(start + i).padStart(5, "0")}.ts`), "x")),
    );
  }
  const id = `tree-bench-${Date.now()}`;
  try {
    const poll = () => refreshTree(id, [dir], READDIR_LIMIT, Date.now(), RECENT_MS, RECENT_STAT_LIMIT);
    // Each timed listing starts from a forgotten tree.
    const listed = await bestOf(poll, { within: 200, reset: () => finishTree(id) });
    const first = listed.result;
    expect(first.listings.length).toBe(1);
    expect(first.listings[0].entries.length).toBe(READDIR_LIMIT);
    expect(first.listings[0].truncated).toBe(true);
    expect(first.recent.length).toBe(RECENT_STAT_LIMIT);

    const idled = await bestOf(poll, { within: 50 });
    const idle = idled.result;
    expect(idle.listings.length).toBe(0);
    expect(idle.recentChanged).toBe(false);
    expectWithinBudget("tree: 12,000 entries listed", listed.ms, 200);
    expectWithinBudget("tree: 12,000 entries, idle poll", idled.ms, 50);
  } finally {
    finishTree(id);
    for (let start = 0; start < 12_000; start += 1_000) {
      await Promise.all(
        Array.from({ length: 1_000 }, (_, i) =>
          fs.unlink(path.join(dir, `file-${String(start + i).padStart(5, "0")}.ts`)),
        ),
      );
    }
    await fs.rmdir(dir);
  }
});
