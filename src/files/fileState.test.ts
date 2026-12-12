import { expect } from "nsh/test";
import { conflictNotifier, fileState, stateText } from "./fileState";
import { test } from "../testing/testing";

test("the four states", () => {
  expect(fileState("inStep", false, false)).toBe("inStep");
  expect(fileState("changed", false, false)).toBe("changed");
  expect(fileState("gone", false, false)).toBe("changed");
  expect(fileState("inStep", true, false)).toBe("unsaved");
  // The reload notice has lapsed, but the disk still moved on from the edits.
  expect(fileState("inStep", true, true)).toBe("conflict");
  expect(fileState("changed", true, true)).toBe("conflict");
  expect(fileState("gone", true, false)).toBe("conflict");
});

test("each state is said in plain words", () => {
  expect(stateText("inStep", false)).toBe("In step with the disk");
  expect(stateText("changed", false)).toBe("Changed on disk: reloaded");
  expect(stateText("changed", true)).toBe("Deleted or renamed on disk: showing the last text read");
  expect(stateText("unsaved", false)).toBe("Unsaved changes");
  expect(stateText("conflict", true)).toBe("Conflict: deleted or renamed on disk while you edited");
});

test("a conflict is told once while the app is not in front, and again only after it ended", () => {
  let active = false;
  const told: string[] = [];
  const update = conflictNotifier(
    () => active,
    (file) => told.push(file),
  );
  update({ file: "/a", gone: false });
  update({ file: "/a", gone: false });
  expect(told).toEqual(["/a"]);
  update(null);
  update({ file: "/a", gone: true });
  expect(told).toEqual(["/a", "/a"]);
  // Seen while in front: not told later.
  update(null);
  active = true;
  update({ file: "/b", gone: false });
  active = false;
  update({ file: "/b", gone: false });
  expect(told).toEqual(["/a", "/a"]);
});
