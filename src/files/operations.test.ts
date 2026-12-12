import { expect } from "nsh/test";
import path from "path";
import { copyName, nameProblem, pathForName, remapPath, stemLength } from "./operations";
import { test } from "../testing/testing";

test("a name says why it cannot be used", () => {
  expect(nameProblem("")).toBe("Enter a name.");
  expect(nameProblem("..")).toContain("cannot be . or ..");
  expect(nameProblem("a//b", { nested: true })).toContain("empty folder");
  expect(nameProblem("a/b", { nested: false })).toContain("folder separator");
  expect(nameProblem("a/b.ts", { nested: true })).toBe(null);
  expect(nameProblem("notes.txt", { nested: false })).toBe(null);
});

test("a nested new name makes its folders, and a stem is the part a rename selects", () => {
  expect(pathForName("/root", "a/b/c.ts")).toBe(path.join("/root", "a", "b", "c.ts"));
  expect(stemLength("notes.txt")).toBe(5);
  expect(stemLength(".gitignore")).toBe(10);
  expect(stemLength("README")).toBe(6);
  expect(stemLength("archive.tar.gz")).toBe(11);
});

test("a move follows the files under it and leaves the others", () => {
  expect(remapPath("/root/a", "/root/a", "/root/b")).toBe("/root/b");
  expect(remapPath("/root/a/one.ts", "/root/a", "/root/b")).toBe("/root/b/one.ts");
  expect(remapPath("/root/ab/one.ts", "/root/a", "/root/b")).toBe("/root/ab/one.ts");
  expect(remapPath("docs/a.md", "docs", "notes", "/")).toBe("notes/a.md");
});

test("a copy is named without taking an existing name", () => {
  expect(copyName("notes.txt", false, ["notes.txt"])).toBe("notes copy.txt");
  expect(copyName("notes.txt", false, ["notes.txt", "notes copy.txt"])).toBe("notes copy 2.txt");
  expect(copyName("src", true, ["src", "src copy"])).toBe("src copy 2");
  expect(copyName("Makefile", false, ["Makefile"])).toBe("Makefile copy");
});
