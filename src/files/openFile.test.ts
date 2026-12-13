import { expect } from "nsh/test";
import fs from "fs/promises";
import { Files } from "comonad-native";
import { openFile } from "./openFile";
import { copyFixture, removeCopy, test, waitFor, elapse } from "../testing/testing";


/** Polls far apart, so each test moves the file on with `check()` itself. */
const MANUAL = { pollMs: 1_000_000, noticeMs: 100 };

test("openFile reads the file, in step with the disk", async () => {
  const dir = await copyFixture("open-read");
  const file = openFile(`${dir}/docs/notes.txt`, MANUAL);
  await waitFor(() => file.content() !== null);
  expect(file.state()).toBe("inStep");
  expect(file.text()).toBe("Notes kept beside the code.\n");
  expect(file.changedLines()).toEqual([]);
  file.close();
  await removeCopy(dir);
});

test("openFile reloads a change and marks the changed lines; the notice ends by itself", async () => {
  const dir = await copyFixture("open-change");
  const path = `${dir}/docs/notes.txt`;
  const file = openFile(path, MANUAL);
  await waitFor(() => file.content() !== null);

  await fs.writeFile(path, "Notes kept beside the code.\nA second line.\n");
  await file.check();
  expect(file.state()).toBe("changed");
  expect(file.text()).toBe("Notes kept beside the code.\nA second line.\n");
  expect(file.changedLines()).toEqual([{ from: 1, to: 2 }]);

  await waitFor(() => file.state() === "inStep");
  // The marks stay until the next reload.
  expect(file.changedLines()).toEqual([{ from: 1, to: 2 }]);
  file.close();
  await removeCopy(dir);
});

test("openFile clears the marks when a reload brings back the same text", async () => {
  const dir = await copyFixture("open-same");
  const path = `${dir}/docs/notes.txt`;
  const file = openFile(path, MANUAL);
  await waitFor(() => file.content() !== null);

  await fs.writeFile(path, "Notes kept beside the code.\nA second line.\n");
  await file.check();
  expect(file.changedLines()).toEqual([{ from: 1, to: 2 }]);

  // Touched: the same text written again, a new mtime (nsh 0.9.0 has no `utimes`).
  await elapse(20);
  await fs.writeFile(path, "Notes kept beside the code.\nA second line.\n");
  await file.check();
  expect(file.state()).toBe("inStep");
  expect(file.changedLines()).toEqual([]);

  // Changed again, then deleted and recreated with the same text.
  await fs.writeFile(path, "Notes kept beside the code.\n");
  await file.check();
  expect(file.changedLines().length).toBeGreaterThan(0);
  await fs.unlink(path);
  await file.check();
  expect(file.state()).toBe("gone");
  await fs.writeFile(path, "Notes kept beside the code.\n");
  await file.check();
  expect(file.state()).toBe("inStep");
  expect(file.changedLines()).toEqual([]);
  file.close();
  await removeCopy(dir);
});

test("openFile keeps the last text when the file is deleted, and is in step once it is back", async () => {
  const dir = await copyFixture("open-gone");
  const path = `${dir}/docs/notes.txt`;
  const file = openFile(path, MANUAL);
  await waitFor(() => file.content() !== null);

  await fs.unlink(path);
  await file.check();
  expect(file.state()).toBe("gone");
  expect(file.text()).toBe("Notes kept beside the code.\n");

  await fs.writeFile(path, "Notes kept beside the code.\n");
  await file.check();
  expect(file.state()).toBe("inStep");
  expect(file.text()).toBe("Notes kept beside the code.\n");
  file.close();
  await removeCopy(dir);
});

test("openFile counts a rename as gone, and a different text back as a change", async () => {
  const dir = await copyFixture("open-rename");
  const path = `${dir}/docs/notes.txt`;
  const file = openFile(path, MANUAL);
  await waitFor(() => file.content() !== null);

  await fs.rename(path, `${dir}/docs/moved.txt`);
  await file.check();
  expect(file.state()).toBe("gone");

  await fs.writeFile(path, "Other notes.\n");
  await file.check();
  expect(file.state()).toBe("changed");
  expect(file.text()).toBe("Other notes.\n");
  expect(file.changedLines()).toEqual([{ from: 0, to: 1 }]);
  file.close();
  await removeCopy(dir);
});

test("openFile polls on its own", async () => {
  const dir = await copyFixture("open-poll");
  const path = `${dir}/docs/notes.txt`;
  const file = openFile(path, { pollMs: 50 });
  await waitFor(() => file.content() !== null);
  await fs.writeFile(path, "Polled.\n");
  await waitFor(() => file.text() === "Polled.\n");
  expect(file.state()).toBe("changed");
  file.close();
  await removeCopy(dir);
});

test("openFile shows why a missing file cannot be read", async () => {
  const dir = await copyFixture("open-missing");
  const file = openFile(`${dir}/missing.txt`, MANUAL);
  await waitFor(() => file.content() !== null);
  expect(file.content()?.kind).toBe("error");
  expect(file.state()).toBe("inStep");
  file.close();
  await removeCopy(dir);
});

test("openFile saves: the file holds the text, and the save is not taken for a change on disk", async () => {
  const dir = await copyFixture("open-save");
  const path = `${dir}/docs/notes.txt`;
  const file = openFile(path, MANUAL);
  await waitFor(() => file.content() !== null);

  expect(await file.save("Saved notes.\n", "Notes kept beside the code.\n")).toEqual({ kind: "saved" });
  expect(await fs.readFile(path, "utf8")).toBe("Saved notes.\n");
  expect(file.text()).toBe("Saved notes.\n");
  await file.check();
  expect(file.state()).toBe("inStep");
  expect(file.changedLines()).toEqual([]);

  // Saved again on top of the first save.
  expect(await file.save("Saved twice.\n", "Saved notes.\n")).toEqual({ kind: "saved" });
  expect(await fs.readFile(path, "utf8")).toBe("Saved twice.\n");
  // No temporary file is left beside it.
  expect(await fs.readdir(`${dir}/docs`)).toEqual(["notes.txt"]);
  file.close();
  await removeCopy(dir);
});

test("openFile refuses to save over a change on disk it has not read yet", async () => {
  const dir = await copyFixture("open-save-conflict");
  const path = `${dir}/docs/notes.txt`;
  const file = openFile(path, MANUAL);
  await waitFor(() => file.content() !== null);

  await fs.writeFile(path, "Changed outside, and longer.\n");
  expect(await file.save("Mine.\n", "Notes kept beside the code.\n")).toEqual({ kind: "conflict" });
  expect(await fs.readFile(path, "utf8")).toBe("Changed outside, and longer.\n");
  file.close();
  await removeCopy(dir);
});

test("openFile refuses to save edits made to a text that was reloaded since", async () => {
  const dir = await copyFixture("open-save-reloaded");
  const path = `${dir}/docs/notes.txt`;
  const file = openFile(path, MANUAL);
  await waitFor(() => file.content() !== null);

  await fs.writeFile(path, "Changed outside.\n");
  await file.check();
  expect(file.text()).toBe("Changed outside.\n");
  // The edits began from the text as it was first read.
  expect(await file.save("Mine.\n", "Notes kept beside the code.\n")).toEqual({ kind: "conflict" });
  expect(await fs.readFile(path, "utf8")).toBe("Changed outside.\n");
  file.close();
  await removeCopy(dir);
});

test("openFile refuses to save a file that is gone", async () => {
  const dir = await copyFixture("open-save-gone");
  const path = `${dir}/docs/notes.txt`;
  const file = openFile(path, MANUAL);
  await waitFor(() => file.content() !== null);

  await fs.unlink(path);
  expect(await file.save("Mine.\n", "Notes kept beside the code.\n")).toEqual({ kind: "conflict" });
  expect(await fs.exists(path)).toBe(false);
  file.close();
  await removeCopy(dir);
});

test("openFile creates a gone file again, and the file it made is not taken for a change", async () => {
  const dir = await copyFixture("open-recreate");
  const path = `${dir}/docs/notes.txt`;
  const file = openFile(path, MANUAL);
  await waitFor(() => file.content() !== null);

  // Not gone: refused.
  expect(await file.recreate("Mine.\n")).toEqual({ kind: "conflict" });
  await fs.unlink(path);
  await file.check();
  expect(file.state()).toBe("gone");

  expect(await file.recreate("Mine.\n")).toEqual({ kind: "saved" });
  expect(await fs.readFile(path, "utf8")).toBe("Mine.\n");
  expect(file.state()).toBe("inStep");
  expect(file.text()).toBe("Mine.\n");
  await file.check();
  expect(file.state()).toBe("inStep");
  file.close();
  await removeCopy(dir);
});

test("openFile never creates a gone file over one another program made there", async () => {
  const dir = await copyFixture("open-recreate-there");
  const path = `${dir}/docs/notes.txt`;
  const file = openFile(path, {
    ...MANUAL,
    // Another program makes the file just before the creation.
    create: async (p, t) => {
      await fs.writeFile(p, "Theirs.\n");
      return Files.create(p, t);
    },
  });
  await waitFor(() => file.content() !== null);
  await fs.unlink(path);
  await file.check();

  const result = await file.recreate("Mine.\n");
  expect(result.kind).toBe("conflict");
  expect(await fs.readFile(path, "utf8")).toBe("Theirs.\n");
  file.close();
  await removeCopy(dir);
});

test("openFile reports a failed write and keeps its text", async () => {
  const dir = await copyFixture("open-save-error");
  const path = `${dir}/docs/notes.txt`;
  const file = openFile(path, {
    ...MANUAL,
    write: async () => {
      throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
    },
  });
  await waitFor(() => file.content() !== null);
  expect(await file.save("Mine.\n", "Notes kept beside the code.\n")).toEqual({ kind: "error", message: "disk full" });
  expect(file.text()).toBe("Notes kept beside the code.\n");
  file.close();
  await removeCopy(dir);
});

test("openFile keeps a UTF-8 byte order mark through a save", async () => {
  const dir = await copyFixture("open-save-bom");
  const path = `${dir}/bom.txt`;
  await fs.writeFile(path, new Uint8Array([0xef, 0xbb, 0xbf, 0x61, 0x0a]));
  const file = openFile(path, MANUAL);
  await waitFor(() => file.content() !== null);
  expect(file.text()).toBe("a\n");

  expect(await file.save("b\n", "a\n")).toEqual({ kind: "saved" });
  expect([...(await fs.readFile(path))]).toEqual([0xef, 0xbb, 0xbf, 0x62, 0x0a]);
  file.close();
  await removeCopy(dir);
});

test("openFile refuses a save when the file changes between its check and the write", async () => {
  const dir = await copyFixture("open-save-gap");
  const path = `${dir}/docs/notes.txt`;
  const file = openFile(path, {
    ...MANUAL,
    // Another program writes the file right after the check, then the real writer runs.
    write: async (p, text, expected) => {
      await fs.writeFile(p, "Theirs, in the gap.\n");
      return Files.save(p, text, expected.size, expected.mtimeMs);
    },
  });
  await waitFor(() => file.content() !== null);

  expect((await file.save("Mine.\n", "Notes kept beside the code.\n")).kind).toBe("conflict");
  expect(await fs.readFile(path, "utf8")).toBe("Theirs, in the gap.\n");
  expect(await fs.readdir(`${dir}/docs`)).toEqual(["notes.txt"]);
  file.close();
  await removeCopy(dir);
});

test("openFile reloads a file another program writes right after a save", async () => {
  const dir = await copyFixture("open-save-after");
  const path = `${dir}/docs/notes.txt`;
  const file = openFile(path, {
    ...MANUAL,
    // The real writer saves, then another program writes the file before the save is done.
    write: async (p, text, expected) => {
      const saved = await Files.save(p, text, expected.size, expected.mtimeMs);
      await fs.writeFile(p, "Theirs, after the save, longer.\n");
      return saved;
    },
  });
  await waitFor(() => file.content() !== null);

  expect(await file.save("Mine.\n", "Notes kept beside the code.\n")).toEqual({ kind: "saved" });
  expect(file.text()).toBe("Mine.\n");
  // Not taken for the save: the next poll shows it.
  await file.check();
  expect(file.text()).toBe("Theirs, after the save, longer.\n");
  expect(file.state()).toBe("changed");
  file.close();
  await removeCopy(dir);
});

test("openFile saves right after a move when the destination still holds the same text", async () => {
  const dir = await copyFixture("open-move-save");
  const from = `${dir}/docs/notes.txt`;
  const to = `${dir}/docs/moved.txt`;
  const file = openFile(from, MANUAL);
  await waitFor(() => file.content() !== null);

  await fs.rename(from, to);
  file.relocate(to);
  expect(await file.save("Mine.\n", "Notes kept beside the code.\n")).toEqual({ kind: "saved" });
  expect(await fs.readFile(to, "utf8")).toBe("Mine.\n");
  file.close();
  await removeCopy(dir);
});

test("openFile refuses a save after a move when another program changed the destination first", async () => {
  const dir = await copyFixture("open-move-conflict");
  const from = `${dir}/docs/notes.txt`;
  const to = `${dir}/docs/moved.txt`;
  const file = openFile(from, MANUAL);
  await waitFor(() => file.content() !== null);

  await fs.rename(from, to);
  file.relocate(to);
  // Before the next poll, another program writes the moved file.
  await fs.writeFile(to, "Theirs at the new path.\n");
  expect(await file.save("Mine.\n", "Notes kept beside the code.\n")).toEqual({ kind: "conflict" });
  expect(await fs.readFile(to, "utf8")).toBe("Theirs at the new path.\n");
  file.close();
  await removeCopy(dir);
});

test("openFile keeps following a moved file when a poll of its old path is still under way", async () => {
  const dir = await copyFixture("open-move-race");
  const from = `${dir}/docs/notes.txt`;
  const to = `${dir}/docs/moved.txt`;
  const file = openFile(from, MANUAL);
  await waitFor(() => file.content() !== null);
  await file.check();

  await fs.rename(from, to);
  const poll = file.check();
  // Let the poll start: its stat of the old path is now out.
  for (let i = 0; i < 3; i++) await null;
  file.relocate(to);
  await poll;
  expect(file.state()).toBe("inStep");
  expect(await file.save("Mine.\n", "Notes kept beside the code.\n")).toEqual({ kind: "saved" });
  file.close();
  await removeCopy(dir);
});

test("openFile drops a read of its old path when the file moves while the changes are found", async () => {
  const dir = await copyFixture("open-move-diff");
  const from = `${dir}/docs/notes.txt`;
  const to = `${dir}/docs/moved.txt`;
  let move = false;
  const file = openFile(from, {
    ...MANUAL,
    diff: async () => {
      if (move) file.relocate(to);
      return [];
    },
  });
  await waitFor(() => file.content() !== null);
  await file.check();

  // Another program changes the file; the app moves it while that is read.
  await fs.writeFile(from, "Theirs.\n");
  await fs.writeFile(to, "Theirs.\n");
  move = true;
  await file.check();
  expect(file.path).toBe(to);
  expect(file.text()).toBe("Notes kept beside the code.\n");

  // The next poll reads the new path.
  move = false;
  await file.check();
  expect(file.text()).toBe("Theirs.\n");
  expect(file.state()).toBe("changed");
  file.close();
  await removeCopy(dir);
});
