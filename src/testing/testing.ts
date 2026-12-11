// Helpers for tests that change files on disk. Test files run in parallel, so
// each test works on a copy of its own.
//
// Tests run under the app's capabilities, and nsh 0.9.0 grants nothing to a
// relative `fs.write` root, nor gives headless runs a data directory: the copies
// go to `/tmp/comonad-tests`, the one write root `nsh.json` adds for them. The
// app itself never writes there.

import fs from "fs/promises";
import path from "path";

/** Where the tests' copies go. */
export const WORK = "/tmp/comonad-tests";

/** The fixture folder, as an absolute path. */
export const FIXTURE = decodeURIComponent(new URL("../../fixtures/sample", import.meta.url).pathname);

async function copyDir(from: string, to: string): Promise<void> {
  await fs.mkdir(to, { recursive: true });
  for (const e of await fs.readdir(from, { withFileTypes: true })) {
    const src = path.join(from, e.name);
    const dst = path.join(to, e.name);
    if (e.isDirectory()) await copyDir(src, dst);
    else await fs.writeFile(dst, await fs.readFile(src));
  }
}

/** The Markdown fixture folder, as an absolute path. */
export const MARKDOWN_FIXTURE = decodeURIComponent(new URL("../../fixtures/markdown", import.meta.url).pathname);

/** The Obsidian vault fixture, as an absolute path. */
export const OBSIDIAN_FIXTURE = decodeURIComponent(new URL("../../fixtures/obsidian", import.meta.url).pathname);

/** A fresh copy of the fixture folder (or of `from`) for one test: its absolute path. */
export async function copyFixture(name: string, from: string = FIXTURE): Promise<string> {
  const dir = path.join(WORK, `${name}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  await copyDir(from, dir);
  return dir;
}

/** Removes a copy made by `copyFixture`. */
export async function removeCopy(dir: string): Promise<void> {
  if (!dir.startsWith(WORK + "/")) throw new Error(`not a test copy: ${dir}`);
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) await removeCopy(p);
    else await fs.unlink(p);
  }
  await fs.rmdir(dir);
}
