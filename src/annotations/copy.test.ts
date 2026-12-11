import { expect, test } from "nsh/test";
import type { FolderAnnotations } from "./folder";
import { type Annotation, type Status, createAnnotation } from "./model";
import { copyForAgent } from "./copy";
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
