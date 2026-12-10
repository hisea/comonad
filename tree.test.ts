import { expect, test } from "nsh/test";
import { arrange, listDirectory, READDIR_LIMIT } from "./tree";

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
  expect(asked).toEqual(["/r", READDIR_LIMIT]);
  expect(listing.entries).toEqual([
    { path: "/r/sub", name: "sub", isDirectory: true },
    { path: "/r/f1", name: "f1", isDirectory: false },
    { path: "/r/f2", name: "f2", isDirectory: false },
  ]);
  expect(listing.truncated).toBe(true);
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
