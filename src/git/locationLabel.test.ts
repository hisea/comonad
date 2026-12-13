import { expect } from "nsh/test";
import { test } from "../testing/testing";
import { locationLabel } from "./locationLabel";

const repo = (root: string, mainRoot: string, branch: string | null) => ({ root, mainRoot, branch, short: "abc1234" });
const label = (folder: string, facts: Partial<Parameters<typeof locationLabel>[0]>) =>
  locationLabel({ folder, repo: null, browsing: null, vault: false, ...facts });

test("the location label names the branch, and the folder only when it adds something", () => {
  expect(label("/c/comonad", { repo: repo("/c/comonad", "/c/comonad", "main") })).toEqual({ name: "main", detail: "comonad" });
  expect(label("/c/T-1-fix", { repo: repo("/c/T-1-fix", "/c/T-1-fix", "work/T-1-fix") })).toEqual({ name: "work/T-1-fix", detail: "" });
  expect(label("/c/w/T-1-fix", { repo: repo("/c/w/T-1-fix", "/c/comonad", "work/T-1-fix") })).toEqual({
    name: "work/T-1-fix",
    detail: "comonad · worktree",
  });
  expect(label("/c/comonad", { repo: repo("/c/comonad", "/c/comonad", null) }).name).toBe("detached at abc1234");
});

test("the location label of a browsed branch, a vault and a plain folder", () => {
  expect(label("/c/x", { browsing: { name: "feature/a", short: "abc1234", ahead: 3 } })).toEqual({
    name: "feature/a",
    detail: "read-only · 3 ahead",
  });
  expect(label("/n/Research", { vault: true })).toEqual({ name: "Research", detail: "vault · not a repository" });
  expect(label("/n/plain", {})).toEqual({ name: "plain", detail: "not a repository" });
});
