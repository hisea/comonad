import { expect } from "nsh/test";
import { editorText, lineEnding, withLineEnding } from "./edit";
import { test } from "../testing/testing";

test("lineEnding takes the ending most lines have", () => {
  expect(lineEnding("a\nb\n")).toBe("\n");
  expect(lineEnding("a\r\nb\r\n")).toBe("\r\n");
  expect(lineEnding("a\r\nb\r\nc\n")).toBe("\r\n");
  expect(lineEnding("a\r\nb\nc\n")).toBe("\n");
  expect(lineEnding("no newline")).toBe("\n");
  expect(lineEnding("")).toBe("\n");
});

test("editorText and withLineEnding turn CRLF text round", () => {
  const crlf = "one\r\ntwo\r\nthree";
  expect(editorText(crlf)).toBe("one\ntwo\nthree");
  expect(withLineEnding(editorText(crlf), "\r\n")).toBe(crlf);
  expect(withLineEnding("a\nb\n", "\n")).toBe("a\nb\n");
  expect(withLineEnding("a\nb\n", "\r\n")).toBe("a\r\nb\r\n");
});

test("withLineEnding keeps a missing final newline missing", () => {
  expect(withLineEnding("a\nb", "\r\n")).toBe("a\r\nb");
  expect(withLineEnding("a\nb", "\n")).toBe("a\nb");
  // Already CRLF: not doubled.
  expect(withLineEnding("a\r\nb\n", "\r\n")).toBe("a\r\nb\r\n");
});
