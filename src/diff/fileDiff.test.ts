import { expect } from "nsh/test";
import type { DiffHunk } from "nsh/base";
import { baseBlob, blobSpec, diffContent, MAX_DIFF_BYTES, MAX_DIFF_LINES, nearestHunk, readBlob, textSide, utf8Length } from "./fileDiff";
import type { Git } from "./git";
import { test } from "../testing/testing";

function git(answers: Record<string, { code?: number; stdout?: string }>): Git & { calls: string[] } {
  const calls: string[] = [];
  const run = async (args: readonly string[]) => {
    const key = args.join(" ");
    calls.push(key);
    const a = answers[key] ?? { code: 1 };
    return { code: a.code ?? 0, stdout: a.stdout ?? "", stderr: "" };
  };
  return Object.assign(run, { calls });
}

test("blobSpec names a path relative to the folder, inside it or above it", () => {
  expect(blobSpec("HEAD", "src/a b.rs")).toBe("HEAD:./src/a b.rs");
  expect(blobSpec("c0ffee", "../up.rs")).toBe("c0ffee:../up.rs");
});

test("textSide gives up on text too large or too long to diff", () => {
  expect(textSide("a\nb\n")).toEqual({ kind: "text", text: "a\nb\n" });
  expect(textSide("x".repeat(MAX_DIFF_BYTES + 1)).kind).toBe("huge");
  expect(textSide("\n".repeat(MAX_DIFF_LINES)).kind).toBe("huge");
});

test("utf8Length counts bytes, and textSide's limit is in bytes", () => {
  expect(utf8Length("a")).toBe(1);
  expect(utf8Length("é")).toBe(2);
  expect(utf8Length("語")).toBe(3);
  expect(utf8Length("😀")).toBe(4);
  // Fewer UTF-16 units than the limit, but more bytes.
  const wide = "語".repeat(Math.floor(MAX_DIFF_BYTES / 3) + 1);
  expect(wide.length).toBeLessThan(MAX_DIFF_BYTES);
  expect(textSide(wide).kind).toBe("huge");
  expect(textSide("語".repeat(1000)).kind).toBe("text");
  // A byte order mark left out of the text still counts: exactly the limit without it is over the limit with it.
  const full = "x".repeat(MAX_DIFF_BYTES);
  expect(textSide(full).kind).toBe("text");
  expect(textSide(full, true).kind).toBe("huge");
  expect(textSide("x".repeat(MAX_DIFF_BYTES - 3), true).kind).toBe("text");
});

test("diffContent: an absent side is empty; binary, huge and errors win over text", () => {
  expect(diffContent(null, { kind: "absent" })).toBeNull();
  expect(diffContent({ kind: "absent" }, { kind: "text", text: "new" })).toEqual({ kind: "texts", oldText: "", newText: "new" });
  expect(diffContent({ kind: "text", text: "old" }, { kind: "absent" })).toEqual({ kind: "texts", oldText: "old", newText: "" });
  expect(diffContent({ kind: "binary" }, { kind: "text", text: "" })).toEqual({ kind: "binary" });
  expect(diffContent({ kind: "text", text: "" }, { kind: "huge" })).toEqual({ kind: "huge" });
  expect(diffContent({ kind: "error", message: "no" }, { kind: "binary" })).toEqual({ kind: "error", message: "no" });
});

test("baseBlob finds the file at HEAD, at a branch's merge base, and under its old name", async () => {
  const g = git({
    "rev-parse --verify --quiet HEAD:./src/a.rs": { stdout: "aaa\n" },
    "merge-base HEAD main": { stdout: "c0ffee\n" },
    "rev-parse --verify --quiet c0ffee:./old.rs": { stdout: "bbb\n" },
  });
  expect(await baseBlob(g, { kind: "head" }, { path: "src/a.rs", kind: "modified" })).toEqual({ id: "aaa" });
  expect(await baseBlob(g, { kind: "branch", name: "main" }, { path: "new.rs", kind: "renamed", from: "old.rs" })).toEqual({ id: "bbb" });
  // Not in the base (or no commit yet): an empty old side.
  expect(await baseBlob(g, { kind: "head" }, { path: "src/none.rs", kind: "modified" })).toEqual({ id: null });
  // An added file asks git nothing.
  const before = g.calls.length;
  expect(await baseBlob(g, { kind: "head" }, { path: "src/new.rs", kind: "added" })).toEqual({ id: null });
  expect(g.calls.length).toBe(before);
});

test("readBlob checks the size before reading, and tells binary from text", async () => {
  const g = git({
    "cat-file -s big": { stdout: `${MAX_DIFF_BYTES + 1}\n` },
    "cat-file -s bin": { stdout: "4\n" },
    "cat-file blob bin": { stdout: "a\0b\n" },
    "cat-file -s txt": { stdout: "4\n" },
    "cat-file blob txt": { stdout: "abc\n" },
    "cat-file -s wide": { stdout: "6\n" },
    "cat-file blob wide": { stdout: "é語\n" },
    // Not UTF-8, decoded with replacement characters: 0xff 0xfe 0x41 0x0a.
    "cat-file -s lossy": { stdout: "4\n" },
    "cat-file blob lossy": { stdout: "��A\n" },
    // Decoded to a text of another length than the blob's.
    "cat-file -s short": { stdout: "9\n" },
    "cat-file blob short": { stdout: "abc\n" },
    // A real U+FFFD (ef bf bd): its blob id matches its text.
    "cat-file -s f488f84910273a9c74822ce1c2311781638074b0": { stdout: "3\n" },
    "cat-file blob f488f84910273a9c74822ce1c2311781638074b0": { stdout: "\uFFFD" },
    // A truncated sequence (f0 90 80) decoding to U+FFFD of the same length.
    "cat-file -s 419a1686890293cec1eb3204dd52a99db60480e1": { stdout: "3\n" },
    "cat-file blob 419a1686890293cec1eb3204dd52a99db60480e1": { stdout: "\uFFFD" },
  });
  expect(await readBlob(g, "big")).toEqual({ kind: "huge" });
  expect(g.calls).not.toContain("cat-file blob big");
  expect(await readBlob(g, "bin")).toEqual({ kind: "binary" });
  expect(await readBlob(g, "txt")).toEqual({ kind: "text", text: "abc\n" });
  expect(await readBlob(g, "wide")).toEqual({ kind: "text", text: "é語\n" });
  expect(await readBlob(g, "lossy")).toEqual({ kind: "binary" });
  expect(await readBlob(g, "short")).toEqual({ kind: "binary" });
  expect(await readBlob(g, "f488f84910273a9c74822ce1c2311781638074b0")).toEqual({ kind: "text", text: "\uFFFD" });
  expect(await readBlob(g, "419a1686890293cec1eb3204dd52a99db60480e1")).toEqual({ kind: "binary" });
});

test("readBlob leaves out a byte order mark and says it had one; diffContent notes one added or removed", async () => {
  const g = git({
    "cat-file -s bom": { stdout: "7\n" },
    "cat-file blob bom": { stdout: "\uFEFFabc\n" },
  });
  const withBom = await readBlob(g, "bom");
  expect(withBom).toEqual({ kind: "text", text: "abc\n", bom: true });
  const plain = textSide("abc\n");
  expect(diffContent(withBom, textSide("abc\n", true))).toEqual({ kind: "texts", oldText: "abc\n", newText: "abc\n" });
  expect(diffContent(withBom, plain)).toEqual({ kind: "texts", oldText: "abc\n", newText: "abc\n", bom: "removed" });
  expect(diffContent(plain, withBom)).toEqual({ kind: "texts", oldText: "abc\n", newText: "abc\n", bom: "added" });
  // A file added or deleted with a mark adds or removes it.
  expect(diffContent({ kind: "absent" }, withBom)).toEqual({ kind: "texts", oldText: "", newText: "abc\n", bom: "added" });
  expect(diffContent(withBom, { kind: "absent" })).toEqual({ kind: "texts", oldText: "abc\n", newText: "", bom: "removed" });
  expect(diffContent({ kind: "absent" }, plain)).toEqual({ kind: "texts", oldText: "", newText: "abc\n" });
});

const hunk = (index: number, oldStart: number, newStart: number): DiffHunk => ({
  index,
  oldStart,
  oldLines: 1,
  newStart,
  newLines: 1,
  file: 0,
});

test("nearestHunk follows a change by the text that stayed the same", () => {
  // Lines added above in the file: the old (base) text stayed, and the change at old line 40 is now the third.
  const after = [hunk(0, 0, 0), hunk(1, 10, 15), hunk(2, 40, 45)];
  expect(nearestHunk(after, hunk(1, 40, 40), true)).toBe(2);
  // The base changed: the file stayed.
  expect(nearestHunk(after, hunk(0, 30, 15), false)).toBe(1);
  expect(nearestHunk([], hunk(0, 0, 0), true)).toBeNull();
});
