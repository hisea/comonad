// Backlinks and unlinked mentions, from the vault index. The small cases use
// the Obsidian fixture; the timing case builds a vault of 20,000 notes and
// 200,000 links, the scale the task names.

import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { Vault } from "comonad-native";
import { branchLinks } from "./backlinks";
import {
  OBSIDIAN_FIXTURE,
  WORK,
  copyFixture,
  removeCopy,
  test,
  bestOf,
  expectWithinBudget,
  refreshUntil,
  timed,
  elapse,
} from "../testing/testing";

function note(name: string): string {
  return path.join(OBSIDIAN_FIXTURE, name);
}

type VaultChange = Awaited<ReturnType<typeof Vault.refresh>>;

/** Refreshes until `done` sees the change, and says how long that took. */
async function refreshWithin(
  id: string,
  done: (change: VaultChange) => boolean,
): Promise<{ change: VaultChange; elapsed: number }> {
  const { ms, result } = await timed(() => refreshUntil(() => Vault.refresh(id), done));
  return { change: result, elapsed: ms };
}

test("backlinks count wikilinks, embeds and standard Markdown links, with their anchors", async () => {
  const index = await Vault.index(path.join(OBSIDIAN_FIXTURE, "Home.md"), "");
  try {
    const links = await Vault.backlinks(index.id, note("Note.md"));
    expect(links.some((l) => l.rel === "Home.md" && l.kind === "wikilink")).toBe(true);
    expect(links.some((l) => l.rel === "Home.md" && l.kind === "embed")).toBe(true);
    expect(links.some((l) => l.rel === "Home.md" && l.kind === "markdown")).toBe(true);
    expect(links.some((l) => l.anchor === "Heading")).toBe(true);
    expect(links.some((l) => l.anchor === "^block-id")).toBe(true);
    // A note of the same name in a subfolder is not this note.
    expect(links.some((l) => l.rel === "folder/Nested.md")).toBe(false);
    expect(links.some((l) => l.rel === "folder/Note.md")).toBe(false);
    // Another note links to it by name, and a shortcut reference is a link too.
    expect(links.some((l) => l.rel === "Note With Spaces.md")).toBe(true);
    expect(
      links.some((l) => l.rel === "Home.md" && l.kind === "markdown" && l.excerpt.includes("[A shortcut]")),
    ).toBe(true);
    // Each link has the line around it, with the link picked out.
    for (const link of links) {
      expect(link.excerpt.slice(link.matchStart, link.matchEnd).length).toBeGreaterThan(0);
      expect(link.kind === "wikilink" || link.kind === "embed" || link.kind === "markdown").toBe(true);
    }
  } finally {
    Vault.close(index.id);
  }
});

test("the same note name in two folders resolves to the right note, and an alias links too", async () => {
  const index = await Vault.index(path.join(OBSIDIAN_FIXTURE, "Home.md"), "");
  try {
    const folderNote = await Vault.backlinks(index.id, note("folder/Note.md"));
    expect(folderNote.some((l) => l.rel === "folder/Nested.md" && l.kind === "wikilink")).toBe(true);
    expect(folderNote.some((l) => l.rel === "Note With Spaces.md")).toBe(false);

    const aliased = await Vault.backlinks(index.id, note("Aliased.md"));
    expect(aliased.some((l) => l.rel === "Home.md" && l.kind === "wikilink")).toBe(true);
    expect(aliased.some((l) => l.rel === "Mentions.md" && l.kind === "wikilink")).toBe(true);
    expect(aliased.some((l) => l.rel === "Mentions.md" && l.kind === "markdown")).toBe(true);
  } finally {
    Vault.close(index.id);
  }
});

test("standard Markdown links to a note are counted, encoded or not", async () => {
  const index = await Vault.index(path.join(OBSIDIAN_FIXTURE, "Home.md"), "");
  try {
    const links = await Vault.backlinks(index.id, note("Note With Spaces.md"));
    const markdown = links.filter((l) => l.rel === "Home.md" && l.kind === "markdown");
    expect(markdown.length).toBe(2);
  } finally {
    Vault.close(index.id);
  }
});

test("unlinked mentions skip code and links, and find names and aliases as whole words", async () => {
  const index = await Vault.index(path.join(OBSIDIAN_FIXTURE, "Home.md"), "");
  try {
    const mentions = await Vault.unlinked(index.id, note("Aliased.md"));
    const excerpts = mentions.map((m) => m.excerpt);
    expect(excerpts).toContain("An Alternative mention in plain text.");
    expect(excerpts).toContain("An Aliased Note mention too.");
    expect(excerpts).not.toContain("`Alternative in code` and [[Alternative]] is a link.");
    expect(excerpts).not.toContain("Alternative in a fence");
    expect(excerpts).not.toContain("[Alternative](Aliased.md) is a link.");
    expect(excerpts).not.toContain("Alternative in indented code.");
    expect(excerpts).not.toContain("[[Alternative]] in an indented link.");
    for (const mention of mentions) expect(mention.rel).not.toBe("Aliased.md");
  } finally {
    Vault.close(index.id);
  }
});

test("backlinks work in any folder of Markdown notes, outside a vault", async () => {
  const dir = path.join(WORK, `plain-backlinks-${Date.now()}`);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, "A.md"), "# A\n\n[[B]]\n\n[B](B.md)\n");
  await fs.writeFile(path.join(dir, "B.md"), "# B\n");
  try {
    // The note is outside a vault: the open folder is the index's root.
    const index = await Vault.index(path.join(dir, "A.md"), dir);
    try {
      expect(index.vault).toBe(false);
      const links = await Vault.backlinks(index.id, path.join(dir, "B.md"));
      expect(links.some((l) => l.rel === "A.md" && l.kind === "wikilink")).toBe(true);
      expect(links.some((l) => l.rel === "A.md" && l.kind === "markdown")).toBe(true);
    } finally {
      Vault.close(index.id);
    }
  } finally {
    await removeCopy(dir);
  }
});

test("a file added, changed, renamed or removed updates the link index", async () => {
  const dir = await copyFixture("backlinks-refresh", OBSIDIAN_FIXTURE);
  const index = await Vault.index(path.join(dir, "Home.md"), "");
  const target = path.join(dir, "Note.md");
  try {
    const extra = path.join(dir, "Changed.md");
    await fs.writeFile(extra, "# Changed\n\n[[Note]]\n");
    await refreshWithin(index.id, (change) => change.entries.some((entry) => entry.rel === "Changed.md"));
    let links = await Vault.backlinks(index.id, target);
    expect(links.some((l) => l.rel === "Changed.md")).toBe(true);

    const renamed = path.join(dir, "Renamed.md");
    await fs.rename(extra, renamed);
    // The removal and the new name can be reported in separate refreshes:
    // wait for the new entry itself before reading its links.
    await refreshWithin(index.id, (change) =>
      change.entries.some((entry) => entry.rel === "Renamed.md"),
    );
    links = await Vault.backlinks(index.id, target);
    expect(links.some((l) => l.rel === "Renamed.md")).toBe(true);
    expect(links.some((l) => l.rel === "Changed.md")).toBe(false);

    await fs.writeFile(renamed, "# Renamed\n\nNo link any more.\n");
    await refreshWithin(index.id, (change) => change.entries.some((entry) => entry.rel === "Renamed.md"));
    links = await Vault.backlinks(index.id, target);
    expect(links.some((l) => l.rel === "Renamed.md")).toBe(false);

    await fs.unlink(renamed);
    await Vault.refresh(index.id);
    links = await Vault.backlinks(index.id, target);
    expect(links.some((l) => l.rel === "Renamed.md")).toBe(false);
  } finally {
    Vault.close(index.id);
    await removeCopy(dir);
  }
});

test("an alias edit re-resolves unchanged links through the new aliases", async () => {
  const dir = path.join(WORK, `backlinks-alias-${Date.now()}`);
  await fs.mkdir(dir, { recursive: true });
  const target = path.join(dir, "Target.md");
  await fs.writeFile(target, "---\naliases: [Old]\n---\n\n# Target\n");
  await fs.writeFile(path.join(dir, "Source.md"), "# Source\n\n[[Old]]\n");
  await fs.writeFile(path.join(dir, "Other.md"), "# Other\n\n[[New]]\n");
  const index = await Vault.index(path.join(dir, "Source.md"), dir);
  try {
    let links = await Vault.backlinks(index.id, target);
    expect(links.some((l) => l.rel === "Source.md")).toBe(true);
    expect(links.some((l) => l.rel === "Other.md")).toBe(false);

    await fs.writeFile(target, "---\naliases: [New]\n---\n\n# Target\n");
    await refreshWithin(index.id, (change) =>
      change.entries.some((entry) => entry.rel === "Target.md"),
    );
    links = await Vault.backlinks(index.id, target);
    expect(links.some((l) => l.rel === "Source.md")).toBe(false);
    expect(links.some((l) => l.rel === "Other.md")).toBe(true);
  } finally {
    Vault.close(index.id);
    await removeCopy(dir);
  }
});

test("a note added in a new folder, changed and renamed updates the index without a full walk", async () => {
  const dir = path.join(WORK, `backlinks-nested-${Date.now()}`);
  await fs.mkdir(path.join(dir, "sub"), { recursive: true });
  await fs.writeFile(path.join(dir, "Target.md"), "# Target\n");
  await fs.writeFile(path.join(dir, "Source.md"), "# Source\n\n[[Target]]\n");
  const index = await Vault.index(path.join(dir, "Source.md"), dir);
  const target = path.join(dir, "Target.md");
  try {
    const later = path.join(dir, "later", "deep");
    await fs.mkdir(later, { recursive: true });
    await fs.writeFile(path.join(later, "New.md"), "# New\n\n[[Target]]\n");
    await refreshWithin(index.id, (change) => change.entries.some((entry) => entry.rel === "later/deep/New.md"));
    let links = await Vault.backlinks(index.id, target);
    expect(links.some((l) => l.rel === "later/deep/New.md")).toBe(true);

    await fs.writeFile(path.join(dir, "Source.md"), "# Source\n\nNo link now.\n");
    await refreshWithin(index.id, (change) => change.entries.some((entry) => entry.rel === "Source.md"));
    links = await Vault.backlinks(index.id, target);
    expect(links.some((l) => l.rel === "Source.md")).toBe(false);

    await fs.rename(path.join(later, "New.md"), path.join(later, "Renamed.md"));
    // The two names of a rename may arrive in separate refreshes: wait for both.
    let added = false;
    let gone = false;
    await refreshWithin(index.id, (change) => {
      added ||= change.entries.some((entry) => entry.rel === "later/deep/Renamed.md");
      gone ||= change.removed.includes("later/deep/New.md");
      return added && gone;
    });
    links = await Vault.backlinks(index.id, target);
    expect(links.some((l) => l.rel === "later/deep/Renamed.md")).toBe(true);
    expect(links.some((l) => l.rel === "later/deep/New.md")).toBe(false);

    await fs.unlink(path.join(later, "Renamed.md"));
    await fs.rmdir(later);
    await fs.rmdir(path.join(dir, "later"));
    await refreshWithin(index.id, (change) => change.removed.includes("later/deep/Renamed.md"));
    links = await Vault.backlinks(index.id, target);
    expect(links.length).toBe(0);
  } finally {
    Vault.close(index.id);
    await removeCopy(dir);
  }
});

test("a wikilink and an embed of the same name resolve to different files", async () => {
  const dir = path.join(WORK, `backlinks-embed-${Date.now()}`);
  await fs.mkdir(path.join(dir, ".obsidian"), { recursive: true });
  await fs.mkdir(path.join(dir, "attachments"), { recursive: true });
  await fs.writeFile(
    path.join(dir, ".obsidian", "app.json"),
    JSON.stringify({ attachmentFolderPath: "attachments" }),
  );
  await fs.writeFile(path.join(dir, "Foo.md"), "# Foo\n");
  await fs.writeFile(path.join(dir, "attachments", "Foo.md"), "# Attachment Foo\n");
  await fs.writeFile(path.join(dir, "Source.md"), "# Source\n\n[[Foo]] and ![[Foo]]\n");
  const index = await Vault.index(path.join(dir, "Source.md"), dir);
  try {
    const noteLinks = await Vault.backlinks(index.id, path.join(dir, "Foo.md"));
    expect(noteLinks.map((link) => [link.rel, link.kind])).toEqual([
      ["Source.md", "wikilink"],
    ]);
    const embedLinks = await Vault.backlinks(
      index.id,
      path.join(dir, "attachments", "Foo.md"),
    );
    expect(embedLinks.map((link) => [link.rel, link.kind])).toEqual([
      ["Source.md", "embed"],
    ]);
  } finally {
    Vault.close(index.id);
    await removeCopy(dir);
  }
});

test("renaming a folder back and deleting it leaves no stale reverse-index entries", async () => {
  const dir = path.join(WORK, `backlinks-folder-${Date.now()}`);
  const folder = path.join(dir, "folder");
  const moved = path.join(dir, "moved");
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(path.join(dir, "Target.md"), "# Target\n");
  await fs.writeFile(path.join(folder, "A.md"), "# A\n\n[[Target]]\n");
  await fs.writeFile(path.join(folder, "B.md"), "# B\n\n[[Target]]\n");
  const index = await Vault.index(path.join(dir, "Target.md"), dir);
  const target = path.join(dir, "Target.md");
  try {
    const check = () => Vault.candidateCheck(index.id);
    let links = await Vault.backlinks(index.id, target);
    expect(links.map((l) => l.rel)).toEqual(["folder/A.md", "folder/B.md"]);
    expect(check().stale).toBe(0);
    expect(check().candidates).toBe(check().links);

    await fs.rename(folder, moved);
    await refreshWithin(
      index.id,
      (change) =>
        change.entries.some((entry) => entry.rel === "moved/A.md") &&
        change.removed.includes("folder/A.md"),
    );
    links = await Vault.backlinks(index.id, target);
    expect(links.map((l) => l.rel)).toEqual(["moved/A.md", "moved/B.md"]);
    expect(check().stale).toBe(0);
    expect(check().candidates).toBe(check().links);

    await fs.rename(moved, folder);
    await refreshWithin(
      index.id,
      (change) =>
        change.entries.some((entry) => entry.rel === "folder/A.md") &&
        change.removed.includes("moved/A.md"),
    );
    links = await Vault.backlinks(index.id, target);
    expect(links.map((l) => l.rel)).toEqual(["folder/A.md", "folder/B.md"]);
    expect(check().stale).toBe(0);
    expect(check().candidates).toBe(check().links);

    await fs.unlink(path.join(folder, "A.md"));
    await fs.unlink(path.join(folder, "B.md"));
    await fs.rmdir(folder);
    await refreshWithin(
      index.id,
      (change) =>
        change.removed.includes("folder/A.md") && change.removed.includes("folder/B.md"),
    );
    links = await Vault.backlinks(index.id, target);
    expect(links).toEqual([]);
    expect(check().stale).toBe(0);
    expect(check().candidates).toBe(0);
    expect(check().links).toBe(0);
  } finally {
    Vault.close(index.id);
    await removeCopy(dir);
  }
});

test("20,000 notes and 200,000 links index under 2 s, backlinks show under 50 ms, mentions answer under 1 s", async () => {
  const dir = path.join(WORK, `backlinks-20k-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  await fs.mkdir(path.join(dir, ".obsidian"), { recursive: true });
  const count = 20_000;
  const linksPerNote = 10;
  for (let start = 0; start < count; start += 500) {
    const writes: Promise<void>[] = [];
    for (let i = start; i < Math.min(count, start + 500); i++) {
      const bucket = Math.floor(i / 5000);
      const folder = path.join(dir, `d${bucket}`);
      await fs.mkdir(folder, { recursive: true });
      const links = Array.from({ length: linksPerNote }, (_, j) =>
        j === 0 ? "[[Note 0]]" : `[[Note ${((i + j) % (count - 1)) + 1}]]`,
      );
      writes.push(
        fs.writeFile(
          path.join(folder, `Note ${i}.md`),
          `# Note ${i}\n\n${links.join(" ")}\n`,
        ),
      );
    }
    await Promise.all(writes);
  }
  const target = path.join(dir, "d0", "Note 0.md");
  try {
    let index!: Awaited<ReturnType<typeof Vault.index>>;
    const indexed = await bestOf(async () => (index = await Vault.index(dir, "")), {
      within: 2000,
      reset: async () => {
        if (index) await Vault.close(index.id);
      },
    });
    expect(index.entries.length).toBe(count);
    expectWithinBudget(`backlinks index: ${count} notes, ${count * linksPerNote} links`, indexed.ms, 2000);

    // No change: an idle refresh makes no metadata call and reports nothing.
    await elapse(20);
    // Drain the subscription's own startup events first.
    await Vault.refresh(index.id);
    Vault.resetMetadataCalls(index.id);
    const idle = await Vault.refresh(index.id);
    const idleCalls = Vault.metadataCalls(index.id);
    console.log(`backlinks idle refresh: ${idleCalls} metadata calls`);
    expect(idle.entries.length).toBe(0);
    expect(idle.removed.length).toBe(0);
    expect(idleCalls).toBe(0);

    const shown = await bestOf(() => Vault.backlinks(index.id, target), { within: 50 });
    expect(shown.result.length).toBe(count - 1);
    expectWithinBudget(`backlinks show: ${shown.result.length} links to one note`, shown.ms, 50);

    const mentions = await bestOf(() => Vault.unlinked(index.id, target), { within: 1000 });
    expectWithinBudget(`unlinked mentions: ${mentions.result.length}`, mentions.ms, 1000);

    // Each change follows within a second, and only its path is touched. Three
    // rounds, the fastest of each kind: the watcher's own delay is in each.
    const best: Record<string, number> = {};
    const follow = async (
      kind: string,
      change: () => Promise<unknown>,
      done: (change: VaultChange) => boolean,
      calls: number,
    ) => {
      Vault.resetMetadataCalls(index.id);
      await change();
      const next = await refreshWithin(index.id, done);
      // A watcher that reports one change in parts, or a file again late, has
      // one of the three files here looked at once more; a rescan would look
      // at all 20,000.
      const looked = Vault.metadataCalls(index.id);
      expect([kind, looked >= calls && looked <= calls + 3]).toEqual([kind, true]);
      best[kind] = Math.min(best[kind] ?? Infinity, next.elapsed);
    };
    const has = (rel: string) => (change: VaultChange) => change.entries.some((entry) => entry.rel === rel);
    const edited = path.join(dir, "d0", "Note 1.md");
    const added = path.join(dir, "d0", "Added.md");
    const renamed = path.join(dir, "d0", "Renamed.md");
    for (let round = 0; round < 3; round++) {
      const text = (await fs.readFile(edited, "utf8")) + "\n[[Note 1]]\n";
      await follow("edited", () => fs.writeFile(edited, text), has("d0/Note 1.md"), 1);
      await follow("added", () => fs.writeFile(added, "# Added\n\n[[Note 0]]\n"), has("d0/Added.md"), 1);
      await follow(
        "renamed",
        () => fs.rename(added, renamed),
        (change) => has("d0/Renamed.md")(change) && change.removed.includes("d0/Added.md"),
        2,
      );
      await follow("removed", () => fs.unlink(renamed), (change) => change.removed.includes("d0/Renamed.md"), 1);
    }
    for (const [kind, ms] of Object.entries(best)) expectWithinBudget(`backlinks refresh: ${kind} one note`, ms, 1000);
    Vault.close(index.id);
  } finally {
    await removeCopy(dir);
  }
});

/** A branch holding `files`, with `aliases` (lower case) of its notes. */
function fakeBranch(files: string[], aliases: Record<string, string> = {}) {
  return {
    tree: { root: "/repo" },
    has: (relative: string) => files.includes(relative),
    noteNamed: (name: string) =>
      files.find((f) => f.slice(f.lastIndexOf("/") + 1).toLowerCase() === `${name}.md`) ?? null,
    notesRead: () => true,
    aliasNamed: (name: string) => aliases[name.toLowerCase()] ?? null,
  };
}

test("on a branch, links resolve among the branch's files", async () => {
  const branch = fakeBranch(["notes/Here.md", "notes/Near.md", "elsewhere/Branch Only.md"]);
  // The disk's index knows a note the branch does not have.
  const disk = {
    resolve: (name: string) => ({ path: name === "Disk Only" ? "/repo/Disk Only.md" : null, anchor: null, name, note: true }),
  };
  const text = "[[Near]] [[branch only]] [[Disk Only]] [up](../notes/Near.md)\n";
  expect((await branchLinks(text, "/repo/notes/Here.md", branch, disk)).map((l) => l.path)).toEqual([
    "/repo/notes/Near.md",
    "/repo/elsewhere/Branch Only.md",
  ]);
});

test("on a branch, aliases are the branch's notes', not the disk's", async () => {
  const branch = fakeBranch(["Here.md", "Old.md", "New.md"], { nickname: "New.md" });
  // On disk the alias is still another note's, and one is gone from the branch.
  const disk = {
    resolve: (name: string) => ({
      path: name === "Nickname" || name === "gone alias" ? "/repo/Old.md" : null,
      anchor: null,
      name,
      note: true,
    }),
  };
  expect((await branchLinks("[[Nickname]] [[gone alias]]\n", "/repo/Here.md", branch, disk)).map((l) => l.path)).toEqual([
    "/repo/New.md",
  ]);
});

test("on a branch, links without a suffix reach .markdown notes, by path too", async () => {
  const branch = fakeBranch(["notes/Here.md", "notes/Long.markdown", "notes/deep/Far.markdown", "top/Over.markdown"]);
  const disk = { resolve: (name: string) => ({ path: null, anchor: null, name, note: true }) };
  const text = "[[Long]] [[deep/Far]] [[top/Over]]\n";
  expect((await branchLinks(text, "/repo/notes/Here.md", branch, disk)).map((l) => l.path)).toEqual([
    "/repo/notes/Long.markdown",
    "/repo/notes/deep/Far.markdown",
    "/repo/top/Over.markdown",
  ]);
});

test("on a branch, a link written with a suffix is not the other kind of note", async () => {
  const branch = fakeBranch(["Here.md", "a/Both.md", "b/Both.markdown"]);
  const disk = { resolve: (name: string) => ({ path: "/repo/a/Both.md", anchor: null, name, note: true }) };
  expect(await branchLinks("[[Both.markdown]] [gone](Both.md)\n", "/repo/Here.md", branch, disk)).toEqual([]);
  expect((await branchLinks("[[Both.md]] [it](b/Both.markdown)\n", "/repo/Here.md", branch, disk)).map((l) => l.path)).toEqual([
    "/repo/a/Both.md",
    "/repo/b/Both.markdown",
  ]);
});
