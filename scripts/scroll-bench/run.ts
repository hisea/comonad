#!/usr/bin/env bun
// Measures scrolling of the packaged macOS app with trackpad-shaped events,
// view by view. See docs/performance.md, "Scrolling".
//
//   bun scripts/scroll-bench/run.ts                 package, measure every view in both themes
//   bun scripts/scroll-bench/run.ts --check         the same, and fail a view over its frame budget
//   --views ts,diff-unified   --themes light,dark   --runs 3 (the default)
//   --max-wait <min>        how long to wait for a quiet machine before refusing (default 30)
//   --no-package              reuse .nsh/out/Comonad.app
//   --app <Comonad.app>       measure that build instead
//   --sample                  also write a `sample` profile of each scroll
//   --out <dir>               keep results and screenshots there

import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, openSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, loadavg, tmpdir } from "node:os";
import path from "node:path";
import { type Fixtures, makeFixtures } from "./fixtures";

const here = import.meta.dirname;
const repo = path.resolve(here, "../..");

if (process.platform !== "darwin") {
  console.log("scroll-bench: skipped, it needs macOS");
  process.exit(0);
}

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const option = (name: string, fallback: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};

/** The run says nothing about the app: the screen, the window or the machine was in the way. */
function inconclusive(reason: string): never {
  console.error(`scroll-bench: inconclusive, ${reason}`);
  process.exit(2);
}

// Frames of a locked screen are never presented, so there is nothing to measure.
if (/<key>IOConsoleLocked<\/key>\s*<true\/>/.test(execFileSync("ioreg", ["-n", "Root", "-d1", "-a"], { encoding: "utf8" }))) {
  inconclusive("the screen is locked: unlock it and run again");
}

// A busy machine drops frames whatever the app does, so a run only starts when
// the 1-minute load average is under this.
// (--max-load raises it, to profile on a busy machine: such numbers are not to be recorded.)
const MAX_LOAD = Number(option("max-load", "4"));
const maxWaitMs = Number(option("max-wait", "30")) * 60_000;

/** Waits for a quiet machine, for at most `--max-wait` in all; a run that cannot get one is refused. */
let waitedMs = 0;
async function quietMachine(): Promise<void> {
  let warned = false;
  while (loadavg()[0] >= MAX_LOAD) {
    if (waitedMs >= maxWaitMs) {
      inconclusive(`the load average stayed at ${loadavg()[0].toFixed(1)}, not under ${MAX_LOAD}: stop other builds and run again`);
    }
    if (!warned) console.warn(`scroll-bench: warning, the load average is ${loadavg()[0].toFixed(1)}; waiting until it is under ${MAX_LOAD}`);
    warned = true;
    await new Promise((resolve) => setTimeout(resolve, 5_000));
    waitedMs += 5_000;
  }
}

type Step = Record<string, unknown>;

interface View {
  name: string;
  /** What the app is opened with, and the fixture it needs (none for the control). */
  fixture?: keyof Fixtures;
  open: (f: Fixtures) => string;
  /** The steps that bring the app to the view, after it is idle. */
  reach: Step[];
  /** Where the pointer is while scrolling, in points of a 1400x900 content area. */
  at: { x: number; y: number };
  /** Points per event at the fastest; a flick of this travels about 65 times it. */
  peak?: number;
}

const key = (chars: string, code: number, ...mods: string[]): Step => ({ op: "key", key: chars, code, mods });
const idle: Step = { op: "idle", quiet: 700 };
const changesPanel: Step[] = [{ op: "click", x: 1222, y: 20 }, idle];
const openDiff = [...changesPanel, { op: "click", x: 1180, y: 153 }, idle];

const VIEWS: View[] = [
  { name: "ts", fixture: "ts", open: (f) => f.ts, reach: [], at: { x: 500, y: 450 } },
  { name: "rust", fixture: "rs", open: (f) => f.rs, reach: [], at: { x: 500, y: 450 } },
  { name: "annotated", fixture: "annotated", open: (f) => f.annotated, reach: [], at: { x: 500, y: 450 } },
  { name: "markdown", fixture: "markdown", open: (f) => f.markdown, reach: [], at: { x: 500, y: 450 } },
  {
    name: "markdown-split",
    fixture: "markdown",
    open: (f) => f.markdown,
    reach: [key("k", 40, "cmd"), key("v", 9), idle],
    at: { x: 560, y: 450 },
  },
  { name: "diff-unified", fixture: "diff", open: (f) => f.diff, reach: openDiff, at: { x: 500, y: 450 } },
  {
    name: "diff-side-by-side",
    fixture: "diff",
    open: (f) => f.diff,
    // Two changes of view: to the diff, then from unified to side by side.
    reach: [...openDiff, { op: "changed" }, { op: "remember" }, { op: "click", x: 1043, y: 57 }, idle],
    at: { x: 500, y: 450 },
  },
  { name: "tree", fixture: "tree", open: (f) => f.tree, reach: [], at: { x: 120, y: 450 } },
  {
    name: "quick-open",
    fixture: "quickOpen",
    open: (f) => f.quickOpen,
    // The index of 100,000 paths takes a moment to fill.
    reach: [{ op: "sleep", ms: 4000 }, key("p", 35, "cmd"), idle, key("c", 8), { op: "sleep", ms: 2500 }],
    at: { x: 700, y: 300 },
    peak: 16,
  },
  { name: "changes", fixture: "changes", open: (f) => f.changes, reach: changesPanel, at: { x: 1250, y: 450 } },
];

const names = option("views", ["control", ...VIEWS.map((v) => v.name)].join(",")).split(",");
const themes = option("themes", "light,dark").split(",");
const runs = Number(option("runs", "3"));
const views = VIEWS.filter((v) => names.includes(v.name));

const work = mkdtempSync(path.join(tmpdir(), "comonad-scroll-bench-"));
const out = path.resolve(option("out", path.join(work, "out")));
mkdirSync(out, { recursive: true });

const userData = path.join(homedir(), "Library/Application Support/app.comonad/annotations");
// --app measures another build (a package of an earlier commit, to compare).
const given = option("app", "");
const app = path.join(path.resolve(given || path.join(repo, ".nsh/out/Comonad.app")), "Contents/MacOS/Comonad");
if (!flag("no-package") && !given) execFileSync("nsh", ["package", "--target", "macos", "--sign", "-"], { cwd: repo, stdio: "inherit" });
if (!existsSync(app)) throw new Error(`no packaged app at ${app}`);

const probe = path.join(work, "probe.dylib");
const control = path.join(work, "control");
const clang = ["-fobjc-arc", "-O2", "-framework", "Cocoa", "-framework", "QuartzCore"];
execFileSync("clang", [...clang, "-dynamiclib", path.join(here, "probe.m"), "-o", probe]);
execFileSync("clang", [...clang, path.join(here, "control.m"), "-o", control]);

console.log("scroll-bench: making fixtures");
const fixtures = makeFixtures(
  mkdtempSync(path.join(work, "fixtures-")),
  new Set(views.flatMap((v) => (v.fixture ? [v.fixture] : []))),
);

// The display must be awake for the display link to tick.
const awake = spawn("caffeinate", ["-u", "-d", "-i", "-w", String(process.pid)], { stdio: "ignore" });
awake.unref();

interface Scroll {
  refreshMs: number;
  seconds: number;
  gap: Record<"n" | "p50" | "p95" | "p99" | "max", number>;
  turn: Record<"n" | "p50" | "p95" | "p99" | "max", number>;
  latePct: number;
  layerDisplays: number;
  cpuMs: number;
  gestureEvents: number;
  momentumEvents: number;
  /** The window was key, visible and unlocked before and after, as macOS reports it. */
  foreground: boolean;
  /** Frames in which the NSScrollView under the pointer moved; the app has none, only the control. */
  movedFrames: number;
  /** One more flick after the measured ones changed the picture under the pointer. */
  contentMoved: boolean;
  /** The turns over 16 ms: when they ended, in seconds since the first flick, and how long they took (ms). */
  longTurns: { at: number; ms: number; cpuMs: number }[];
}

interface Result {
  scale: number;
  refreshHz: number;
  foreground: boolean;
  scrolls: Scroll[];
  /** For each change of view on the way, whether the picture under the pointer changed. */
  transitions: boolean[];
}

async function launch(view: View | null, theme: string, run: number): Promise<Result> {
  const name = view?.name ?? "control";
  const dir = mkdtempSync(path.join(work, `${name}-`));
  const data = path.join(dir, "Library/Application Support/app.comonad");
  mkdirSync(path.join(data, "annotations"), { recursive: true });
  writeFileSync(path.join(data, "settings.json"), JSON.stringify({ appearance: theme }));
  if (view?.fixture === "annotated") {
    writeFileSync(path.join(data, "annotations", fixtures.annotationStore.name), fixtures.annotationStore.content);
  }
  const tag = `${name}-${theme}-${run}`;
  const pidFile = path.join(dir, "pid");
  const at = view?.at ?? { x: 700, y: 450 };
  // A view that is reached by input must look different from what was there.
  const reach = view?.reach.length ? [{ op: "remember" }, ...view.reach, { op: "changed" }] : [];
  const steps: Step[] = [
    idle,
    ...reach.map((step) => (step.op === "remember" || step.op === "changed" ? { ...step, ...at } : step)),
    // Highlighting arrives from a thread of its own, after the text.
    { op: "sleep", ms: 1500 },
    idle,
    { op: "shot", path: path.join(out, `${tag}.png`) },
    { op: "mark", path: pidFile },
    { op: "scroll", ...at, peak: view?.peak ?? 40, flicks: 4 },
    { op: "shot", path: path.join(out, `${tag}-after.png`) },
  ];
  const plan = path.join(dir, "plan.json");
  const result = path.join(out, `${tag}.json`);
  rmSync(result, { force: true });
  writeFileSync(plan, JSON.stringify({ out: result, width: 1400, height: 900, steps }));
  const child = spawn(view ? app : control, view ? [view.open(fixtures)] : [], {
    // nsh finds the app's data directory from HOME, AppKit and WebKit from
    // CFFIXED_USER_HOME: both, so a run never reads or writes the user's own.
    env: { ...process.env, HOME: dir, CFFIXED_USER_HOME: dir, SB_PLAN: plan, DYLD_INSERT_LIBRARIES: probe },
    stdio: ["ignore", "ignore", flag("log") ? openSync(path.join(out, `${tag}.log`), "w") : "ignore"],
  });
  let sampler: ReturnType<typeof spawn> | undefined;
  const watch = setInterval(() => {
    if (!flag("sample") || sampler || !existsSync(pidFile)) return;
    sampler = spawn("sample", [String(child.pid), "5", "-file", path.join(out, `${tag}.sample.txt`)], { stdio: "ignore" });
  }, 50);
  const timeout = setTimeout(() => child.kill("SIGKILL"), 120_000);
  await new Promise((resolve) => child.on("exit", resolve));
  clearTimeout(timeout);
  clearInterval(watch);
  if (sampler) await new Promise((resolve) => (sampler!.exitCode === null ? sampler!.on("exit", resolve) : resolve(0)));
  if (!existsSync(result)) throw new Error(`${tag}: the app gave no result`);
  // Never the user's own data directory: nothing there may name a bench folder.
  if (existsSync(userData) && readdirSync(userData).some((f) => f.includes(path.basename(work)))) {
    throw new Error(`${tag}: the app wrote into ${userData}, not the run's own directory`);
  }
  return JSON.parse(readFileSync(result, "utf8"));
}

/** The run whose p95 work per turn is the median, so one noisy run does not decide. */
function median(results: Result[]): Result {
  const sorted = [...results].sort((a, b) => a.scrolls[0].turn.p95 - b.scrolls[0].turn.p95);
  return sorted[Math.floor(sorted.length / 2)];
}

interface Row {
  view: string;
  theme: string;
  p50: number;
  p95: number;
  max: number;
  late: number;
  work95: number;
  workMax: number;
  frames: number;
  cpu: number;
}

const budgets: { headroom: string; views: Record<string, Budget> } = JSON.parse(
  readFileSync(path.join(here, "budgets.json"), "utf8"),
);

interface Budget {
  /** The 95th percentile frame gap, in ms. */
  gapP95: number;
  /** Main-thread CPU time over the whole scroll, in ms. */
  cpuMs?: number;
  /** The share of frame gaps over one refresh interval, in percent. */
  latePct: number;
  /** The 95th percentile and the longest main-thread turn while scrolling, in ms. */
  turnP95?: number;
  turnMax?: number;
}

const rows: Row[] = [];
const failures: string[] = [];
let note = "";
// --check always measures the control, and first: if an empty scroll view
// misses the frame budget, the machine or the harness is the limit, not the app.
const targets: (View | null)[] = [...(names.includes("control") || flag("check") ? [null] : []), ...views];
for (const view of targets) {
  for (const theme of view ? themes : [themes[0]]) {
    const results: Result[] = [];
    for (let run = 0; run < runs; run++) {
      // Packaging and the fixtures raise the load too.
      await quietMachine();
      const result = await launch(view, theme, run);
      if (!result.foreground || !result.scrolls[0]?.foreground) {
        inconclusive(`${view?.name ?? "control"} ${theme}: the window was not in the foreground; leave the screen alone while it runs`);
      }
      // A scroll of the wrong place or view would pass any budget.
      const where = `${view?.name ?? "control"} ${theme}`;
      const moved = view ? result.scrolls[0].contentMoved : result.scrolls[0].movedFrames >= 20;
      if (!view && !moved) inconclusive("the control did not scroll");
      if (!moved) failures.push(`${where}: nothing under the pointer moved`);
      if (result.transitions.includes(false)) failures.push(`${where}: the steps to the view did not change the picture`);
      results.push(result);
    }
    const r = median(results);
    const s = r.scrolls[0];
    const name = view?.name ?? "control";
    note = `${r.refreshHz} Hz, ${r.scale}x, window in the foreground`;
    const row = {
      view: name,
      theme,
      p50: s.gap.p50,
      p95: s.gap.p95,
      max: s.gap.max,
      late: s.latePct,
      work95: s.turn.p95,
      workMax: s.turn.max,
      frames: s.layerDisplays,
      cpu: s.cpuMs,
    };
    for (const [run, result] of results.entries()) {
      for (const t of result.scrolls[0].longTurns) {
        console.log(`  long turn, run ${run}: ${t.ms.toFixed(1)} ms (${t.cpuMs.toFixed(1)} ms CPU) at ${t.at.toFixed(2)} s`);
      }
    }
    rows.push(row);
    console.log(
      `${name.padEnd(18)} ${theme.padEnd(5)} gap ${s.gap.p50.toFixed(1)}/${s.gap.p95.toFixed(1)}/${s.gap.max.toFixed(1)} ms, ` +
        `late ${s.latePct.toFixed(2)}%, turn p95 ${s.turn.p95.toFixed(2)} max ${s.turn.max.toFixed(1)} ms, ` +
        `main CPU ${s.cpuMs.toFixed(0)} ms, ${s.layerDisplays} layer draws, events ${s.gestureEvents}+${s.momentumEvents}`,
    );
    // Events that never arrive, or a view that never redraws, would pass any budget.
    if (s.gestureEvents + s.momentumEvents < 400) failures.push(`${name} ${theme}: only ${s.gestureEvents + s.momentumEvents} events arrived`);
    if (view && s.layerDisplays < 20) failures.push(`${name} ${theme}: the view barely drew (${s.layerDisplays} layers), it did not scroll`);
    const budget = budgets.views[name];
    if (flag("check") && !budget) failures.push(`${name}: no budget in budgets.json`);
    if (flag("check") && budget) {
      const over = [
        s.gap.p95 > budget.gapP95 && `gap p95 ${s.gap.p95.toFixed(1)} > ${budget.gapP95} ms`,
        s.cpuMs > (budget.cpuMs ?? Infinity) && `main CPU ${s.cpuMs.toFixed(0)} > ${budget.cpuMs} ms`,
        s.latePct > budget.latePct && `late ${s.latePct.toFixed(2)}% > ${budget.latePct}%`,
        s.turn.p95 > (budget.turnP95 ?? Infinity) && `turn p95 ${s.turn.p95.toFixed(2)} > ${budget.turnP95} ms`,
        s.turn.max > (budget.turnMax ?? Infinity) && `turn max ${s.turn.max.toFixed(1)} > ${budget.turnMax} ms`,
      ].filter(Boolean);
      if (over.length && !view) inconclusive(`the control missed its budget: ${over.join(", ")}`);
      if (over.length) failures.push(`${name} ${theme}: ${over.join(", ")}`);
    }
  }
}

const load = loadavg()[0].toFixed(1);
console.log(`\n${note}, load average ${load}`);
console.log("| view | theme | p50 | p95 | max | late % | turn p95 | turn max | main CPU ms |");
console.log("|---|---|---|---|---|---|---|---|---|");
for (const r of rows) {
  console.log(
    `| ${r.view} | ${r.theme} | ${r.p50.toFixed(1)} | ${r.p95.toFixed(1)} | ${r.max.toFixed(1)} | ${r.late.toFixed(2)} | ${r.work95.toFixed(2)} | ${r.workMax.toFixed(1)} | ${r.cpu.toFixed(0)} |`,
  );
}
writeFileSync(path.join(out, "summary.json"), JSON.stringify({ note, load, rows }, null, 2));
// The fixtures are large; what was asked to be kept is in `out`.
if (option("out", "")) spawnSync("rm", ["-rf", work]);
else console.log(`results and screenshots: ${out}`);
if (failures.length) {
  console.error(`\nscroll-bench failed:\n  ${failures.join("\n  ")}`);
  process.exit(1);
}
process.exit(0);
