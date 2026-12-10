import { expect, test } from "nsh/test";
import { arrange, READDIR_LIMIT } from "./tree";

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

test("arrange says the list is cut when readdir returned its limit", () => {
  const raw = Array.from({ length: READDIR_LIMIT }, (_, i) => file(`f${i}`));
  expect(arrange("/r", raw).truncated).toBe(true);
  expect(arrange("/r", raw.slice(1)).truncated).toBe(false);
});
