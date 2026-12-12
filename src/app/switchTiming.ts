// How long a worktree switch takes, measured while it happens so a test can
// hold it to its budget: the click handler's own time, and the longest the
// app's main thread was busy in one go from the click until the new folder's
// tree and changes showed. Only a test's params arm it (`switchBudgetMs`);
// a person's window, and a package, measure nothing.

import { host } from "nsh";

/** The click handler's budget: the folder shows in the frame of the choice. */
export const HANDLER_BUDGET_MS = 16;

/** How often the measurement timer ticks, in milliseconds. */
const TICK_MS = 4;

/** A switch that never settles (a cancelled one) stops being measured here. */
const CAP_MS = 10_000;

interface Running {
  started: number;
  handlerMs: number | null;
  lastTick: number;
  longest: number;
  cap: ReturnType<typeof setTimeout>;
}

function readBudget(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.round(value) : null;
}

const budget = readBudget(host.params?.switchBudgetMs);
const restoreDelay = readBudget(host.params?.restoreDelayMs);
let running: Running | null = null;
let timer: ReturnType<typeof setInterval> | undefined;

/**
 * Waits before a switch's restored file is asked for, when a test's params say
 * so (`restoreDelayMs`): the time in which the reader can choose something else.
 */
export function holdRestore(): Promise<void> {
  if (restoreDelay === null) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, restoreDelay));
}

/** Whether a test asked for the switch to be held to its budget. */
export function switchMeasured(): boolean {
  return budget !== null;
}

/** The budget a test gave, in milliseconds, or `null` when it gave none. */
export function switchBudget(): number | null {
  return budget;
}

/**
 * Measures a switch: `handler` sets the folder. Without a budget the handler
 * runs as it is, and nothing is timed.
 */
export function measureSwitch(handler: () => Promise<boolean>): Promise<boolean> {
  if (budget === null) return handler();
  // A switch that never settled before this one leaves its timer behind.
  cancelSwitch();
  const started = performance.now();
  running = {
    started,
    handlerMs: null,
    lastTick: started,
    longest: 0,
    cap: setTimeout(() => settle(), CAP_MS),
  };
  timer = setInterval(tick, TICK_MS);
  return handler().then((done) => {
    if (running) running.handlerMs = performance.now() - started;
    return done;
  });
}

/**
 * The new folder's tree and changes are on screen: the switch is over. The
 * numbers are logged, and a budget that was missed throws in the app, which
 * fails the test that asked for it.
 */
export function switchSettled(): void {
  settle();
}

/** The switch was called off (unsaved changes kept): nothing more is measured. */
export function cancelSwitch(): void {
  const switched = running;
  if (!switched) return;
  running = null;
  clearInterval(timer);
  timer = undefined;
  clearTimeout(switched.cap);
}

function tick(): void {
  if (!running) return;
  const now = performance.now();
  const gap = now - running.lastTick;
  running.lastTick = now;
  running.longest = Math.max(running.longest, gap - TICK_MS);
}

function settle(): void {
  const switched = running;
  if (!switched || budget === null) return;
  running = null;
  clearInterval(timer);
  timer = undefined;
  clearTimeout(switched.cap);
  const handlerMs = switched.handlerMs ?? performance.now() - switched.started;
  const longestTaskMs = Math.round(switched.longest);
  console.log(`worktree switch: handler ${handlerMs.toFixed(1)} ms, longest main-thread task ${longestTaskMs} ms`);
  const over: string[] = [];
  if (handlerMs > HANDLER_BUDGET_MS) over.push(`the click handler took ${handlerMs.toFixed(1)} ms (budget ${HANDLER_BUDGET_MS})`);
  if (longestTaskMs > budget) over.push(`a main-thread task took ${longestTaskMs} ms (budget ${budget})`);
  if (over.length > 0) {
    // Thrown from a timer of its own: the app reports an exception, and the
    // test that asked for the budget fails with the numbers.
    setTimeout(() => {
      throw new Error(`worktree switch too slow: ${over.join(", ")}`);
    }, 0);
  }
}
