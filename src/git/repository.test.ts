import { effect, signal } from "nsh";
import { expect } from "nsh/test";
import { GitRepo, Picker } from "comonad-native";
import fs from "fs/promises";
import path from "path";
import { readRepository } from "./repository";
import { BranchFiles, readBranchTree } from "./branch";
import { backlinksFor } from "../notes/backlinks";
import { WORK, test, bestOf, expectWithinBudget, waitFor } from "../testing/testing";

/** A repository with `main`, `agent`, two worktrees and a dirty main worktree. */
async function fixture(name: string): Promise<{ root: string; agent: string }> {
  const root = path.join(WORK, `${name}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
  await fs.mkdir(root, { recursive: true });
  await GitRepo.fixture(root);
  const o = (await readRepository(root)).overview!;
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

/** The dirty counts the picker reads in the background, until every path has one. */
async function dirtyCounts(id: string, paths: readonly string[]): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  await waitFor(
    () => {
      for (const update of Picker.dirty(id)) counts.set(update.path, update.dirty);
      return paths.every((path) => counts.has(path));
    },
    { what: "the dirty counts" },
  );
  return counts;
}

/** Makes one fabricated agent worktree real, so git can read it. */
async function materializeAgent(root: string, index: number, dirty = false): Promise<string> {
  const name = path.basename(root);
  const worktree = path.join(path.dirname(root), ".operad-worktrees", `${name}-agents`, `agent-${index}`);
  const admin = path.join(root, ".git", "worktrees", `agent-${index}`);
  await fs.mkdir(worktree, { recursive: true });
  await fs.writeFile(path.join(worktree, ".git"), `gitdir: ${admin}\n`);
  await fs.writeFile(path.join(admin, "HEAD"), "ref: refs/heads/main\n");
  await fs.writeFile(path.join(admin, "commondir"), "../..\n");
  if (dirty) await fs.writeFile(path.join(worktree, "dirty.txt"), "dirty\n");
  return worktree;
}

test("overview: worktrees, branches and remote-less repository, in the picker's shape", async () => {
  const { root, agent } = await fixture("git-overview");
  const result = await readRepository(root);
  expect(result.overview).not.toBeNull();
  const o = result.overview!;
  expect(o.root).toBe(root);
  expect(o.branch).toBe("main");
  expect(o.worktrees.map((w) => w.path).sort()).toEqual([agent, root].sort());
  const agentTree = o.worktrees.find((w) => w.path === agent)!;
  expect(agentTree.branch).toBe("agent");
  // No worktree's dirty count is read with the overview: the picker reads the
  // ones it draws, and the Changes panel reads the current worktree's changes.
  const id = `overview-dirty-${Date.now()}`;
  await Picker.begin(id, root, [], [], []);
  const rows = await Picker.query(id, "", true, 50);
  // The rows come back with no counts, which are read in the background.
  expect(rows.filter((row) => row.kind === "worktree").every((row) => row.dirty === 0)).toBe(true);
  const counts = await dirtyCounts(id, [root, agent]);
  Picker.finish(id);
  expect(counts.get(root)!).toBeGreaterThan(0);
  expect(counts.get(agent)).toBe(0);
  expect(o.branches.map((b) => b.name).sort()).toEqual(["agent", "main"]);
  expect(o.branches.find((b) => b.name === "main")!.current).toBe(true);
  expect(o.branches.find((b) => b.name === "agent")!.commit.subject).toBe("Agent changes");
  expect(o.branches.find((b) => b.name === "agent")!.commit.author).toBe("Test User");
  expect(o.remotes).toEqual([]);
  await removeTree(agent);
  await removeTree(root);
});

test("branch tree and files come from git objects, not the working tree", async () => {
  const { root, agent } = await fixture("git-branch");
  const read = await bestOf(() => readBranchTree(root, root, "agent"), { within: 1000 });
  const tree = read.result;
  expectWithinBudget("a small branch's tree read", read.ms, 1000);
  expect(tree.short.length).toBeGreaterThan(0);
  expect(tree.files).toContain("src/main.txt");
  // The agent worktree has it too; the branch itself is read from objects.
  expect(await fs.readFile(path.join(agent, "src/main.txt"), "utf8")).toBe("main\nagent\n");
  expect(await fs.readFile(path.join(root, "src/main.txt"), "utf8")).toBe("main\n");
  const files = new BranchFiles(tree);
  expect(await files.text("src/main.txt")).toBe("main\nagent\n");
  // An empty blob is a file with empty text, not an unreadable one.
  expect(await files.text("empty.txt")).toBe("");
  files.dispose();
  await removeTree(agent);
  await removeTree(root);
});

test("a branch view reads the commit it opened, not the ref", async () => {
  const { root, agent } = await fixture("git-pinned");
  const tree = await readBranchTree(root, root, "agent");
  const files = new BranchFiles(tree);
  // The branch moves while the view is open: the ref now names main. Reads
  // and listings keep the commit the view opened with, until Refresh.
  const sha = tree.sha;
  tree.rev = "main";
  expect(await files.text("src/main.txt")).toBe("main\nagent\n");
  const listing = await files.listing(root);
  expect(listing.entries.some((e) => e.name === "added.png")).toBe(true);
  expect(await GitRepo.files(root, sha)).toContain("added.png");
  files.dispose();
  await removeTree(agent);
  await removeTree(root);
});

test("a branch view indexes its notes once asked, and frees the index when closed", async () => {
  const { root, agent } = await fixture("git-notes");
  const files = new BranchFiles(await readBranchTree(root, root, "agent"));
  expect(files.noteNamed("readme")).toBeNull();
  await waitFor(() => files.notesRead());
  // The fixture has no Markdown: the index answers, with nothing.
  expect(files.noteNamed("readme")).toBeNull();
  expect(files.aliasNamed("readme", "")).toBeNull();
  files.dispose();
  expect(files.notesRead()).toBe(false);
  await removeTree(agent);
  await removeTree(root);
});

test("a branch view whose note index could not be read reads it again for whoever asked", async () => {
  const { root, agent } = await fixture("git-notes-again");
  const tree = await readBranchTree(root, root, "agent");
  const files = new BranchFiles(tree);
  const sha = tree.sha;
  // The first read asks for a commit that is not there, and fails.
  tree.sha = "0".repeat(40);
  // As the open note's links ask: once, and again only when what was read changes.
  const answers: boolean[] = [];
  effect(() => {
    answers.push(files.notesRead());
  });
  await waitFor(() => answers.length > 0);
  tree.sha = sha;
  await waitFor(() => answers[answers.length - 1]);
  expect(answers[0]).toBe(false);
  files.dispose();
  await removeTree(agent);
  await removeTree(root);
});

test("a branch alias link appears in the open note when reads succeed only after the scheduled retries", async () => {
  const root = path.join(WORK, `git-notes-late-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
  await GitRepo.fixtureFile(root, "target.md", "---\naliases: [Nickname]\n---\n");
  // The note with the alias is the branch's only: the disk's index cannot resolve it.
  await fs.unlink(path.join(root, "target.md"));
  await fs.writeFile(path.join(root, "index.md"), "[[Nickname]]\n");
  const tree = await readBranchTree(root, root, "main");
  const sha = tree.sha;
  // Each read of the note index takes the commit once. The first, the three
  // scheduled retries and one retry after those ask for one that is not there.
  let reads = 0;
  Object.defineProperty(tree, "sha", { get: () => (++reads <= 5 ? "0".repeat(40) : sha) });
  const files = new BranchFiles(tree);
  const file = signal<string | null>(path.join(root, "index.md"));
  const links = backlinksFor(() => file(), () => root, { text: () => "[[Nickname]]\n", branch: () => files });
  await waitFor(() => links.outgoing().length > 0, { timeout: 60_000, what: "the alias link" });
  expect(links.outgoing().map((l) => l.path)).toEqual([path.join(root, "target.md")]);
  expect(reads).toBe(6);
  file.set(null);
  files.dispose();
  await GitRepo.fixtureCleanup(root);
});

test("the picker reads and ranks 2,000 branches off the UI thread in under 500 ms", async () => {
  const root = path.join(WORK, `git-refs-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
  await fs.mkdir(root, { recursive: true });
  await GitRepo.fixtureBranches(root, 2_000);
  // The owner's budget is 0.1-0.2 s on a quiet machine. Each run reads with a
  // picker of its own.
  let id = "";
  const read = await bestOf(
    async () => {
      const listing = await Picker.begin(id, root, [], [], []);
      return { listing, rows: await Picker.query(id, "ref-09", true, 50) };
    },
    {
      within: 500,
      reset: () => {
        if (id) Picker.finish(id);
        id = `picker-timing-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      },
    },
  );
  Picker.finish(id);
  const { listing, rows } = read.result;
  expect(listing.branchTotal).toBe(2_001);
  expect(rows.length).toBeGreaterThan(0);
  expect(rows.length).toBeLessThanOrEqual(50);
  expectWithinBudget("picker: 2,000 branches", read.ms, 500);
  await GitRepo.fixtureCleanup(root);
});

test("a recently chosen branch comes before never-chosen ones", async () => {
  const root = path.join(WORK, `git-recent-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
  await fs.mkdir(root, { recursive: true });
  await GitRepo.fixtureBranches(root, 10);
  const id = `picker-recent-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const listing = await Picker.begin(id, root, [], ["ref-00005"], []);
  Picker.finish(id);
  const names = listing.rows.filter((row) => row.kind === "branch").map((row) => row.key);
  // The current branch stays first; the chosen one follows it, not the cap.
  expect(names[0]).toBe("main");
  expect(names[1]).toBe("ref-00005");
  await removeTree(root);
});

test("the empty picker caps 2,000 worktrees, and a query finds the last one", async () => {
  const id = `picker-wts-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const listing = Picker.fixture(id, 500, 1_500, false);
  // 20 normal worktrees + one summary row, and a collapsed agent group.
  expect(listing.rows.length).toBeLessThanOrEqual(35);
  const agent = listing.rows.find((row) => row.kind === "agent");
  expect(agent?.open).toBe(false);
  expect(agent?.count).toBe(1_500);
  // Typing still searches every worktree, including the last agent one.
  const found = await Picker.query(id, "agent-1499", true, 50);
  expect(found.some((row) => row.kind === "worktree" && row.name === "agent-1499")).toBe(true);
  Picker.finish(id);
});

test("a collapsed agent group still shows the current agent worktree", () => {
  const id = `picker-agent-current-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const listing = Picker.fixture(id, 0, 15, true);
  Picker.finish(id);
  const agent = listing.rows.find((row) => row.kind === "agent");
  expect(agent?.open).toBe(false);
  const row = listing.rows.find((row) => row.kind === "worktree" && row.current);
  expect(row?.key.endsWith("/agent-0")).toBe(true);
});

test("a search reads the dirty state of a worktree outside the display cap", async () => {
  const root = path.join(WORK, `git-agent-dirty-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
  await fs.mkdir(root, { recursive: true });
  await GitRepo.fixtureWorktrees(root, 0, 60);
  await materializeAgent(root, 14, true);
  const id = `picker-agent-dirty-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  await Picker.begin(id, root, [], [], []);
  const found = await Picker.query(id, "agent-14", true, 50);
  const row = found.find((row) => row.kind === "worktree" && row.name === "agent-14");
  expect(row).toBeDefined();
  const counts = await dirtyCounts(id, [row!.key]);
  Picker.finish(id);
  expect(counts.get(row!.key)!).toBeGreaterThan(0);
  await GitRepo.fixtureCleanup(root);
  await GitRepo.fixtureCleanup(
    path.join(path.dirname(root), ".operad-worktrees", `${path.basename(root)}-agents`),
  );
});

test("a branch with 100,000 files lists in under a second, off the UI thread", async () => {
  const root = path.join(WORK, `git-many-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
  await fs.mkdir(root, { recursive: true });
  await GitRepo.fixtureTree(root, 100_000);
  const o = (await readRepository(root)).overview!;
  const real = o.root;
  // The budget is the owner's 1 s.
  const read = await bestOf(() => readBranchTree(real, real, "many"), { within: 1000 });
  expect(read.result.files.length).toBe(100_000);
  expectWithinBudget("a branch with 100,000 files listed", read.ms, 1000);
  const rootListing = await GitRepo.listDir(real, "many", "");
  expect(rootListing.map((e) => e.name)).toEqual(["src"]);
  await removeTree(real);
});
