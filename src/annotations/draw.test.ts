import { expect } from "nsh/test";
import {
  agentReply,
  annotationBlocks,
  annotationDecorations,
  annotationsAt,
  COLORS,
  DRAFT,
  HEIGHTS,
  insertionAsChip,
  insertionPoint,
} from "./draw";
import {
  type Annotation,
  type Insertion,
  type Range,
  type Status,
  createAnnotation,
  FILTERS,
  shownBy,
  STATUSES,
} from "./model";
import { test } from "../testing/testing";

const TEXT = "fn main() {\n    let x = 1;\n\n    run(x);\n}\n";
const LINES = TEXT.split("\n");

const r = (l1: number, c1: number, l2: number, c2: number): Range => ({
  start: { line: l1, column: c1 },
  end: { line: l2, column: c2 },
});

function make(range: Range, content: Parameters<typeof createAnnotation>[0]["content"], id = "a"): Annotation {
  return createAnnotation({ path: "main.rs", text: TEXT, range, content, id });
}

test("insertionPoint: after a selection, or after the caret's line as new lines", () => {
  // Inside a line: right after the selection.
  expect(insertionPoint(LINES, r(1, 8, 1, 9))).toEqual({ at: { line: 1, column: 9 }, prefix: "" });
  // Backwards: the same.
  expect(insertionPoint(LINES, r(1, 9, 1, 8))).toEqual({ at: { line: 1, column: 9 }, prefix: "" });
  // A caret: after its line.
  expect(insertionPoint(LINES, r(1, 3, 1, 3))).toEqual({ at: { line: 1, column: 14 }, prefix: "\n" });
  // Whole lines, ending at the next line's start: after the last of them.
  expect(insertionPoint(LINES, r(0, 0, 2, 0))).toEqual({ at: { line: 1, column: 14 }, prefix: "\n" });
});

test("a comment is a highlight with gutter and ruler marks, and a block under its last line", () => {
  const a = make(r(0, 0, 1, 14), { kind: "comment", text: "two\nlines" });
  const [d] = annotationDecorations([a], LINES, null);
  // Whole lines are shown by their rows' tint; a part of a line in the text too.
  expect(d.lineClass).toBe(COLORS.comment.row);
  expect(d.class).toBe(undefined);
  expect(annotationDecorations([make(r(0, 4, 0, 8), { kind: "comment", text: "x" })], LINES, null)[0].class).toBe(COLORS.comment.range);
  expect(d.gutter?.class).toBe(COLORS.comment.mark);
  expect(d.overviewRuler?.class).toBe(COLORS.comment.mark);
  expect(annotationBlocks([a], new Set(), null, null)).toEqual([{ id: "a", line: 1, height: HEIGHTS.card("two\nlines") }]);
  // A range that ends at a line's start stands under the line before.
  const whole = make(r(0, 0, 2, 0), { kind: "comment", text: "x" });
  expect(annotationBlocks([whole], new Set(), null, null)[0].line).toBe(1);
});

test("a deletion is struck through in red; its block shows when it has a note or is open", () => {
  const a = make(r(1, 4, 1, 14), { kind: "deletion" });
  const [d] = annotationDecorations([a], LINES, null);
  expect(d.class).toContain("line-through");
  expect(d.gutter?.class).toBe(COLORS.deletion.mark);
  expect(annotationBlocks([a], new Set(), null, null)).toEqual([]);
  expect(annotationBlocks([a], new Set(["a"]), null, null)).toHaveLength(1);
  const noted = make(r(1, 4, 1, 14), { kind: "deletion", note: "unused" });
  expect(annotationBlocks([noted], new Set(), null, null)).toHaveLength(1);
});

test("a one-line insertion in a line is a chip on the character before it", () => {
  const a = make(r(1, 13, 1, 13), { kind: "insertion", text: "0" }) as Insertion;
  expect(insertionAsChip(a)).toBe(true);
  const ds = annotationDecorations([a], LINES, null);
  expect(ds).toHaveLength(2);
  expect(ds[0].gutter?.class).toBe(COLORS.insertion.mark);
  expect(ds[1]).toEqual({ range: r(1, 12, 1, 13), label: "10", labelClass: COLORS.insertion.chip });
  expect(annotationBlocks([a], new Set(), null, null)).toEqual([]);
});

test("new lines, several lines, or a place at a line's start are a block under the line", () => {
  const after = make(r(1, 14, 1, 14), { kind: "insertion", text: "\n    log(x);" }) as Insertion;
  const several = make(r(1, 9, 1, 9), { kind: "insertion", text: "1 +\n 2" }, "b") as Insertion;
  const empty = make(r(2, 0, 2, 0), { kind: "insertion", text: "// gap" }, "c") as Insertion;
  for (const a of [after, several, empty]) expect(insertionAsChip(a)).toBe(false);
  expect(annotationDecorations([after, several, empty], LINES, null).every((d) => !d.label)).toBe(true);
  expect(annotationBlocks([after, several, empty], new Set(), null, null)).toEqual([
    { id: "a", line: 1, height: HEIGHTS.lines("    log(x);") },
    { id: "b", line: 1, height: HEIGHTS.lines("1 +\n 2") },
    { id: "c", line: 2, height: HEIGHTS.lines("// gap") },
  ]);
});

test("the draft is a highlighted range with a form under it; an edited annotation's block is a form", () => {
  const a = make(r(0, 0, 0, 2), { kind: "comment", text: "x" });
  const ds = annotationDecorations([], LINES, r(1, 9, 1, 4));
  expect(ds).toEqual([
    { range: r(1, 4, 1, 9), class: COLORS.draft.range, gutter: { class: COLORS.draft.mark }, overviewRuler: { class: COLORS.draft.mark } },
  ]);
  expect(annotationBlocks([a], new Set(), "a", { kind: "comment", range: r(3, 0, 3, 3) })).toEqual([
    { id: "a", line: 0, height: HEIGHTS.form("comment") },
    { id: DRAFT, line: 3, height: HEIGHTS.form("comment") },
  ]);
});

test("annotationsAt: the annotations a caret touches, ends included", () => {
  const a = make(r(1, 4, 1, 7), { kind: "deletion" }, "a");
  const b = make(r(3, 4, 3, 4), { kind: "insertion", text: "!" }, "b");
  expect(annotationsAt([a, b], { line: 1, column: 4 }).map((x) => x.id)).toEqual(["a"]);
  expect(annotationsAt([a, b], { line: 1, column: 7 }).map((x) => x.id)).toEqual(["a"]);
  expect(annotationsAt([a, b], { line: 1, column: 8 })).toEqual([]);
  expect(annotationsAt([a, b], { line: 3, column: 4 }).map((x) => x.id)).toEqual(["b"]);
});

test("a sent annotation is drawn in calmer colors, a handled one muted", () => {
  const comment = make(r(1, 4, 1, 9), { kind: "comment", text: "x" }, "c");
  const chip = make(r(1, 9, 1, 9), { kind: "insertion", text: " mut" }, "i");
  const sent = annotationDecorations([{ ...comment, status: "sent" }, { ...chip, status: "sent" }], LINES, null);
  expect(sent[0].lineClass ?? sent[0].class).toBeDefined();
  expect(sent[0].gutter?.class).toBe(COLORS.sent.comment.mark);
  expect(sent[2].labelClass).toBe(COLORS.sent.insertion.chip);
  expect(COLORS.sent.comment.range).not.toBe(COLORS.comment.range);
  const handled = annotationDecorations([{ ...comment, status: "resolved" }, { ...chip, status: "resolved" }], LINES, null);
  expect(handled[0].class).toBe(COLORS.handled.comment.range);
  expect(handled[0].gutter?.class).toBe(COLORS.handled.comment.mark);
  expect(handled[2].labelClass).toBe(COLORS.handled.insertion.chip);
  expect(COLORS.handled.comment.range).not.toBe(COLORS.sent.comment.range);
});

test("a handled annotation with the agent's reply has a block, taller by the reply", () => {
  const deletion = make(r(1, 4, 1, 9), { kind: "deletion" }, "d");
  const chip = make(r(1, 9, 1, 9), { kind: "insertion", text: " mut" }, "i");
  const reply = "Removed it.";
  // Without a reply, neither has a block of its own.
  expect(annotationBlocks([{ ...deletion, status: "resolved" }, { ...chip, status: "resolved" }], new Set(), null, null)).toEqual([]);
  const blocks = annotationBlocks(
    [{ ...deletion, status: "resolved", reply }, { ...chip, status: "resolved", reply }],
    new Set(),
    null,
    null,
  );
  expect(blocks).toEqual([
    { id: "d", line: 1, height: HEIGHTS.card("") + HEIGHTS.reply(reply) },
    { id: "i", line: 1, height: HEIGHTS.card(" mut") + HEIGHTS.reply(reply) },
  ]);
  // A reply on one that is not handled (reopened by hand in an old store) is not shown.
  expect(agentReply({ ...deletion, status: "pending", reply })).toBe(null);
  expect(agentReply({ ...deletion, status: "resolved", reply: "  " })).toBe(null);
  expect(agentReply({ ...deletion, status: "resolved", reply })).toBe(reply);
});

test("the filter shows pending (and sent), handled, or all annotations", () => {
  const status = (s: Status) => ({ status: s });
  expect(FILTERS.map((f) => STATUSES.filter((s) => shownBy(f, status(s))))).toEqual([
    ["pending", "sent"],
    ["resolved"],
    ["pending", "sent", "resolved"],
  ]);
});
