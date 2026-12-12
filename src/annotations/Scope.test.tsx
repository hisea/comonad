import { expect } from "nsh/test";
import { GitRepo } from "comonad-native";
import fs from "fs/promises";
import path from "path";
import { createAnnotation } from "./model";
import { resolveScope } from "./scope";
import { loadAnnotations, saveAnnotations } from "./store";
import { readRepository } from "../git/repository";
import { WORK, open, test } from "../testing/testing";

// The Annotations panel names its scope (the branch, or the commit when
// detached), and browsing another branch shows that branch's set, not the
// working tree's. Git runs for real, in comonad-native, as in the worktree tests.

type App = Awaited<ReturnType<typeof open>>;

async function fixture(name: string): Promise<{ root: string; agent: string }> {
  const asked = path.join(WORK, `${name}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
  await fs.mkdir(asked, { recursive: true });
  await GitRepo.fixture(asked);
  const overview = (await readRepository(asked)).overview!;
  return { root: overview.root, agent: overview.worktrees.find((w) => w.branch === "agent")!.path };
}

function native(root: string, data: string) {
  return {
    "comonad-native": {
      "Folders.pick": () => null,
      "Launch.args": () => [root],
      "Launch.cwd": () => "/",
      "Launch.storeDirForTests": () => `${data}/annotations`,
    },
  };
}

async function openApp(root: string, data: string): Promise<App> {
  const app = await open("../App.tsx", { platform: "macos", width: 1200, height: 800, modules: native(root, data) });
  await app.waitFor("id:file-tree");
  return app;
}

test("the panel names the branch, and a browsed branch shows its own annotations", async () => {
  const { root, agent } = await fixture("annotation-scopes");
  const data = `${root}-data`;
  const scope = await resolveScope(root);
  const text = await fs.readFile(path.join(root, "readme.txt"), "utf8");
  const note = createAnnotation({
    id: "on-main",
    path: "readme.txt",
    text,
    range: { start: { line: 1, column: 0 }, end: { line: 1, column: 3 } },
    content: { kind: "comment", text: "On the main branch." },
  });
  // A line only the worktree has: the agent branch's readme has no dirty line.
  const dirty = createAnnotation({
    id: "on-main-dirty",
    path: "readme.txt",
    text,
    range: { start: { line: 2, column: 0 }, end: { line: 2, column: 5 } },
    content: { kind: "comment", text: "Main's worktree is dirty." },
  });
  await saveAnnotations(`${data}/annotations`, scope, [note, dirty]);
  // The agent worktree's file differs from main's; its set is its own.
  const agentScope = await resolveScope(agent);
  const agentText = await fs.readFile(path.join(agent, "src/main.txt"), "utf8");
  const agentNote = createAnnotation({
    id: "on-agent",
    path: "src/main.txt",
    text: agentText,
    range: { start: { line: 1, column: 0 }, end: { line: 1, column: 5 } },
    content: { kind: "comment", text: "On the agent branch." },
  });
  await saveAnnotations(`${data}/annotations`, agentScope, [agentNote]);
  const app = await openApp(root, data);
  try {
    await app.press("id:toggle-annotations");
    await app.waitFor("id:annotations-panel");
    await app.waitFor("label:Annotations of main");
    await app.waitUntil(() => app.texts().includes("2 pending"), { timeout: 10_000 });

    // The agent's branch, browsed read-only from the same worktree, has its own set.
    await app.press("id:location-pill");
    await app.waitFor("id:location-branch:agent");
    await app.press("id:location-branch:agent");
    await app.waitFor("id:branch-banner", { timeout: 15000 });
    await app.waitFor("label:Annotations of agent", { timeout: 5000 });
    await app.waitUntil(() => app.texts().includes("1 pending"), { timeout: 10_000 });
    expect(app.texts()).toContain("On the agent branch.");
    expect(app.texts()).not.toContain("On the main branch.");

    // Copy reads the browsed branch's file from git, not the worktree's, so the
    // note keeps its place instead of turning stale against main's file.
    await app.press("id:copy-for-agent");
    // The notice of an earlier copy may still be on screen: wait for the
    // clipboard itself to hold this copy.
    await app.waitUntil(() => (app.clipboard() ?? "").includes("Branch `agent`, commit `"), { timeout: 10_000 });
    const onAgent = app.clipboard() ?? "";
    expect(onAgent).toContain("Branch `agent`, commit `");
    expect(onAgent).toContain("Comment on line 2");
    expect(onAgent).toContain("On the agent branch.");
    expect(onAgent).not.toContain("Notes on code that has changed");
    const stored = (await loadAnnotations(`${data}/annotations`, agentScope)).annotations;
    expect(stored.find((a) => a.id === "on-agent")!.range.start.line).toBe(1);

    // Choosing main while the agent branch is browsed copies main's file from
    // disk, not the agent branch's content.
    await app.press("id:scope-pill");
    await app.waitFor("id:scope-menu");
    await app.press("id:scope-entry:main");
    await app.waitFor("label:Annotations of main");
    expect(app.texts()).toContain("2 pending");
    expect(app.texts()).toContain("Main's worktree is dirty.");
    await app.press("id:copy-for-agent");
    await app.waitUntil(() => (app.clipboard() ?? "").includes("Branch `main`, commit `"), { timeout: 10_000 });
    const onMainAgain = app.clipboard() ?? "";
    expect(onMainAgain).toContain("Branch `main`, commit `");
    expect(onMainAgain).toContain("Main's worktree is dirty.");
    expect(onMainAgain).toContain("Comment on line 3");
    expect(onMainAgain).not.toContain("Notes on code that has changed");
    const mainStored = (await loadAnnotations(`${data}/annotations`, scope)).annotations;
    expect(mainStored.find((a) => a.id === "on-main-dirty")!.range.start.line).toBe(2);

    // Back to the branch being browsed, then to the working tree.
    await app.press("id:scope-current");
    await app.waitFor("label:Annotations of agent");
    await app.press("id:branch-back");
    await app.waitFor("id:branch-banner", { state: "gone" });
    await app.waitFor("label:Annotations of main");
    expect(app.texts()).toContain("On the main branch.");
  } finally {
    await GitRepo.fixtureCleanup(`${root}-agent`);
    await GitRepo.fixtureCleanup(root);
    if (await fs.stat(data).catch(() => null)) await GitRepo.fixtureCleanup(data);
  }
});
