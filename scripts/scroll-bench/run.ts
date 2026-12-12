#!/usr/bin/env bun
// Measures scrolling of the packaged macOS app with trackpad-shaped events,
// view by view. See docs/performance.md, "Scrolling".
//
//   bun scripts/scroll-bench/run.ts                 package, measure every view in both themes
//   bun scripts/scroll-bench/run.ts --check         the same, and fail a view over its frame budget
//   --views ts,diff-unified   --themes light,dark   --runs 3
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
const changesPanel: Step[] = [{ op: "click", x: 1262, y: 22 }, idle];
const openDiff = [...changesPanel, { op: "click", x: 1180, y: 118 }, idle];

const VIEWS: View[] = [
  { name: "ts", fixture: "ts", open: (f) => f.ts, reach: [], at: { x: 800, y: 450 } },
  { name: "rust", fixture: "rs", open: (f) => f.rs, reach: [], at: { x: 800, y: 450 } },
  { name: "annotated", fixture: "annotated", open: (f) => f.annotated, reach: [], at: { x: 800, y: 450 } },
  { name: "markdown", fixture: "markdown", open: (f) => f.markdown, reach: [], at: { x: 800, y: 450 } },
  {
    name: "markdown-split",
    fixture: "markdown",
    open: (f) => f.markdown,
    reach: [key("k", 40, "cmd"), key("v", 9), idle],
    at: { x: 560, y: 450 },
  },
  { name: "diff-unified", fixture: "diff", open: (f) => f.diff, reach: openDiff, at: { x: 700, y: 450 } },
  {
    name: "diff-side-by-side",
    fixture: "diff",
    open: (f) => f.diff,
    reach: [...openDiff, { op: "click", x: 1056, y: 92 }, idle],
    at: { x: 800, y: 450 },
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
const runs = Number(option("runs", "1"));
const views = VIEWS.filter((v) => names.includes(v.name));

const work = mkdtempSync(path.join(tmpdir(), "comonad-scroll-bench-"));
const out = path.resolve(option("out", path.join(work, "out")));
mkdirSync(out, { recursive: true });

const userData = path.join(homedir(), "Library/Application Support/app.comonad/annotations");
// --app measures another build (a package of an earlier commit, to compare).
const given = option("app", "");
const app = path.join(path.resolve(given || path.join(repo, ".nsh/out/Comonad.app")), "Contents/MacOS/Comonad");
if (!flag("no-package") && !given) execFileSync("nsh", ["package", "--target", "macos"], { cwd: repo, stdio: "inherit" });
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
}

interface Result {
  scale: number;
  refreshHz: number;
  visible: boolean;
  scrolls: Scroll[];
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
  const steps: Step[] = [
    idle,
    ...(view?.reach ?? []),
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
  cpuMs: number;
  /** The share of frames more than half a refresh late, in percent. */
  latePct: number;
  /** The 95th percentile and the longest main-thread turn while scrolling, in ms. */
  turnP95: number;
  turnMax: number;
}

const rows: Row[] = [];
const failures: string[] = [];
let note = "";
const targets: (View | null)[] = [...(names.includes("control") ? [null] : []), ...views];
for (const view of targets) {
  for (const theme of view ? themes : [themes[0]]) {
    const results: Result[] = [];
    for (let run = 0; run < runs; run++) results.push(await launch(view, theme, run));
    const r = median(results);
    const s = r.scrolls[0];
    const name = view?.name ?? "control";
    note = `${r.refreshHz} Hz, ${r.scale}x, window ${r.visible ? "visible" : "NOT visible (locked screen or covered)"}`;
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
    if (flag("check") && budget) {
      const over = [
        s.gap.p95 > budget.gapP95 && `gap p95 ${s.gap.p95.toFixed(1)} > ${budget.gapP95} ms`,
        s.cpuMs > budget.cpuMs && `main CPU ${s.cpuMs.toFixed(0)} > ${budget.cpuMs} ms`,
        s.latePct > budget.latePct && `late ${s.latePct.toFixed(2)}% > ${budget.latePct}%`,
        s.turn.p95 > budget.turnP95 && `turn p95 ${s.turn.p95.toFixed(2)} > ${budget.turnP95} ms`,
        s.turn.max > budget.turnMax && `turn max ${s.turn.max.toFixed(1)} > ${budget.turnMax} ms`,
      ].filter(Boolean);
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
