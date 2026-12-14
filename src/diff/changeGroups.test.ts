import { expect } from "nsh/test";
import { test } from "../testing/testing";
import type { Change } from "./changes";
import { groupChanges } from "./changeGroups";

const m = (path: string): Change => ({ path, kind: "modified" });

test("changes are grouped by folder, a lone nested file joining its parent, the top files last", () => {
  const groups = groupChanges(
    ["README.md", "ext/native/src/git.rs", "ext/native/src/picker.rs", "src/App.tsx", "src/app/trail.ts", "src/x.ts"].map(m),
  );
  expect(groups.map((g) => [g.folder, g.entries.map((e) => e.name)])).toEqual([
    ["ext/native/src", ["git.rs", "picker.rs"]],
    ["src", ["App.tsx", "x.ts", "app/trail.ts"]],
    ["", ["README.md"]],
  ]);
});

test("a folder of untracked files only follows the ones with tracked changes", () => {
  const groups = groupChanges([{ path: "docs/ranking.png", kind: "untracked" }, ...["src/search/a.ts", "src/search/b.ts"].map(m)]);
  expect(groups.map((g) => g.folder)).toEqual(["src/search", "docs"]);
});
