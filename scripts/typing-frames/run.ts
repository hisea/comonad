#!/usr/bin/env bun
// Types into the packaged macOS app and checks every picture of its window for
// a row drawn without its colors. See docs/performance.md, "Typing: colors in
// every frame".
//
//   bun scripts/typing-frames/run.ts      package, then both files
//   --no-package              reuse .nsh/out/Comonad.app
//   --app <Comonad.app>       look at that build instead
//   --out <dir>               keep results and pictures there
//
// Exit status 1: a frame lost color. 2: the run says nothing (the screen was
// locked, the window was not in front, the typing did not arrive).

import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const here = import.meta.dirname;
const repo = path.resolve(here, "../..");

if (process.platform !== "darwin") {
  console.log("typing-frames: skipped, it needs macOS");
  process.exit(0);
}

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const option = (name: string, fallback: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};

function inconclusive(reason: string): never {
  console.error(`typing-frames: inconclusive, ${reason}`);
  process.exit(2);
}

const locked = () =>
  /<key>(IOConsoleLocked|CGSSessionScreenIsLocked)<\/key>\s*<true\/>/.test(
    execFileSync("ioreg", ["-n", "Root", "-d1", "-a"], { encoding: "utf8" }),
  );
if (locked()) inconclusive("the screen is locked: unlock it and run again");

const work = mkdtempSync(path.join(tmpdir(), "comonad-typing-"));
const out = path.resolve(option("out", path.join(work, "out")));
const given = option("app", "");
const app = path.join(path.resolve(given || path.join(repo, ".nsh/out/Comonad.app")), "Contents/MacOS/Comonad");
if (!flag("no-package") && !given) execFileSync("nsh", ["package", "--target", "macos", "--sign", "-"], { cwd: repo, stdio: "inherit" });
if (!existsSync(app)) throw new Error(`no packaged app at ${app}`);

const probe = path.join(work, "probe.dylib");
execFileSync("clang", [
  ...["-fobjc-arc", "-O2", "-framework", "Cocoa", "-framework", "QuartzCore"],
  ...["-dynamiclib", path.join(here, "probe.m"), "-o", probe],
]);

// Every line of both files has colored text, so a row without any has lost it.
const pad = (i: number, n: number) => String(i).padStart(n, "0");
const lines = (count: number, line: (i: number) => string) => Array.from({ length: count }, (_, i) => line(i) + "\n").join("");

// Buttons of the file's header, and a place in the text.
const SOURCE_VIEW = [1138, 57];
const EDIT = [1173, 57];
const TEXT = [600, 305];

const CASES = [
  {
    name: "note.md (260 lines)",
    file: "note.md",
    text: lines(260, (i) => `## heading ${pad(i, 3)} of the note`),
    clicks: [SOURCE_VIEW, EDIT, TEXT],
  },
  {
    name: "big.ts (26,000 lines)",
    file: "big.ts",
    text: lines(26_000, (i) => `const v${pad(i, 5)} = "s${pad(i, 5)}";`),
    clicks: [EDIT, TEXT],
  },
];

interface Result {
  captures: number;
  pictures: number;
  rows: number;
  fewestColored: number;
  typed: number;
  keysInFront: number;
  longestSampleGapMs: number;
  bad: { picture: number; keys: number; rows: number; first: number }[];
}

async function look(it: (typeof CASES)[number]): Promise<Result> {
  const dir = mkdtempSync(path.join(work, `${it.file}-`));
  const data = path.join(dir, "Library/Application Support/app.comonad");
  const folder = path.join(dir, "project");
  const to = path.join(out, it.file);
  for (const made of [data, folder, to]) mkdirSync(made, { recursive: true });
  writeFileSync(path.join(data, "settings.json"), JSON.stringify({ appearance: "dark" }));
  writeFileSync(path.join(folder, it.file), it.text);
  const plan = path.join(dir, "plan.json");
  const result = path.join(to, "result.json");
  rmSync(result, { force: true });
  writeFileSync(plan, JSON.stringify({ out: to, clicks: it.clicks }));
  const child = spawn(app, [path.join(folder, it.file)], {
    // Its own data directory, so a run never reads or writes the user's.
    env: { ...process.env, HOME: dir, CFFIXED_USER_HOME: dir, TF_PLAN: plan, DYLD_INSERT_LIBRARIES: probe },
    stdio: "ignore",
  });
  const timeout = setTimeout(() => child.kill("SIGKILL"), 120_000);
  await new Promise((resolve) => child.on("exit", resolve));
  clearTimeout(timeout);
  if (!existsSync(result)) throw new Error(`${it.name}: the app gave no result`);
  return JSON.parse(readFileSync(result, "utf8"));
}

// A display asleep or dimming changes every color.
spawn("caffeinate", ["-u", "-d", "-i", "-w", String(process.pid)], { stdio: "ignore" }).unref();
await new Promise((resolve) => setTimeout(resolve, 1_000));

let failed = false;
for (const it of CASES) {
  const r = await look(it);
  console.log(
    `${it.name}: ${r.captures} captures, ${r.pictures} different pictures, ${r.rows} rows, ` +
      `longest gap of the free sampler ${r.longestSampleGapMs.toFixed(0)} ms, ` +
      `${r.bad.length} pictures with a row missing color`,
  );
  for (const b of r.bad.slice(0, 12)) console.log(`  after key ${b.keys}: ${b.rows} rows, the first is row ${b.first}`);
  if (locked()) inconclusive("the screen was locked during the run");
  if (r.keysInFront < 10) inconclusive("the window was not in front: leave the machine alone while it runs");
  if (r.fewestColored === 0) inconclusive(`a row had no color to begin with: see ${out}/${it.file}/first.png`);
  if (r.typed < 60) inconclusive(`the typing did not arrive: see ${out}/${it.file}/last.png`);
  failed ||= r.bad.length > 0;
}
console.log(`pictures and results: ${out}`);
process.exit(failed ? 1 : 0);
