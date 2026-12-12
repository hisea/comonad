import { expect } from "nsh/test";
import { mergeAnnotations } from "./merge";
import { type Annotation, createAnnotation } from "./model";
import { test } from "../testing/testing";

const TEXT = "a\nb\nc\nd\n";
const note = (id: string, line: number): Annotation =>
  createAnnotation({
    path: "x.txt",
    text: TEXT,
    range: { start: { line, column: 0 }, end: { line, column: 1 } },
    content: { kind: "comment", text: `on ${line}` },
    id,
    now: new Date(0),
  });
const ids = (list: readonly Annotation[]) => list.map((a) => a.id);

test("with no change in the store, the app's list is kept as it is", () => {
  const base = [note("a", 0), note("b", 1)];
  const local = [base[0], { ...base[1], status: "sent" as const }, note("c", 2)];
  expect(mergeAnnotations(base, local, base)).toBe(local);
});

test("what the store changed comes in; what the app changed stays", () => {
  const base = [note("a", 0), note("b", 1), note("c", 2)];
  // The agent marked "a" handled with a reply; the app moved "a" and deleted "c".
  const stored = [{ ...base[0], status: "resolved" as const, reply: "Done." }, base[1], base[2]];
  const moved = { ...base[0], range: { start: { line: 5, column: 0 }, end: { line: 5, column: 1 } } };
  const local = [moved, base[1]];
  const merged = mergeAnnotations(base, local, stored);
  expect(ids(merged)).toEqual(["a", "b"]);
  expect(merged[0]).toEqual({ ...moved, status: "resolved", reply: "Done." });
  expect(merged[1]).toBe(base[1]);
});

test("a field both changed keeps the app's value", () => {
  const base = [note("a", 0)];
  const stored = [{ ...base[0], status: "resolved" as const, reply: "Done." }];
  const local = [{ ...base[0], status: "pending" as const, text: "edited" }];
  // "pending" equals the base's, so the store's status wins; the text is the app's.
  expect(mergeAnnotations(base, local, stored)[0]).toEqual({ ...base[0], status: "resolved", reply: "Done.", text: "edited" });
  const local2 = [{ ...base[0], status: "sent" as const }];
  expect(mergeAnnotations(base, local2, stored)[0]).toEqual({ ...base[0], status: "sent", reply: "Done." });
});

test("a field removed in the store is removed; one the app removed stays removed", () => {
  const base = [{ ...note("a", 0), status: "resolved" as const, reply: "Done." }];
  // The agent reopened it: no reply.
  const { reply: _, ...reopened } = base[0];
  const merged = mergeAnnotations(base, base, [{ ...reopened, status: "pending" }]);
  expect("reply" in merged[0]).toBe(false);
  expect(merged[0].status).toBe("pending");
});

test("new ones on either side are kept; deleted ones go unless the app changed them", () => {
  const base = [note("a", 0), note("b", 1)];
  const stored = [note("s", 3)]; // "a" and "b" deleted from the store, "s" added
  const local = [base[0], { ...base[1], text: "changed" }, note("l", 2)];
  expect(ids(mergeAnnotations(base, local, stored))).toEqual(["s", "b", "l"]);
});
