import { expect, test } from "nsh/test";
import fs from "fs/promises";
import type { FolderAnnotations } from "./folder";
import { folderAnnotations } from "./folder";
import { type Annotation, type Status, createAnnotation } from "./model";
import { copyForAgent } from "./copy";
import { type Scope } from "./scope";
import { saveAnnotations } from "./store";
import { FIXTURE } from "../testing/testing";

const note = (id: string): Annotation =>
  createAnnotation({
    id,
    path: "README.md",
    text: "a\nb\n",
    range: { start: { line: 1, column: 0 }, end: { line: 1, column: 1 } },
    content: { kind: "comment", text: id },
  });

test("copy leaves an annotation made while it refreshes files pending", async () => {
  const before = note("before");
  const during = note("during");
  const list: Annotation[] = [before];
  const statuses = new Map<string, Status>([
    [before.id, "pending"],
    [during.id, "pending"],
  ]);
  const notes = {
    folder: FIXTURE,
    all: () => list.map((a) => ({ ...a, status: statuses.get(a.id)! })),
    stale: () => new Set<string>(),
    anchorFile: (path: string) => {
      // The copy is at this point reading the file, after it chose what to copy.
      if (path === "README.md") list.push(during);
    },
    setStatus: (ids: Iterable<string>, status: Status) => {
      for (const id of ids) statuses.set(id, status);
    },
  } as unknown as FolderAnnotations;

  const copied = await copyForAgent(notes, async (text) => {
    expect(text).toContain("before");
    expect(text).not.toContain("during");
    return "written";
  });
  expect(copied).toEqual({ copied: 1 });
  expect(statuses.get(before.id)).toBe("sent");
  expect(statuses.get(during.id)).toBe("pending");
});

test("copy waits for the new anchoring before it reads stale status", async () => {
  const a = note("a");
  let anchored = false;
  const notes = {
    folder: FIXTURE,
    all: () => [a],
    stale: () => new Set(anchored ? [a.id] : []),
    anchorFile: async () => {
      await new Promise((resolve) => setTimeout(resolve, 1));
      anchored = true;
    },
    setStatus: () => {},
  } as unknown as FolderAnnotations;

  const copied = await copyForAgent(notes, async (text) => {
    expect(text).toContain("no longer in their files");
    return "written";
  });
  expect(copied).toEqual({ copied: 1 });
});

function repoScope(branch: string, commit: string): Scope {
  return {
    state: "ok",
    message: "",
    kind: "repo",
    repo: "/repo/.git",
    folder: "",
    root: "",
    branch,
    detached: false,
    commit,
    short: commit.slice(0, 8),
  };
}

async function until(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !condition(); i++) await new Promise((r) => setTimeout(r, 5));
  expect(condition()).toBe(true);
}

test("copy takes only the shown branch's pending annotations, and names it at the top", async () => {
  const root = `/tmp/comonad-tests/copy-scope-${crypto.randomUUID()}`;
  const folder = `${root}/project`;
  const dir = `${root}/data/annotations`;
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(`${folder}/a.txt`, "a\nb\n");
  const main = { ...repoScope("main", "1".repeat(40)), folder, root: folder };
  const feature = { ...repoScope("feature", "2".repeat(40)), folder, root: folder };
  const onMain: Annotation = createAnnotation({
    id: "main-note",
    path: "a.txt",
    text: "a\nb\n",
    range: { start: { line: 1, column: 0 }, end: { line: 1, column: 1 } },
    content: { kind: "comment", text: "main only" },
  });
  const onFeature: Annotation = createAnnotation({
    id: "feature-note",
    path: "a.txt",
    text: "a\nb\n",
    range: { start: { line: 0, column: 0 }, end: { line: 0, column: 1 } },
    content: { kind: "comment", text: "feature only" },
  });
  await saveAnnotations(dir, main, [onMain]);
  await saveAnnotations(dir, feature, [onFeature]);

  let at = main;
  const notes = folderAnnotations(folder, { dir, resolve: async () => at, pollMs: 0 });
  try {
    await until(() => notes.loaded() && notes.all().length === 1);
    let copied = "";
    await copyForAgent(notes, async (text) => {
      copied = text;
      return "written";
    });
    expect(copied).toContain("Branch `main`, commit `11111111`.");
    expect(copied).toContain("main only");
    expect(copied).not.toContain("feature only");

    at = feature;
    await notes.refreshScope();
    await until(() => notes.loaded() && notes.all().map((a) => a.id).join() === "feature-note");
    await copyForAgent(notes, async (text) => {
      copied = text;
      return "written";
    });
    expect(copied).toContain("Branch `feature`, commit `22222222`.");
    expect(copied).toContain("feature only");
    expect(copied).not.toContain("main only");
  } finally {
    notes.dispose();
  }
});
