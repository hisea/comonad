import { expect } from "nsh/test";
import { folderTrail } from "./folderTrail";
import { test } from "../testing/testing";

test("a late restore applies only while nothing was chosen in the folder", () => {
  const trail = folderTrail();
  trail.reset({ folder: "/a", file: "/a/one", line: 3 });
  trail.update("/b", null, 0);
  expect(trail.awaitingFile("/b")).toBe(true);
  // Another switch happened first.
  expect(trail.awaitingFile("/a")).toBe(false);
  // The reader opened a file: a restore must not replace it.
  trail.update("/b", "/b/two", 0);
  expect(trail.awaitingFile("/b")).toBe(false);
});
