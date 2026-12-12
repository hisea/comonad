import { expect } from "nsh/test";
import fs from "fs/promises";
import { CONFIRM_ACTIONS } from "../code/CodeView";
import { copyFixture, removeCopy, open, test, timed, expectWithinBudget } from "../testing/testing";

// Each test works on a copy of the fixture of its own: test files run in parallel.

interface Shown {
  id: string;
  title: string;
  body?: string | null;
}

function modules(args: string[], shown: Shown[]) {
  return {
    "comonad-native": {
      "Folders.pick": () => null,
      "Launch.args": () => args,
      "Launch.cwd": () => "/",
    },
    nsh: {
      "Notifications.permission": () => "granted",
      "Notifications.requestPermission": () => "granted",
      "Notifications.show": (n: Shown) => {
        shown.push(n);
        return true;
      },
    },
  };
}

type App = Awaited<ReturnType<typeof open>>;

const NOTES = "Notes kept beside the code.\n";
const THEIRS = "Theirs, written by the agent.\n";

/** The app on a fresh copy with `notes.txt` (`NOTES`) open: the copy, the file and the notifications shown. */
async function openNotes(name: string, more: Record<string, Record<string, (...args: any[]) => unknown>> = {}) {
  const dir = await copyFixture(name);
  const file = `${dir}/notes.txt`;
  await fs.writeFile(file, NOTES);
  const shown: Shown[] = [];
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1000,
    height: 700,
    modules: { ...modules([dir], shown), ...more },
  });
  await app.waitFor("id:file-tree");
  await app.press("text:notes.txt");
  await app.waitFor("id:code-editor");
  await app.waitFor("id:status:inStep");
  return { app, dir, file, shown };
}

const editor = (app: App) => app.value("id:code-editor") ?? "";

/** Makes the open file editable and types `text` at its end. */
async function edit(app: App, text: string) {
  if (app.shows("id:toggle-edit")) await app.press("id:toggle-edit");
  await app.waitFor("label:Stop editing");
  await app.keyboard.press("mod+down");
  await app.type("id:code-editor", text);
}

/** Edits the open file, then another program writes `THEIRS` over it: a conflict. */
async function conflict(app: App, file: string) {
  await edit(app, "Mine.");
  await app.waitFor("id:status:unsaved");
  await fs.writeFile(file, THEIRS);
  await app.waitFor("id:status:conflict");
  await app.waitFor("id:conflict-bar");
}

test("in step, then unsaved, then a conflict, marked in the status line, the tree and the folder panel", async () => {
  const { app, dir, file } = await openNotes("state-marks");
  expect(app.accessibility("id:status:inStep")?.label).toBe("In step with the disk");
  expect(app.shows("id:pending-files")).toBe(false);

  await edit(app, "Mine.");
  await app.waitFor("id:status:unsaved");
  expect(app.accessibility("id:status:unsaved")?.label).toBe("Unsaved changes");
  await app.waitFor("id:unsaved:notes.txt");
  await app.waitFor("id:pending:notes.txt");
  expect(app.shows("id:conflict-bar")).toBe(false);

  // Within a second of the change on disk.
  const marked = await timed(async () => {
    await fs.writeFile(file, THEIRS);
    await app.waitFor("id:status:conflict");
  });
  expectWithinBudget("a conflict marked after the write", marked.ms, 1000);
  expect(app.accessibility("id:status:conflict")?.label).toBe("Conflict: changed on disk while you edited");
  await app.waitFor("id:conflict:notes.txt");
  expect(app.shows("id:unsaved:notes.txt")).toBe(false);
  expect(app.accessibility("id:pending:notes.txt")?.label).toBe("Conflict: notes.txt");
  // The edit stays on screen, and the bar stays until the conflict is resolved.
  expect(editor(app)).toBe(NOTES + "Mine.");
  await app.wait(3500);
  expect(app.shows("id:conflict-bar")).toBe(true);
  expect(await fs.readFile(file, "utf8")).toBe(THEIRS);
  await removeCopy(dir);
});

test("Keep mine asks first, then saves over the disk's version", async () => {
  const { app, dir, file } = await openNotes("state-keep");
  let answer: string | null = CONFIRM_ACTIONS.cancel;
  app.onDialog(() => answer);
  await conflict(app, file);

  // Cancel: nothing written, still in conflict.
  await app.press("id:keep-mine");
  await app.waitUntil(() => app.dialogs().length === 1);
  expect(app.dialogs()[0]).toMatchObject({ buttons: ["Keep mine", "Cancel"] });
  await app.wait(300);
  expect(await fs.readFile(file, "utf8")).toBe(THEIRS);
  expect(app.shows("id:status:conflict")).toBe(true);

  answer = CONFIRM_ACTIONS.keepMine;
  await app.press("id:keep-mine");
  await app.waitFor("id:status:inStep");
  expect(await fs.readFile(file, "utf8")).toBe(NOTES + "Mine.");
  expect(app.shows("id:conflict-bar")).toBe(false);
  expect(app.shows("id:conflict:notes.txt")).toBe(false);
  expect(app.shows("id:pending-files")).toBe(false);
  expect(editor(app)).toBe(NOTES + "Mine.");
  await removeCopy(dir);
});

test("Take disk version asks first, then drops the edits for the disk's text", async () => {
  const { app, dir, file } = await openNotes("state-take");
  let answer: string | null = CONFIRM_ACTIONS.cancel;
  app.onDialog(() => answer);
  await conflict(app, file);

  await app.press("id:take-disk");
  await app.waitUntil(() => app.dialogs().length === 1);
  await app.wait(300);
  expect(editor(app)).toBe(NOTES + "Mine.");

  answer = CONFIRM_ACTIONS.takeDisk;
  await app.press("id:take-disk");
  await app.waitUntil(() => editor(app) === THEIRS);
  // The disk's text was just reloaded. The "changed" notice counts from the
  // reload, which was during the conflict, so on a busy machine its 3 s may
  // have run out by now and the file reads as in step.
  await app.waitUntil(() => app.shows("id:status:changed") || app.shows("id:status:inStep"));
  expect(app.shows("id:conflict-bar")).toBe(false);
  expect(app.shows("id:pending-files")).toBe(false);
  expect(await fs.readFile(file, "utf8")).toBe(THEIRS);
  await removeCopy(dir);
});

test("Compare shows the disk's version against mine, and the editor comes back", async () => {
  const { app, dir, file } = await openNotes("state-compare");
  await conflict(app, file);

  await app.press("id:compare");
  await app.waitFor("id:compare-view");
  expect(app.shows("text:Hide comparison")).toBe(true);
  // The comparison's lines arrive after the view does.
  await app.waitUntil(() => app.texts().join("\n").includes("Theirs, written by the agent."));
  const texts = app.texts().join("\n");
  expect(texts).toContain("Theirs, written by the agent.");
  expect(texts).toContain("Mine.");

  await app.press("id:compare");
  await app.waitFor("id:compare-view", { state: "gone" });
  expect(editor(app)).toBe(NOTES + "Mine.");
  // Comparing changes nothing.
  expect(await fs.readFile(file, "utf8")).toBe(THEIRS);
  expect(app.shows("id:status:conflict")).toBe(true);
  await removeCopy(dir);
});

test("a file deleted while edited is a conflict; Keep mine creates it again", async () => {
  const { app, dir, file } = await openNotes("state-deleted-keep");
  app.onDialog(() => CONFIRM_ACTIONS.keepMine);
  await edit(app, "Mine.");
  await app.waitFor("id:status:unsaved");

  await fs.unlink(file);
  await app.waitFor("id:status:conflict");
  expect(app.accessibility("id:status:conflict")?.label).toBe("Conflict: deleted or renamed on disk while you edited");
  expect(app.shows("text:Discard mine")).toBe(true);

  await app.press("id:keep-mine");
  await app.waitFor("id:status:inStep");
  expect(await fs.readFile(file, "utf8")).toBe(NOTES + "Mine.");
  // Its own file is not taken for a change on disk.
  await app.wait(600);
  expect(app.shows("id:status:inStep")).toBe(true);
  await removeCopy(dir);
});

test("a file deleted while edited: Discard mine drops the edits, and it stays deleted", async () => {
  const { app, dir, file } = await openNotes("state-deleted-discard");
  app.onDialog(() => CONFIRM_ACTIONS.discard);
  await edit(app, "Mine.");
  await app.waitFor("id:status:unsaved");
  await fs.rename(file, `${dir}/renamed.txt`);
  await app.waitFor("id:status:conflict");

  await app.press("id:take-disk");
  await app.waitFor("id:status:changed");
  expect(app.accessibility("id:status:changed")?.label).toBe("Deleted or renamed on disk: showing the last text read");
  expect(editor(app)).toBe(NOTES);
  await expect(fs.stat(file)).rejects.toThrow();
  await removeCopy(dir);
});

test("a file recreated on disk while Keep mine's confirmation is open is not written over", async () => {
  let file = "";
  const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const ctx = await openNotes("state-deleted-race", {
    "nsh/base": {
      // Confirmed only once another program made the file again, and the polls saw it.
      "AlertDialog.show": async () => {
        await fs.writeFile(file, THEIRS);
        await sleep(800);
        return { action: "confirm" };
      },
    },
  });
  const { app, dir } = ctx;
  file = ctx.file;
  await edit(app, "Mine.");
  await app.waitFor("id:status:unsaved");
  await fs.unlink(file);
  await app.waitFor("id:status:conflict");

  await app.press("id:keep-mine");
  await app.waitFor("id:save-notice");
  expect(await fs.readFile(file, "utf8")).toBe(THEIRS);
  // Still in conflict, now with the new file, and the edit stays.
  await app.waitFor("id:status:conflict");
  expect(app.accessibility("id:status:conflict")?.label).toBe("Conflict: changed on disk while you edited");
  expect(editor(app)).toBe(NOTES + "Mine.");
  await removeCopy(dir);
});

test("a file replaced on disk by one that is not text while edited is a conflict; Keep mine writes the text over it", async () => {
  const { app, dir, file } = await openNotes("state-binary-keep");
  app.onDialog(() => CONFIRM_ACTIONS.keepMine);
  await edit(app, "Mine.");
  await app.waitFor("id:status:unsaved");

  await fs.writeFile(file, new Uint8Array([0, 1, 2, 0]));
  await app.waitFor("id:status:conflict");
  await app.waitFor("id:conflict-bar");
  // The edits stay on screen.
  expect(editor(app)).toBe(NOTES + "Mine.");

  await app.press("id:keep-mine");
  await app.waitFor("id:status:inStep");
  expect(await fs.readFile(file, "utf8")).toBe(NOTES + "Mine.");
  await removeCopy(dir);
});

test("a file replaced on disk by one that is not text while edited: clearing the edits keeps them", async () => {
  const { app, dir, file } = await openNotes("state-binary-clear");
  app.onDialog(() => CONFIRM_ACTIONS.keepMine);
  await edit(app, "Mine.");
  await app.waitFor("id:status:unsaved");

  await fs.writeFile(file, new Uint8Array([0, 1, 2, 0]));
  await app.waitFor("id:status:conflict");

  // Clear the editor: the disk is not text, so an empty buffer is not a return to it.
  await app.keyboard.press("mod+a");
  await app.keyboard.press("backspace");
  await app.waitUntil(() => editor(app) === "" && app.shows("id:code-editor"));
  expect(app.shows("id:status:conflict")).toBe(true);

  // Keep mine writes the cleared text over the binary file.
  await app.press("id:keep-mine");
  await app.waitFor("id:status:inStep");
  expect(await fs.readFile(file, "utf8")).toBe("");
  await removeCopy(dir);
});

test("a file replaced on disk by one that is not text while edited: Take disk version shows it is not text", async () => {
  const { app, dir, file } = await openNotes("state-binary-take");
  app.onDialog(() => CONFIRM_ACTIONS.takeDisk);
  await edit(app, "Mine.");
  await app.waitFor("id:status:unsaved");
  await fs.writeFile(file, new Uint8Array([0, 1, 2, 0]));
  await app.waitFor("id:status:conflict");

  await app.press("id:take-disk");
  await app.waitFor("text:This file is not text.");
  expect(app.shows("id:conflict-bar")).toBe(false);
  expect(app.shows("id:pending-files")).toBe(false);
  await removeCopy(dir);
});

test("a change on disk back to where the edits began ends the conflict", async () => {
  const { app, dir, file } = await openNotes("state-back");
  await conflict(app, file);
  await fs.writeFile(file, NOTES);
  await app.waitFor("id:status:unsaved");
  expect(app.shows("id:conflict-bar")).toBe(false);
  expect(editor(app)).toBe(NOTES + "Mine.");
  await removeCopy(dir);
});

test("changed on disk without edits: reloaded, then in step again", async () => {
  const { app, dir, file } = await openNotes("state-reload");
  await fs.writeFile(file, THEIRS);
  await app.waitFor("id:status:changed");
  expect(app.accessibility("id:status:changed")?.label).toBe("Changed on disk: reloaded");
  expect(editor(app)).toBe(THEIRS);
  expect(app.shows("id:conflict-bar")).toBe(false);
  await app.waitFor("id:status:inStep");
  await removeCopy(dir);
});

test("a conflict while the app is not in front sends one notification, not repeated while it lasts", async () => {
  const { app, dir, file, shown } = await openNotes("state-notify");
  await edit(app, "Mine.");
  await app.waitFor("id:status:unsaved");

  await app.setLifecycle("inactive");
  await fs.writeFile(file, THEIRS);
  await app.waitFor("id:status:conflict");
  await app.waitUntil(() => shown.length === 1);
  expect(shown[0]).toMatchObject({ id: `conflict:${file}`, title: "Conflict in notes.txt" });

  // Another change on disk: the same conflict, no second notification.
  await fs.writeFile(file, THEIRS + "More.\n");
  await app.waitUntil(() => editor(app) === NOTES + "Mine." && app.shows("id:status:conflict"));
  await app.wait(800);
  expect(shown.length).toBe(1);
  await removeCopy(dir);
});

test("a conflict that appears while the app is in front sends no notification", async () => {
  const { app, dir, file, shown } = await openNotes("state-no-notify");
  await conflict(app, file);
  await app.setLifecycle("inactive");
  await app.wait(600);
  expect(shown).toEqual([]);
  await removeCopy(dir);
});
