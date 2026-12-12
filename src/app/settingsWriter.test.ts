import { expect } from "nsh/test";
import { createSettingsWriter, type SettingsWriterFs } from "./settingsWriter";
import { test } from "../testing/testing";

const FILE = "/data/settings.json";

interface Write {
  file: string;
  text: string;
  done: Promise<void>;
  finish: () => void;
  fail: (error: unknown) => void;
}

/** A file system whose writes wait for the test, and which records what lands. */
class SlowFs implements SettingsWriterFs {
  readonly writes: Write[] = [];
  readonly renames: { from: string; to: string }[] = [];
  readonly files = new Map<string, string>();
  readonly temps = new Map<string, string>();
  active = 0;
  mostAtOnce = 0;

  async mkdir(): Promise<void> {}

  writeFile(file: string, text: string): Promise<void> {
    this.active++;
    this.mostAtOnce = Math.max(this.mostAtOnce, this.active);
    this.temps.set(file, text);
    return new Promise<void>((resolve, reject) => {
      this.writes.push({
        file,
        text,
        done: Promise.resolve(),
        finish: () => {
          this.active--;
          resolve();
        },
        fail: (error) => {
          this.active--;
          reject(error);
        },
      });
    });
  }

  async rename(from: string, to: string): Promise<void> {
    const text = this.temps.get(from);
    if (text === undefined) throw new Error(`no temporary ${from}`);
    this.temps.delete(from);
    this.files.set(to, text);
    this.renames.push({ from, to });
  }
}

async function until(condition: () => boolean, ms = 1000): Promise<void> {
  const end = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
}

function writerFor(fs: SlowFs, saved: string[]) {
  let temp = 0;
  return createSettingsWriter({
    fs,
    temporary: (file) => `${file}.${++temp}.tmp`,
    onSaved: () => saved.push("saved"),
    onError: (error) => saved.push(`error: ${String(error)}`),
  });
}

test("a burst of settings writes leaves the newest snapshot, one write at a time", async () => {
  const fs = new SlowFs();
  const saved: string[] = [];
  const writer = writerFor(fs, saved);

  writer.write(FILE, "first");
  writer.write(FILE, "second");
  writer.write(FILE, "newest");

  await until(() => fs.writes.length === 1);
  expect(fs.writes.map((w) => w.text)).toEqual(["first"]);

  fs.writes[0].finish();
  await until(() => fs.writes.length === 2);
  expect(fs.writes.map((w) => w.text)).toEqual(["first", "newest"]);

  fs.writes[1].finish();
  await until(() => fs.files.get(FILE) === "newest");
  expect(fs.renames.map((r) => r.from)).toEqual([`${FILE}.1.tmp`, `${FILE}.2.tmp`]);
  expect(fs.mostAtOnce).toBe(1);
  // The snapshot in between was skipped, and the newest one is the one saved.
  expect(saved).toEqual(["saved"]);
});

test("a failed write does not stop the newest snapshot from being saved", async () => {
  const fs = new SlowFs();
  const saved: string[] = [];
  const writer = writerFor(fs, saved);

  writer.write(FILE, "old");
  await until(() => fs.writes.length === 1);
  writer.write(FILE, "new");
  fs.writes[0].fail(new Error("disk full"));

  await until(() => fs.writes.length === 2);
  expect(fs.writes.map((w) => w.text)).toEqual(["old", "new"]);
  fs.writes[1].finish();
  await until(() => fs.files.get(FILE) === "new");
  expect(saved[0]).toBe("error: Error: disk full");
  expect(saved[1]).toBe("saved");
});
