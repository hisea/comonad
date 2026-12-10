import { expect, test } from "nsh/test";
import { JUMP_LINES, pushLocation, scrolled, setLocationLine, stepHistory, touchRecent } from "./recent";

const A = { file: "/a", line: 0 };
const B = { file: "/b", line: 10 };
const C = { file: "/c", line: 20 };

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
