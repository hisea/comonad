import { expect, test } from "nsh/test";
import fs from "fs/promises";
import { openFile } from "./openFile";
import { copyFixture, removeCopy } from "./testing";

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Polls far apart, so each test moves the file on with `check()` itself. */
const MANUAL = { pollMs: 1_000_000, noticeMs: 100 };

async function until(condition: () => boolean, ms = 2000) {
  const end = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > end) throw new Error("timed out");
    await sleep(10);
  }
}

test("openFile reads the file, in step with the disk", async () => {
  const dir = await copyFixture("open-read");
  const file = openFile(`${dir}/docs/notes.txt`, MANUAL);
  await until(() => file.content() !== null);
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
  await until(() => file.content() !== null);

  await fs.writeFile(path, "Notes kept beside the code.\nA second line.\n");
  await file.check();
  expect(file.state()).toBe("changed");
  expect(file.text()).toBe("Notes kept beside the code.\nA second line.\n");
  expect(file.changedLines()).toEqual([{ from: 1, to: 2 }]);

  await until(() => file.state() === "inStep");
  // The marks stay until the next reload.
  expect(file.changedLines()).toEqual([{ from: 1, to: 2 }]);
  file.close();
  await removeCopy(dir);
});

test("openFile clears the marks when a reload brings back the same text", async () => {
  const dir = await copyFixture("open-same");
  const path = `${dir}/docs/notes.txt`;
  const file = openFile(path, MANUAL);
  await until(() => file.content() !== null);

  await fs.writeFile(path, "Notes kept beside the code.\nA second line.\n");
  await file.check();
  expect(file.changedLines()).toEqual([{ from: 1, to: 2 }]);

  // Touched: the same text written again, a new mtime (nsh 0.9.0 has no `utimes`).
  await sleep(20);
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
  await until(() => file.content() !== null);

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
  await until(() => file.content() !== null);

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
  await until(() => file.content() !== null);
  await fs.writeFile(path, "Polled.\n");
  await until(() => file.text() === "Polled.\n", 1000);
  expect(file.state()).toBe("changed");
  file.close();
  await removeCopy(dir);
});

test("openFile shows why a missing file cannot be read", async () => {
  const dir = await copyFixture("open-missing");
  const file = openFile(`${dir}/missing.txt`, MANUAL);
  await until(() => file.content() !== null);
  expect(file.content()?.kind).toBe("error");
  expect(file.state()).toBe("inStep");
  file.close();
  await removeCopy(dir);
});
