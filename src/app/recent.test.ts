import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { navigationFor, prepareFolderNavigation } from "./recent";
import { JUMP_LINES, pushLocation, scrolled, setLocationLine, stepHistory, touchRecent } from "./recent";
import { removeCopy, WORK, test, waitFor, expectStays } from "../testing/testing";

const A = { file: "/a", line: 0 };
const B = { file: "/b", line: 10 };
const C = { file: "/c", line: 20 };

/** The navigation store written under `data`; `null` while there is none to read. */
async function storedNavigation(data: string) {
  const file = (await fs.readdir(data)).find((name) => name.startsWith("nav-"));
  if (!file) return null;
  try {
    return JSON.parse(await fs.readFile(path.join(data, file), "utf8"));
  } catch {
    return null;
  }
}

test("recent files are in most-recently-used order, each once, with a limit", () => {
  expect(touchRecent([], "/a")).toEqual(["/a"]);
  expect(touchRecent(["/a", "/b"], "/c")).toEqual(["/c", "/a", "/b"]);
  // Used again: it comes first, not twice.
  expect(touchRecent(["/a", "/b", "/c"], "/b")).toEqual(["/b", "/a", "/c"]);
  expect(touchRecent(["/a", "/b", "/c"], "/d", 2)).toEqual(["/d", "/a"]);
});

test("going to a place drops what was ahead; the place already current adds nothing", () => {
  let history = [A];
  let index = 0;
  const first = pushLocation(history, index, B);
  expect(first).toEqual({ history: [A, B], index: 1 });
  history = first.history;
  index = first.index;
  expect(pushLocation(history, index, B)).toEqual({ history: [A, B], index: 1 });
  const third = pushLocation(history, index, C);
  expect(third).toEqual({ history: [A, B, C], index: 2 });
  // Going back, then somewhere else: the forward places are gone.
  expect(pushLocation(third.history, 1, { file: "/d", line: 0 })).toEqual({
    history: [A, B, { file: "/d", line: 0 }],
    index: 2,
  });
});

test("the history keeps its last places only", () => {
  const history = [A, B, C];
  expect(pushLocation(history, 2, { file: "/d", line: 0 }, 3)).toEqual({
    history: [B, C, { file: "/d", line: 0 }],
    index: 2,
  });
});

test("a short scroll moves the current line; a jump of 20 or more lines is a history step", () => {
  const history = [A, B];
  expect(scrolled(history, 1, "/b", B.line + JUMP_LINES - 1)).toEqual({
    history: [A, { file: "/b", line: B.line + JUMP_LINES - 1 }],
    index: 1,
  });
  expect(scrolled(history, 1, "/b", B.line + JUMP_LINES)).toEqual({
    history: [A, B, { file: "/b", line: B.line + JUMP_LINES }],
    index: 2,
  });
  // Scrolling another file (a view not yet in the history) changes nothing.
  expect(scrolled(history, 1, "/z", 5)).toEqual({ history, index: 1 });
});

test("a line is set on the current place only, and stepping stops at the ends", () => {
  expect(setLocationLine([A, B], 1, "/b", 11)).toEqual([A, { file: "/b", line: 11 }]);
  expect(setLocationLine([A, B], 1, "/a", 11)).toEqual([A, B]);
  expect(stepHistory([A, B, C], 1, -1)).toEqual({ location: A, index: 0 });
  expect(stepHistory([A, B, C], 1, 1)).toEqual({ location: C, index: 2 });
  expect(stepHistory([A, B, C], 0, -1)).toBe(null);
  expect(stepHistory([A, B, C], 2, 1)).toBe(null);
});


test("rapid navigation writes leave the newest recent files and history on disk", async () => {
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const root = path.join(WORK, `nav-writes-${stamp}`);
  const data = path.join(WORK, `nav-writes-data-${stamp}`);
  await fs.mkdir(root, { recursive: true });
  await fs.mkdir(data, { recursive: true });
  for (const name of ["a.txt", "b.txt", "c.txt"]) await fs.writeFile(path.join(root, name), name);

  const memory = await prepareFolderNavigation(root, data);
  const a = path.join(root, "a.txt");
  const b = path.join(root, "b.txt");
  const c = path.join(root, "c.txt");
  // Every visit starts a write, with no waiting between them.
  memory.visit(a, 0);
  memory.visit(b, 0);
  memory.visit(c, 0);
  memory.visit(a, 3);
  memory.visit(b, 9);
  memory.dispose();
  // The writes go on in the background: the last one holds all five visits.
  let stored = await storedNavigation(data);
  await waitFor(async () => (stored = await storedNavigation(data))?.history.length === 5, { what: "the last write" });
  expect(stored.recent).toEqual(["b.txt", "a.txt", "c.txt"]);
  expect(stored.history.map((h: { file: string }) => h.file)).toEqual(["a.txt", "b.txt", "c.txt", "a.txt", "b.txt"]);
  expect(stored.history[stored.index]).toEqual({ file: "b.txt", line: 9 });

  await removeCopy(root);
  await removeCopy(data);
});

test("a view that leaves before the store is read leaves the stored lists in place", async () => {
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const root = path.join(WORK, `nav-early-${stamp}`);
  const data = path.join(WORK, `nav-early-data-${stamp}`);
  await fs.mkdir(root, { recursive: true });
  await fs.mkdir(data, { recursive: true });
  for (const name of ["a.txt", "b.txt"]) await fs.writeFile(path.join(root, name), name);
  // A folder shown before: its recent files and history are in the store.
  const before = await prepareFolderNavigation(root, data);
  before.visit(path.join(root, "a.txt"), 3);
  before.visit(path.join(root, "b.txt"), 7);
  before.dispose();
  await waitFor(async () => (await storedNavigation(data))?.history.length === 2, { what: "the visits' write" });

  const file = (await fs.readdir(data)).find((name) => name.startsWith("nav-"))!;
  const stored = await fs.readFile(path.join(data, file), "utf8");
  // A view opens and leaves again at once, as a quick switch does: its save
  // runs before the read that would bring the stored lists in.
  const memory = navigationFor(root, data);
  memory.save();
  memory.dispose();
  await expectStays(async () => (await fs.readFile(path.join(data, file), "utf8")) === stored, { what: "the stored lists" });

  await removeCopy(root);
  await removeCopy(data);
});
