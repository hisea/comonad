import { expect } from "nsh/test";
import { test } from "../testing/testing";
import { editSwitch } from "./editSwitch";

/** A file whose permission is answered when the test says. */
function file(editing = false) {
  const state = { editing, answer: (_: boolean) => {} };
  const edit = editSwitch({
    canEdit: () => true,
    editable: () => state.editing,
    flip: () => void (state.editing = !state.editing),
    writable: () => new Promise((resolve) => (state.answer = resolve)),
  });
  return { state, edit };
}

test("unlocking asks for permission, then turns editing on", async () => {
  const { state, edit } = file();
  const why = edit.unlock();
  expect(state.editing).toBe(false);
  state.answer(true);
  expect(await why).toBe(null);
  expect(state.editing).toBe(true);
});

test("on and off again while permission is asked: editing stays off", async () => {
  const { state, edit } = file();
  const why = edit.unlock();
  edit.toggle();
  edit.toggle();
  state.answer(true);
  expect(await why).toBe("editing is off");
  expect(state.editing).toBe(false);
});

test("turned off while permission is asked for a file being edited: stays off", async () => {
  const { state, edit } = file(true);
  const why = edit.unlock();
  edit.toggle();
  state.answer(true);
  expect(await why).toBe("editing is off");
  expect(state.editing).toBe(false);
});

test("turned on while permission is asked: it stays on", async () => {
  const { state, edit } = file();
  const why = edit.unlock();
  edit.toggle();
  state.answer(true);
  expect(await why).toBe(null);
  expect(state.editing).toBe(true);
});

test("without permission the reason says whether editing is on", async () => {
  for (const [editing, reason] of [[false, "editing is off: no write permission"], [true, "no write permission"]] as const) {
    const { state, edit } = file(editing);
    const why = edit.unlock();
    state.answer(false);
    expect(await why).toBe(reason);
    expect(state.editing).toBe(editing);
  }
});
