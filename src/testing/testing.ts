// The shared test helpers: copies of the fixtures, waiting on a condition and
// timing budgets. README.md, "Writing tests", says how to use them.
//
// Test files run in parallel, so each test works on a copy of its own.
//
// Tests run under the app's capabilities, and nsh 0.9.0 grants nothing to a
// relative `fs.write` root, nor gives headless runs a data directory: the copies
// go to `/tmp/comonad-tests`, the one write root `nsh.json` adds for them. The
// app itself never writes there.

import { expect, open as openApp, test as declareTest } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import process from "process";

// Waiting. A machine running two full suites takes many times longer than a
// quiet one to deliver a watcher's event or finish a background load, so a test
// waits for the condition itself, and the timeouts only bound a real failure.

/** How long a wait for a condition lasts before the test fails. */
export const WAIT_TIMEOUT = 30_000;

/** How long one test may take (nsh's own default is 30 seconds). */
export const TEST_TIMEOUT = 180_000;

/** `nsh/test`'s `test`, with `TEST_TIMEOUT`. */
export function test(name: string, body: () => void | Promise<void>, timeout: number = TEST_TIMEOUT): void {
  declareTest(name, body as () => void, timeout);
}

type App = Awaited<ReturnType<typeof openApp>>;

/**
 * `nsh/test`'s `open`, for an app that may still be loading: `waitFor` and
 * `waitUntil` last `WAIT_TIMEOUT` unless told otherwise, and `press` and
 * `rightClick` wait for their target to show.
 */
export async function open(...args: Parameters<typeof openApp>): Promise<App> {
  const app = await openApp(...args);
  const waitForView = app.waitFor.bind(app);
  const waitUntil = app.waitUntil.bind(app);
  app.waitFor = (selector, options) => waitForView(selector, { timeout: WAIT_TIMEOUT, ...options });
  app.waitUntil = (condition, options) => waitUntil(condition, { timeout: WAIT_TIMEOUT, ...options });
  const press = app.press.bind(app);
  app.press = async (selector, options) => {
    await app.waitFor(selector);
    await press(selector, options);
  };
  const rightClick = app.rightClick.bind(app);
  app.rightClick = async (selector, ...rest) => {
    await app.waitFor(selector);
    await rightClick(selector, ...rest);
  };
  return app;
}

/**
 * Resolves once `condition` holds: for what `app.waitFor` and `app.waitUntil`
 * cannot say, such as a file's content on disk. With `app`, the app runs
 * between two looks. `every` is the time between two looks: shorter when the
 * wait itself is being timed.
 */
export async function waitFor(
  condition: () => boolean | Promise<boolean>,
  {
    app,
    timeout = WAIT_TIMEOUT,
    every = 10,
    what = "the condition",
  }: { app?: App; timeout?: number; every?: number; what?: string } = {},
): Promise<void> {
  const end = Date.now() + timeout;
  for (;;) {
    if (await condition()) return;
    if (Date.now() >= end) throw new Error(`${what} never held in ${timeout} ms`);
    if (app) await app.wait(every);
    else await elapse(every);
  }
}

// The only fixed waits. A test that waits for something to happen uses
// `waitFor`; these are for when there is nothing to wait for, and
// lint.test.ts fails a test file that sleeps any other way.

/**
 * Lets `ms` of real time pass, where time itself is what the test needs: an
 * mtime that differs from the last one, or a fake that answers slowly.
 */
export function elapse(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Lets what is queued run. */
export function tick(): Promise<void> {
  return elapse(0);
}

/**
 * Fails if `condition` stops holding during `ms`: for showing that something
 * does *not* happen. With `app`, the app runs meanwhile.
 */
export async function expectStays(
  condition: () => boolean | Promise<boolean>,
  { app, ms = 300, what = "the condition" }: { app?: App; ms?: number; what?: string } = {},
): Promise<void> {
  const end = Date.now() + ms;
  for (;;) {
    if (!(await condition())) throw new Error(`${what} stopped holding within ${ms} ms`);
    if (Date.now() >= end) return;
    if (app) await app.wait(20);
    else await elapse(20);
  }
}

/**
 * Gives the app `ms` to take in an input that shows nothing once it is done: a
 * key, a caret's jump, the focus moving. Where something does show, wait for
 * that instead.
 */
export async function afterInput(app: App, ms = 100): Promise<void> {
  await app.wait(ms);
}

/** Lets a host's animations end before a screenshot, which nothing reports. */
export async function settleForScreenshot(app: App): Promise<void> {
  await app.wait(800);
}

/** Waits out the double-click time, so that the next press is a single one. */
export async function pastDoubleClick(app: App): Promise<void> {
  await app.wait(600);
}

/**
 * Calls `refresh` (the vault's) until what its reports add up to satisfies
 * `done`: the watcher may report one change's parts in separate refreshes.
 */
export async function refreshUntil<C extends { entries: unknown[]; removed: string[] }>(
  refresh: () => Promise<C>,
  done: (change: C) => boolean,
): Promise<C> {
  let total: C | undefined;
  await waitFor(
    async () => {
      const next = await refresh();
      total = total
        ? { ...next, entries: total.entries.concat(next.entries), removed: total.removed.concat(next.removed) }
        : next;
      return done(total);
    },
    { what: "the vault following the change" },
  );
  return total!;
}

// Timing. A budget is a product requirement, stated for a quiet machine:
// `COMONAD_PERF_STRICT=1 nsh test` holds the code to it exactly. By default the
// limit is `PERF_HEADROOM` times the budget, since other work on the machine
// slows the code under test too.

export const PERF_STRICT = process.env.COMONAD_PERF_STRICT === "1";

export const PERF_HEADROOM = PERF_STRICT ? 1 : 2;

/** Fails unless `ms` is within `budgetMs` (times `PERF_HEADROOM`), and says both. */
export function expectWithinBudget(label: string, ms: number, budgetMs: number): void {
  const limit = budgetMs * PERF_HEADROOM;
  console.log(`${label}: ${ms.toFixed(1)} ms (budget ${budgetMs} ms, limit ${limit} ms)`);
  expect(ms).toBeLessThan(limit);
}

/** Starts a clock: the function returned says the milliseconds since. */
export function stopwatch(): () => number {
  const start = performance.now();
  return () => performance.now() - start;
}

/** The milliseconds `run` takes, and what it returns. */
export async function timed<T>(run: () => T | Promise<T>): Promise<{ ms: number; result: T }> {
  const elapsed = stopwatch();
  const result = await run();
  return { ms: elapsed(), result };
}

/**
 * How long a budget's sampling goes on while the machine is too busy to meet
 * it. Other work only ever adds time: code within its budget gets under the
 * limit in some quieter moment, and code over it never does.
 */
export const PERF_PATIENCE = 60_000;

/**
 * The fastest of `runs` timed runs of `run`, after `warmup` untimed ones: the
 * one that shows the code's own cost. `reset` puts things back before each run
 * and is not timed. With `within`, the budget the result is for, the runs go on
 * while none is under its limit, for up to `PERF_PATIENCE`.
 */
export async function bestOf<T>(
  run: () => T | Promise<T>,
  { runs = 5, warmup = 1, reset, within }: { runs?: number; warmup?: number; reset?: () => unknown; within?: number } = {},
): Promise<{ ms: number; result: T }> {
  for (let i = 0; i < warmup; i++) {
    await reset?.();
    await run();
  }
  let best: { ms: number; result: T } | undefined;
  const waited = stopwatch();
  for (;;) {
    for (let i = 0; i < runs; i++) {
      await reset?.();
      const next = await timed(run);
      if (!best || next.ms < best.ms) best = next;
    }
    if (within === undefined || best!.ms < within * PERF_HEADROOM || waited() >= PERF_PATIENCE) return best!;
    await elapse(500);
  }
}

/** The median of `samples`: for a cost paid on every keystroke. */
export function median(samples: readonly number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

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

/**
 * Removes a copy made by `copyFixture`. An app disposed a moment ago can still
 * be writing into it (the annotation store keeps its file outside the folder,
 * but a data directory does not), so a folder that is not empty when it is
 * removed is tried again until the writes are over, for up to `WAIT_TIMEOUT`.
 */
export async function removeCopy(dir: string): Promise<void> {
  if (!dir.startsWith(WORK + "/")) throw new Error(`not a test copy: ${dir}`);
  const end = Date.now() + WAIT_TIMEOUT;
  for (;;) {
    try {
      await removeTree(dir);
      return;
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === "ENOENT") return;
      if (Date.now() >= end) throw e;
      await elapse(100);
    }
  }
}

/** Removes `dir` and everything under it. */
async function removeTree(dir: string): Promise<void> {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch (e) {
    if ((e as { code?: string }).code !== "ENOENT") throw e;
    return;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) await removeTree(p);
    else {
      try {
        await fs.unlink(p);
      } catch (error) {
        if ((error as { code?: string }).code !== "ENOENT") throw error;
      }
    }
  }
  await fs.rmdir(dir);
}
