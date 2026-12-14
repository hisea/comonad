import { expect } from "nsh/test";
import { GitRepo } from "comonad-native";
import fs from "fs/promises";
import path from "path";
import { themeById } from "../app/theme";
import { createAnnotation } from "../annotations/model";
import { WORK, open, test, expectStays } from "../testing/testing";
import { readRepository } from "./repository";

const PAPER_LIGHT = themeById("paper").light;

async function fixture(name: string): Promise<{ root: string; agent: string }> {
  const asked = path.join(WORK, `${name}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
  await fs.mkdir(asked, { recursive: true });
  await GitRepo.fixture(asked);
  const o = (await readRepository(asked)).overview!;
  const agent = o.worktrees.find((w) => w.branch === "agent")!.path;
  return { root: o.root, agent };
}

async function removeTree(dir: string): Promise<void> {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) await removeTree(p);
    else await fs.unlink(p);
  }
  await fs.rmdir(dir);
}

async function cleanup(root: string, agent: string): Promise<void> {
  await removeTree(agent);
  await removeTree(root);
}

/** A fake `git` for the parts that run through `process.run`; git objects use the real native module. */
function fakeGit(status: string, calls: string[], specs: Record<string, string> = {}, baseRev = "") {
  return (command: string, args: string[]) => {
    calls.push(`${command} ${args.join(" ")}`);
    if (command !== "git") return { code: 1, stdout: "", stderr: "" };
    const at = args.indexOf("-C");
    const rest = args.slice(at + 2).join(" ");
    if (rest === "rev-parse --show-prefix") return { code: 0, stdout: "\n", stderr: "" };
    if (rest.startsWith("status --porcelain=v2")) return { code: 0, stdout: status, stderr: "" };
    if (rest.startsWith("checkout ")) return { code: 0, stdout: "", stderr: "" };
    if (rest.startsWith("rev-parse --verify --quiet") && rest.endsWith("^{commit}")) {
      return { code: 0, stdout: `${rest.slice("rev-parse --verify --quiet ".length, -"^{commit}".length)}\n`, stderr: "" };
    }
    if (rest.startsWith("rev-parse --verify --quiet") && !rest.endsWith("^{commit}")) {
      const spec = rest.slice("rev-parse --verify --quiet ".length);
      const relative = spec.slice(spec.indexOf(":") + 1).replace(/^\.\//, "");
      const key = relative === "pic.png" && baseRev && spec.startsWith(`${baseRev}:`) ? "base-pic.png" : relative;
      if (specs[key]) return { code: 0, stdout: `${specs[key]}\n`, stderr: "" };
    }
    if (rest.startsWith("rev-parse --verify --quiet") && rest.includes("gone.txt")) return { code: 0, stdout: "oldgone\n", stderr: "" };
    if (rest === "cat-file -s oldgone") return { code: 0, stdout: "5\n", stderr: "" };
    if (rest === "cat-file blob oldgone") return { code: 0, stdout: "gone\n", stderr: "" };
    if (rest.startsWith("for-each-ref") || rest.startsWith("log ")) return { code: 0, stdout: "", stderr: "" };
    return { code: 1, stdout: "", stderr: "fatal: no answer" };
  };
}

function appModules(root: string, run: ReturnType<typeof fakeGit>) {
  return {
    "comonad-native": {
      "Folders.pick": () => null,
      "Launch.args": () => [root],
      "Launch.cwd": () => "/",
    },
    process: { run },
  };
}

async function openApp(root: string, run = fakeGit("", [])) {
  const app = await open("../App.tsx", { platform: "macos", width: 1200, height: 760, modules: appModules(root, run) });
  await app.waitFor("id:file-tree");
  return app;
}

test("the picker lists worktrees, then local branches, with their commits", async () => {
  const { root, agent } = await fixture("picker");
  const app = await openApp(root);
  await app.press("id:location-pill");
  await app.waitFor("id:location-picker");
  await app.waitFor("text:Worktrees");
  expect(app.texts()).toContain("Agent changes");
  expect(app.shows(`id:location-worktree:${root}`)).toBe(true);
  expect(app.shows(`id:location-worktree:${agent}`)).toBe(true);
  expect(app.shows("id:location-branch:main")).toBe(true);
  expect(app.shows("id:location-branch:agent")).toBe(true);
  // The dirty main worktree says how many files are uncommitted: the counts
  // are read after the rows show, so opening the picker never waits for a
  // `git status` in every worktree.
  await app.waitFor(`id:location-dirty:${root}`);
  await app.keyboard.press("escape");
  await app.waitFor("id:location-picker", { state: "gone" });
  await cleanup(root, agent);
});

test("a prunable worktree whose folder still exists cannot be chosen", async () => {
  const { root, agent } = await fixture("prunable");
  // Removing the worktree's .git link leaves the folder in place: git calls
  // it prunable, but the folder still exists, so `missing` alone would let it
  // be chosen.
  await fs.unlink(path.join(agent, ".git"));
  const app = await openApp(root);
  await app.press("id:location-pill");
  await app.waitFor(`id:location-worktree:${agent}`);
  const row = app.accessibility(`id:location-worktree:${agent}`);
  expect(row?.disabled).toBe(true);
  expect(row?.label).toContain("(prunable)");
  // Choosing it keeps the window and the picker where they are.
  await app.keyboard.press("down");
  await app.keyboard.press("enter");
  expect(app.shows("id:location-picker")).toBe(true);
  await app.keyboard.press("escape");
  await app.waitFor("id:location-picker", { state: "gone" });
  await cleanup(root, agent);
});

test("the picker says why a folder has no branches instead of claiming there are none", async () => {
  const dir = path.join(WORK, `not-repo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, "note.txt"), "hello\n");
  const app = await openApp(dir);
  await app.press("id:location-pill");
  await app.waitFor("id:location-message");
  expect(app.texts().join(" ")).toContain("not a git repository");
  expect(app.texts()).not.toContain("No branches or worktrees");
  await removeTree(dir);
});

test("typing filters the picker and a filtered branch can still be chosen", async () => {
  const { root, agent } = await fixture("filter");
  const app = await openApp(root);
  await app.press("id:location-pill");
  await app.waitFor("id:location-branch:main");
  await app.type("id:location-input", "agent");
  await app.waitFor("id:location-branch:agent");
  await app.waitUntil(() => !app.shows("id:location-branch:main"));
  await app.press("id:location-branch:agent");
  await app.waitFor("id:branch-banner");
  expect(app.texts().join("")).toContain("Nothing on disk changes.");
  await cleanup(root, agent);
});

test("a branch opens read-only, from git objects, and changes nothing on disk", async () => {
  const { root, agent } = await fixture("branch-view");
  const before = await fs.readFile(path.join(root, "readme.txt"), "utf8");
  const app = await openApp(root);
  await app.press("id:location-pill");
  await app.waitFor("id:location-branch:agent");
  await app.press("id:location-branch:agent");
  await app.waitFor("id:branch-banner");
  expect(app.texts().join("")).toContain("Nothing on disk changes.");
  await app.waitFor("id:location-read-only");
  await app.waitFor("id:file-tree >> text:src");
  await app.press("id:file-tree >> text:src");
  await app.waitFor("id:file-tree >> text:main.txt");
  await app.press("id:file-tree >> text:main.txt");
  await app.waitUntil(() => app.value("id:code-editor") === "main\nagent\n");
  // Compare with the merge base of the current branch: the agent's one change.
  await app.press("id:branch-compare");
  await app.waitFor("id:changes-panel");
  await app.waitFor("id:change:src/main.txt");
  // The tree follows the branch comparison, not the working tree's changes: names
  // keep the ink, and the marks at the right say what changed.
  await app.waitFor("id:folder-changed:src");
  expect(app.shows("id:changed:readme.txt")).toBe(false);
  await app.waitFor("id:changed:main.txt");
  await app.press("id:file-tree >> text:readme.txt");
  await app.waitFor("id:changed:main.txt");
  // A deleted branch file opens as its comparison, not as a missing file.
  await app.waitFor("id:change:gone.txt");
  await app.press("id:change:gone.txt");
  await app.waitFor("id:diff-view");
  expect(app.texts()).toContain("gone");
  // The working tree on disk is byte-identical after the read-only view.
  expect(await fs.readFile(path.join(root, "readme.txt"), "utf8")).toBe(before);
  expect(await fs.readFile(path.join(root, "src/main.txt"), "utf8")).toBe("main\n");
  await app.press("id:branch-back");
  await app.waitFor("id:branch-banner", { state: "gone" });
  await cleanup(root, agent);
});

test("a branch that cannot be compared lists nothing, not the worktree's own changes", async () => {
  const { root, agent } = await fixture("branch-compare-fails");
  const status = "1 .M N... 100644 100644 100644 abc abc readme.txt\0";
  const modules = appModules(root, fakeGit(status, []));
  Object.assign(modules["comonad-native"], {
    "GitRepo.compare": () => {
      throw new Error("cannot compare");
    },
  });
  const app = await open("../App.tsx", { platform: "macos", width: 1200, height: 760, modules });
  await app.waitFor("id:file-tree");
  await app.waitFor("id:changed:readme.txt");
  await app.press("id:location-pill");
  await app.waitFor("id:location-branch:agent");
  await app.press("id:location-branch:agent");
  await app.waitFor("id:branch-banner");
  await app.press("id:branch-compare");
  await app.waitFor("id:changes-panel");
  await app.waitUntil(() => app.texts().some((t) => t.includes("cannot compare")));
  await expectStays(() => !app.shows("id:branch-changes") && !app.shows("id:changed:readme.txt"), { app });
  await cleanup(root, agent);
});

test("a new comparison lists nothing of the one before it while it reads", async () => {
  const { root, agent } = await fixture("branch-compare-again");
  const modules = appModules(root, fakeGit("", []));
  let compared = 0;
  Object.assign(modules["comonad-native"], {
    "GitRepo.compare": () => {
      compared++;
      if (compared === 1) return [{ path: "old.txt", kind: "modified" }];
      // The second comparison never answers, so it stays being read.
      return new Promise(() => {});
    },
  });
  const app = await open("../App.tsx", { platform: "macos", width: 1200, height: 760, modules });
  await app.waitFor("id:file-tree");
  await app.press("id:location-pill");
  await app.waitFor("id:location-branch:agent");
  await app.press("id:location-branch:agent");
  await app.waitFor("id:branch-banner");
  await app.press("id:branch-compare");
  await app.waitFor("id:branch-change:old.txt");
  await app.press("id:base-toggle");
  await app.waitFor("id:base:head");
  await app.press("id:base:head");
  await app.waitUntil(() => compared === 2);
  await expectStays(() => !app.shows("id:branch-change:old.txt"), { app });
  await cleanup(root, agent);
});

test("an annotation made on a branch records the branch and commit", () => {
  const made = createAnnotation({
    path: "src/main.txt",
    text: "main\nagent\n",
    range: { start: { line: 1, column: 0 }, end: { line: 1, column: 5 } },
    content: { kind: "comment", text: "why?" },
    branch: "agent",
    commit: "0123456789abcdef",
    now: new Date("2026-12-11T00:00:00Z"),
  });
  expect(made.branch).toBe("agent");
  expect(made.commit).toBe("0123456789abcdef");
});

test("choosing a worktree switches the window in place, and Back returns", async () => {
  const { root, agent } = await fixture("switch");
  const app = await openApp(root);
  await app.press("id:file-tree >> text:readme.txt");
  await app.waitUntil(() => app.value("id:code-editor") === "one\ntwo\ndirty\n");
  await app.press("id:location-pill");
  await app.waitFor(`id:location-worktree:${agent}`);
  await app.press(`id:location-worktree:${agent}`);
  await app.waitUntil(() => app.texts().includes(path.basename(agent)));
  // The same relative path exists in the other worktree: the file stays open.
  await app.waitUntil(() => app.value("id:code-editor") === "one\n");
  await app.keyboard.press("ctrl+minus");
  await app.waitUntil(() => app.texts().includes(path.basename(root)));
  await cleanup(root, agent);
});

test("Command+Enter on a worktree opens it in a new window", async () => {
  const { root, agent } = await fixture("new-window");
  const app = await openApp(root);
  await app.press("id:location-pill");
  await app.waitFor(`id:location-worktree:${agent}`);
  await app.keyboard.press("down");
  await app.keyboard.press("mod+enter");
  await app.waitUntil(() => app.windowIds().length >= 2);
  expect(app.windowIds().length).toBe(2);
  await cleanup(root, agent);
});

test("checkout refuses a dirty working tree, and does it when clean", async () => {
  const { root, agent } = await fixture("checkout");
  const dirtyCalls: string[] = [];
  const cleanCalls: string[] = [];
  const dirty = "1 .M N... 100644 100644 100644 abc abc readme.txt\0";

  const dirtyApp = await openApp(root, fakeGit(dirty, dirtyCalls));
  let dirtyDialog: { title?: string | null; message?: string | null } | null = null;
  dirtyApp.onDialog((dialog) => {
    dirtyDialog = dialog;
    return "Keep browsing";
  });
  await dirtyApp.press("id:location-pill");
  await dirtyApp.waitFor("id:location-branch:main");
  await dirtyApp.press("id:location-branch:main");
  await dirtyApp.waitFor("id:branch-banner");
  await dirtyApp.press("id:branch-checkout");
  await dirtyApp.waitUntil(() => dirtyDialog !== null);
  expect(dirtyDialog!.title).toBe("Can't check out main");
  expect(dirtyDialog!.message).toContain("readme.txt");
  expect(dirtyCalls.some((c) => c.includes("checkout main"))).toBe(false);
  await dirtyApp.press("id:branch-back");

  const cleanApp = await openApp(root, fakeGit("", cleanCalls));
  cleanApp.onDialog(() => "Check out");
  await cleanApp.press("id:location-pill");
  await cleanApp.waitFor("id:location-branch:main");
  await cleanApp.press("id:location-branch:main");
  await cleanApp.waitFor("id:branch-banner");
  await cleanApp.press("id:branch-checkout");
  await cleanApp.waitUntil(() => cleanCalls.some((c) => c.includes("checkout main")));
  await cleanup(root, agent);
});

test("a branch checked out in another worktree offers to switch there", async () => {
  const { root, agent } = await fixture("redirect");
  const app = await openApp(root);
  let redirect: { title?: string | null; buttons: readonly string[] } | null = null;
  app.onDialog((dialog) => {
    redirect = dialog;
    return "Switch here";
  });
  await app.press("id:location-pill");
  await app.waitFor("id:location-branch:agent");
  await app.press("id:location-branch:agent");
  await app.waitFor("id:branch-banner");
  await app.press("id:branch-checkout");
  await app.waitUntil(() => redirect !== null);
  expect(redirect!.buttons).toContain("Open in new window");
  expect(redirect!.title).toContain(agent);
  await app.waitUntil(() => app.texts().includes(path.basename(agent)));
  await cleanup(root, agent);
});

test("Option+Enter on a branch browses it and opens the comparison", async () => {
  const { root, agent } = await fixture("compare-key");
  const app = await openApp(root);
  await app.press("id:location-pill");
  await app.waitFor("id:location-branch:agent");
  // Worktrees: root, agent; Branches: main, agent.
  await app.keyboard.press("down");
  await app.keyboard.press("down");
  await app.keyboard.press("down");
  await app.keyboard.press("alt+enter");
  await app.waitFor("id:branch-banner");
  await app.waitFor("id:changes-panel");
  await app.waitFor("id:change:src/main.txt");
  await cleanup(root, agent);
});

test("a branch comparison shows the branch's own image, not the worktree's file", async () => {
  const { root, agent } = await fixture("image-branch");
  const base = (await GitRepo.mergeBase(root, "agent", "main"))!;
  const [added, branchPic, basePic] = await GitRepo.blobs(root, ["agent:./added.png", "agent:./pic.png", `${base}:./pic.png`]);
  const app = await openApp(root, fakeGit("", [], { "added.png": added.id, "pic.png": branchPic.id, "base-pic.png": basePic.id }, base));
  await app.press("id:location-pill");
  await app.waitFor("id:location-branch:agent");
  await app.press("id:location-branch:agent");
  await app.waitFor("id:branch-banner");
  await app.press("id:branch-compare");
  await app.waitFor("id:change:added.png");
  await app.waitFor("id:change:pic.png");
  // A modified PNG: the old side is the base commit, the new side the branch's bytes.
  await app.press("id:change:pic.png");
  await app.waitFor("id:image-diff");
  await app.waitFor("id:image-diff-new");
  expect(app.texts()).toContain("40 × 20 · 93 B · PNG");
  expect(app.texts()).toContain("1 × 1 · 68 B · PNG");
  expect(app.texts()).toContain("After · agent");
  // A PNG only the branch has: the worktree has no file to read.
  await app.press("id:change:added.png");
  await app.waitFor("id:image-diff-new");
  expect(app.texts()).toContain("1 × 1 · 68 B · PNG");
  expect(app.texts()).toContain("New file");
  await cleanup(root, agent);
});

const HOLD_MS = 60_000;

test("the file restored after a switch does not replace a diff chosen meanwhile", async () => {
  const { root, agent } = await fixture("restore-diff");
  const status = "1 .M N... 100644 100644 100644 abc abc readme.txt\0";
  // The restore is held on the app's manual clock, so it stays pending until
  // the test moves the time past it.
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1200,
    height: 760,
    clock: {},
    host: { params: { restoreDelayMs: HOLD_MS } },
    modules: appModules(root, fakeGit(status, [])),
  });
  await app.waitFor("id:file-tree");
  const switchTo = async (folder: string) => {
    await app.press("id:location-pill");
    await app.waitFor(`id:location-worktree:${folder}`);
    await app.press(`id:location-worktree:${folder}`);
  };
  // The other worktree is visited once, so its changes show at once next time.
  await switchTo(agent);
  await app.press("id:toggle-changes");
  await app.waitFor("id:change:readme.txt");
  await switchTo(root);
  await app.press("id:file-tree >> text:readme.txt");
  await app.waitUntil(() => app.value("id:code-editor") === "one\ntwo\ndirty\n");

  await switchTo(agent);
  if (!app.shows("id:change:readme.txt")) await app.press("id:toggle-changes");
  await app.press("id:change:readme.txt");
  expect(app.shows("id:diff-view")).toBe(true);
  // The disk answers in real time; then the hold runs out, and the diff stays.
  await expectStays(() => app.shows("id:diff-view"), { app, ms: 300 + HOLD_MS + 100, what: "the diff" });
  await cleanup(root, agent);
});

test("a branch view lists what changed against its base, above the tree", async () => {
  const { root, agent } = await fixture("branch-changes");
  const app = await openApp(root);
  await app.press("id:location-pill");
  await app.waitFor("id:location-branch:agent");
  await app.press("id:location-branch:agent");
  await app.waitFor("id:branch-banner");
  await app.press("id:branch-compare");
  await app.waitFor("id:branch-change:src/main.txt");
  expect(app.texts().join("\n")).toContain("Changed against main");
  expect(app.shows("id:file-tree")).toBe(true);
  await app.press("id:branch-change:src/main.txt");
  await app.waitFor("id:diff-view");
  await cleanup(root, agent);
});

test("the fuzzy search toggle stays on as the window switches worktrees", async () => {
  const { root, agent } = await fixture("switch-fuzzy");
  const app = await openApp(root);
  await app.keyboard.press("mod+shift+f");
  await app.waitFor("id:search-toggle-fuzzy");
  await app.press("id:search-toggle-fuzzy");
  await app.press("id:location-pill");
  await app.waitFor(`id:location-worktree:${agent}`);
  await app.press(`id:location-worktree:${agent}`);
  await app.waitUntil(() => app.texts().includes(path.basename(agent)));
  if (!app.shows("id:search-toggle-fuzzy")) await app.keyboard.press("mod+shift+f");
  await app.waitFor("id:search-toggle-fuzzy");
  expect(String(app.accessibility("id:search-toggle-fuzzy")?.checked)).toBe("true");
  await cleanup(root, agent);
});
