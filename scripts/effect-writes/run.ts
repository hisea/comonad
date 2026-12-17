#!/usr/bin/env bun
/**
 * Runs `nsh test` and fails when a test file logs more "a signal was written in
 * an effect" warnings than `baseline.json` allows.
 *
 * nsh gives tests no access to its log, and a test may not run a process of its
 * own, so the check reads the runtime's log from outside. The warning cannot be
 * driven to zero: nsh's own Editor component and a computed that is computed
 * again while an effect reads it raise it too (about 2,600 in a full run), and
 * the message does not say who wrote. What does tell an app write apart is the
 * count: an effect of the app that writes a signal does so once per instance it
 * mounts, which adds dozens to the files that mount it. So each file has a
 * ceiling, the count it had when the baseline was recorded plus a margin.
 *
 *   bun scripts/effect-writes/run.ts [nsh test arguments]    run and check
 *   bun scripts/effect-writes/run.ts --update [arguments]    run and record the counts
 *   bun scripts/effect-writes/run.ts --from run.log ...      check or record logs already made
 *                                                            (`--update` keeps the highest count of several)
 *
 * When a count rises: derive the value with `computed` or `linkedSignal`, or
 * move the write into the handler that causes it (README, "Writing tests"). Record a new baseline only for a new test file, or for a count
 * that rose because nsh's own warnings did.
 */

import { existsSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";

const WARNING = "a signal was written in an effect";
const baselineFile = join(import.meta.dir, "baseline.json");

/** How far above its recorded count a file may go: the nsh-made ones vary a little from run to run. */
export const margin = (recorded: number): number => Math.max(10, Math.ceil(recorded * 0.1));

/** What a file with no recorded count may log. */
const NEW_FILE_ALLOWANCE = 20;

/**
 * The warnings each test file logged. `nsh test` shows its files one by one,
 * the warnings of a file before its first result.
 */
export function countByFile(log: string): Record<string, number> {
  const counts: Record<string, number> = {};
  let pending = 0;
  for (const line of log.split("\n")) {
    if (line.includes(WARNING)) {
      pending++;
      continue;
    }
    const file = /^[✓✗○] (\S+\.test\.tsx?)\b/.exec(line)?.[1];
    if (file === undefined) continue;
    const key = file.toLowerCase();
    // The result lines print the first letter of the path in capitals.
    if (pending > 0) counts[key] = (counts[key] ?? 0) + pending;
    pending = 0;
  }
  return counts;
}

/** The files whose count is over what the baseline allows. */
export function overBaseline(
  counts: Record<string, number>,
  baseline: Record<string, number>,
): { file: string; count: number; allowed: number }[] {
  const over = [];
  for (const [file, count] of Object.entries(counts)) {
    const recorded = baseline[file];
    const allowed = recorded === undefined ? NEW_FILE_ALLOWANCE : recorded + margin(recorded);
    if (count > allowed) over.push({ file, count, allowed });
  }
  return over;
}

async function main() {
  const args = process.argv.slice(2);
  const update = args.includes("--update");
  const logs: string[] = [];
  const rest: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--update") continue;
    if (args[i] === "--from") logs.push(readFileSync(args[++i], "utf8"));
    else rest.push(args[i]);
  }

  let status = 0;
  if (logs.length === 0) {
    const run = Bun.spawn(["nsh", "test", ...rest], { stdout: "pipe", stderr: "pipe" });
    let text = "";
    const pump = async (stream: ReadableStream<Uint8Array>) => {
      const decoder = new TextDecoder();
      for await (const chunk of stream) {
        const piece = decoder.decode(chunk, { stream: true });
        text += piece;
        process.stdout.write(piece);
      }
    };
    await Promise.all([pump(run.stdout), pump(run.stderr)]);
    status = await run.exited;
    logs.push(text);
  }

  const runs = logs.map(countByFile);
  if (update) {
    const recorded: Record<string, number> = {};
    for (const counts of runs) for (const [file, n] of Object.entries(counts)) recorded[file] = Math.max(recorded[file] ?? 0, n);
    const sorted = Object.fromEntries(Object.entries(recorded).sort(([a], [b]) => a.localeCompare(b)));
    writeFileSync(baselineFile, JSON.stringify(sorted, null, 2) + "\n");
    console.log(`effect-writes: recorded ${Object.keys(sorted).length} files, ${Object.values(sorted).reduce((a, b) => a + b, 0)} warnings`);
    process.exit(status);
  }

  const baseline: Record<string, number> = existsSync(baselineFile) ? JSON.parse(readFileSync(baselineFile, "utf8")) : {};
  let failed = false;
  for (const counts of runs) {
    for (const { file, count, allowed } of overBaseline(counts, baseline)) {
      failed = true;
      console.error(`effect-writes: ${file} logged ${count} "${WARNING}" warnings; the baseline allows ${allowed}`);
    }
  }
  if (failed) {
    console.error(
      "effect-writes: an effect of the app writes a signal. Derive the value with computed or linkedSignal, or write it in the handler that causes it.",
    );
    process.exit(1);
  }
  console.log("effect-writes: no test file logs more warnings than its baseline");
  process.exit(status);
}

if (import.meta.main) await main();
