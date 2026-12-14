import { afterAll, beforeAll, expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { GitRepo } from "comonad-native";
import {
  removeCopy,
  WORK,
  open,
  test,
  bestOf,
  expectWithinBudget,
  PERF_HEADROOM,
  waitFor,
  stopwatch,
} from "../testing/testing";

// The worktree switch at the scale the owner reported it: a main worktree and
// five linked ones (two beside the repository, three agent worktrees under
// `.operad-worktrees`), 3,000 files and an Obsidian vault in each, with
// uncommitted changes everywhere. The click must answer in a frame, the
// window must never sit on a long task, and going back to a worktree shown
// before must show its tree at once.

/** Files in each worktree. */
const FILES = 3000;
/** Linked worktrees beside the repository. */
const NORMAL = 2;
/** Agent worktrees under `.operad-worktrees`. */
const AGENT = 3;

/** The picker's rows for 3,000 paths and six worktrees: well under the budget even headless. */
const PICKER_BUDGET_MS = 3000;
/** The switch's step, macOS input and the settle included. */
const SWITCH_BUDGET_MS = 2000;

/**
 * The fixture's one home: the headless run builds it (the native module runs
 * in the test's engine there), and a later `--target macos` run, whose test
 * file cannot reach the module, reuses it. Run the test headless once before
 * running it on the host.
 */
const FIXTURE = path.join(WORK, `switch-${FILES}-${NORMAL}-${AGENT}`);
/** The fixture's resolved path (`/private/tmp` for `/tmp` on macOS), as git reports it. */
const RESOLVED = `${FIXTURE}.root`;

let root = "";
let data = "";

const agent = (index: number) => path.join(`${root}-worktrees`, ".operad-worktrees", `agent-${index}`);
const normal = (index: number) => path.join(`${root}-worktrees`, `wt-${index}`);

beforeAll(async () => {
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  data = path.join(WORK, `switch-data-${stamp}`);
  await fs.mkdir(data, { recursive: true });
  // Another run of the suite may be building the same fixture: one builds, the
  // others wait for it. RESOLVED is written last, so its presence says the
  // fixture is complete.
  const lock = `${FIXTURE}.lock`;
  await waitFor(() => fs.mkdir(lock).then(() => true, () => false), { timeout: 200_000, what: `the lock ${lock}` });
  try {
    if (await fs.stat(RESOLVED).catch(() => null)) {
      root = (await fs.readFile(RESOLVED, "utf8")).trim();
    } else {
      root = await GitRepo.fixtureSwitch(FIXTURE, FILES, NORMAL, AGENT);
      await fs.writeFile(RESOLVED, `${root}\n`);
    }
  } finally {
    await fs.rmdir(lock);
  }
}, 240_000);

afterAll(async () => {
  await removeCopy(data);
});

/** Opens `file` (relative, "/") as a reader does: Quick Open, type, Enter. */
async function openFile(app: Awaited<ReturnType<typeof open>>, file: string): Promise<void> {
  await app.keyboard.press("mod+p");
  await app.waitFor("id:quick-input");
  await app.type("id:quick-input", file);
  await app.waitFor(`id:quick:${file}`);
  await app.keyboard.press("enter");
}

function params(folder: string, budget: number | null) {
  return {
    platform: "macos" as const,
    width: 1200,
    height: 760,
    host: { params: { folder, storeDir: data, ...(budget === null ? {} : { switchBudgetMs: budget }) } },
  };
}

test("the picker opens, expands the agent worktrees and switches in a frame", async () => {
  // The app's own limit on the main-thread tasks of a switch has the same headroom.
  const app = await open("../App.tsx", params(root, 50 * PERF_HEADROOM));
  await app.waitFor("id:file-tree", { timeout: 60_000 });
  // A note stays open across the switch, as a reader has one open: its view
  // and the vault behind it are part of what a switch settles.
  await openFile(app, "docs/note1.md");
  await app.waitFor("text:Note 1");

  const openPicker = async () => {
    await app.press("id:location-pill");
    await app.waitFor(`id:location-worktree:${normal(0)}`);
  };
  const rows = await bestOf(openPicker, {
    within: PICKER_BUDGET_MS,
    reset: async () => {
      if (!app.shows("id:location-picker")) return;
      await app.keyboard.press("escape");
      await app.waitFor("id:location-picker", { state: "gone" });
    },
  });
  expectWithinBudget("picker rows for six worktrees", rows.ms, PICKER_BUDGET_MS);

  // The agent group starts folded; opening and folding it again is what the
  // owner does when agents are at work.
  const agentRow = "id:location-agent-worktrees";
  expect(app.shows(`id:location-worktree:${agent(0)}`)).toBe(false);
  await app.press(agentRow);
  await app.waitFor(`id:location-worktree:${agent(0)}`);
  const expanding = await bestOf(async () => {
    await app.press(agentRow);
    await app.waitUntil(() => !app.shows(`id:location-worktree:${agent(0)}`));
    await app.press(agentRow);
    await app.waitFor(`id:location-worktree:${agent(0)}`);
  }, { within: PICKER_BUDGET_MS });
  expectWithinBudget("agent group collapsed and expanded", expanding.ms, PICKER_BUDGET_MS);

  const sinceClick = stopwatch();
  await app.press(`id:location-worktree:${agent(0)}`);
  // The picker is gone and the window shows the target's name in this step.
  expect(app.shows("id:location-picker")).toBe(false);
  expect(app.texts()).toContain("agent-0");
  // Its tree is there without waiting for a read: the first visit reads the
  // folder in the background, so the tree arrives a step later at most.
  await app.waitFor("id:file-tree >> text:docs");
  // The first visit of the folder, so there is one sample of it.
  expectWithinBudget("switch to a worktree", sinceClick(), SWITCH_BUDGET_MS);
  // The app holds the click handler to 16 ms and every main-thread task to
  // 50 ms during the switch (params' `switchBudgetMs`): it throws here when
  // one is over, which fails this step.
  await app.wait(200);
  expect(app.shows("id:file-tree >> text:docs")).toBe(true);
}, 240_000);

test("switching back to a worktree shown before shows its tree at once, then refreshes it", async () => {
  // The app's own limit on the main-thread tasks of a switch has the same headroom.
  const app = await open("../App.tsx", params(root, 50 * PERF_HEADROOM));
  await app.waitFor("id:file-tree", { timeout: 60_000 });

  const visit = async (folder: string) => {
    await app.press("id:location-pill");
    await app.waitFor(`id:location-worktree:${folder}`);
    await app.press(`id:location-worktree:${folder}`);
    await app.waitFor("id:file-tree >> text:src");
  };

  // Show a worktree, then leave it.
  await visit(normal(0));
  await app.waitFor("text:wt-0");
  await visit(root);

  // A file the worktree gains while the reader is away: the tree shown when
  // coming back is the one it had, and the refresh that follows brings this.
  // The fixture is shared with other runs of the suite, so the name is this run's.
  const lateName = `late-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.txt`;
  const late = path.join(normal(0), lateName);
  await fs.writeFile(late, "late\n");

  await app.press("id:location-pill");
  await app.waitFor(`id:location-worktree:${normal(0)}`);
  await app.press(`id:location-worktree:${normal(0)}`);
  // What it showed last time is on screen in the same step: no reading state.
  expect(app.shows("id:tree-loading")).toBe(false);
  expect(app.shows("id:file-tree >> text:src")).toBe(true);
  // The refresh follows, so a file added on disk shows.
  await app.waitFor(`id:file-tree >> text:${lateName}`);
  await fs.unlink(late);
}, 240_000);
