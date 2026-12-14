import { expect } from "nsh/test";
import { test } from "../testing/testing";
import { folderDetail, shortenHome, touchFolder } from "./recentFolders";

test("the newest folder is first, listed once, and twenty are kept", () => {
  expect(touchFolder(["/a", "/b", "/c", "/d"], "/c")).toEqual(["/c", "/a", "/b", "/d"]);
  const full = Array.from({ length: 20 }, (_, i) => `/${i}`);
  expect(touchFolder(full, "/new")).toEqual(["/new", ...full.slice(0, 19)]);
});

test("a row says the branch, the repository of a worktree, or the vault", () => {
  const facts = { head: null, gitFile: null, vault: false };
  expect(shortenHome("/Users/someone/Code")).toBe("~/Code");
  expect(folderDetail("/Users/someone/Code/comonad", { ...facts, head: "ref: refs/heads/main\n" })).toBe("main · ~/Code");
  expect(folderDetail("/w/T-1", { ...facts, gitFile: "gitdir: /Users/someone/Code/comonad/.git/worktrees/T-1\n" })).toBe(
    "worktree of comonad",
  );
  expect(folderDetail("/Users/someone/Notes/Research", { ...facts, vault: true })).toBe("vault · ~/Notes");
  expect(folderDetail("/tmp/plain", facts)).toBe("/tmp");
});
