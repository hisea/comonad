import { expect, test } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { Vault } from "comonad-native";
import { OBSIDIAN_FIXTURE, WORK, copyFixture, removeCopy } from "../testing/testing";
import { lookupFor, resolveEntry, vaultFor, isImageName, type VaultState } from "./vault";

/** Waits until `ready`, or fails after five seconds. */
async function until(ready: () => boolean, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (!ready()) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 20));
  }
}

/** A vault state whose index is there. */
async function loaded(file: string): Promise<VaultState> {
  const state = vaultFor(path.dirname(file), file);
  await until(() => state.version() > 0);
  return state;
}

test("a folder with .obsidian is a vault, and its attachment folder is read", async () => {
  const home = path.join(OBSIDIAN_FIXTURE, "Home.md");
  const vault = await loaded(home);
  expect(vault.vault).toBe(true);
  expect(vault.root).toBe(OBSIDIAN_FIXTURE);
  expect(vault.attachmentFolder).toBe("attachments");
  vault.release();
});

test("a vault nested below the open folder is found from the opened note", async () => {
  const dir = path.join(WORK, `nested-vault-${Date.now()}`);
  const vault = path.join(dir, "vault");
  await fs.mkdir(path.join(vault, ".obsidian"), { recursive: true });
  await fs.mkdir(path.join(vault, "assets"), { recursive: true });
  await fs.writeFile(path.join(vault, ".obsidian", "app.json"), JSON.stringify({ attachmentFolderPath: "assets" }));
  await fs.writeFile(path.join(vault, "Home.md"), "# Home\n\n[[Note]]\n");
  await fs.writeFile(path.join(vault, "Note.md"), "# Note\n");
  const note = path.join(vault, "Home.md");
  try {
    // The open folder is the repository root, but the note is in a vault below it.
    const index = await Vault.index(note, dir);
    expect(index.vault).toBe(true);
    expect(index.root).toBe(vault);
    expect(index.attachmentFolder).toBe("assets");
    expect(index.entries.some((e) => e.rel === "Note.md")).toBe(true);
    Vault.close(index.id);

    const state = vaultFor(dir, note);
    await until(() => state.version() > 0);
    expect(state.root).toBe(vault);
    expect(state.resolve("Note", null, note).path).toBe(path.join(vault, "Note.md"));
    state.release();
  } finally {
    await rm(dir);
  }
});

test("outside a vault, the open folder is indexed even when the note is in a subfolder", async () => {
  const dir = path.join(WORK, `plain-folder-${Date.now()}`);
  const notes = path.join(dir, "notes");
  await fs.mkdir(notes, { recursive: true });
  await fs.writeFile(path.join(notes, "Home.md"), "# Home\n");
  await fs.writeFile(path.join(notes, "Note.md"), "# Note\n");
  const index = await Vault.index(path.join(notes, "Home.md"), dir);
  try {
    expect(index.vault).toBe(false);
    expect(index.root).toBe(dir);
    expect(index.entries.some((e) => e.rel === "notes/Note.md")).toBe(true);
  } finally {
    Vault.close(index.id);
    await rm(dir);
  }
});

test("a wikilink resolves: explicit path first, then name anywhere by folder and path length", async () => {
  const home = path.join(OBSIDIAN_FIXTURE, "Home.md");
  const vault = await loaded(home);
  try {
    // Same folder first: Home.md is at the root, so the root's Note wins.
    expect(vault.resolve("Note", null, home).path).toBe(path.join(OBSIDIAN_FIXTURE, "Note.md"));
    // From folder/Nested.md, the folder's Note is nearer.
    const nested = path.join(OBSIDIAN_FIXTURE, "folder", "Nested.md");
    expect(vault.resolve("Note", null, nested).path).toBe(path.join(OBSIDIAN_FIXTURE, "folder", "Note.md"));
    // An explicit path is taken before a name.
    expect(vault.resolve("folder/Note", null, home).path).toBe(path.join(OBSIDIAN_FIXTURE, "folder", "Note.md"));
    // With or without .md, and names with spaces, any case.
    expect(vault.resolve("Note.md", null, home).path).toBe(path.join(OBSIDIAN_FIXTURE, "Note.md"));
    expect(vault.resolve("Note With Spaces", null, home).path).toBe(path.join(OBSIDIAN_FIXTURE, "Note With Spaces.md"));
    expect(vault.resolve("note with spaces", null, home).path).toBe(path.join(OBSIDIAN_FIXTURE, "Note With Spaces.md"));
    // An alias resolves a note.
    expect(vault.resolve("Aliased Note", null, home).path).toBe(path.join(OBSIDIAN_FIXTURE, "Aliased.md"));
    expect(vault.resolve("start", null, home).path).toBe(path.join(OBSIDIAN_FIXTURE, "Home.md"));
    // A missing note resolves to nothing, and keeps the name.
    const missing = vault.resolve("Missing Note", null, home);
    expect(missing.path).toBe(null);
    expect(missing.name).toBe("Missing Note");
    // A heading or block is kept with the note.
    expect(vault.resolve("Note", "Heading", home).anchor).toBe("Heading");
    expect(vault.resolve("Note", "^block-id", home).anchor).toBe("^block-id");
    // A link to a heading of the same file names this file.
    expect(vault.resolve("", "Heading", home)).toEqual({ path: home, anchor: "Heading", name: "", note: true });
  } finally {
    vault.release();
  }
});

test("an embed resolves attachments by name, preferring the attachment folder and the same folder", async () => {
  const home = path.join(OBSIDIAN_FIXTURE, "Home.md");
  const vault = await loaded(home);
  try {
    expect(vault.resolveAttachment("image.png", home).path).toBe(
      path.join(OBSIDIAN_FIXTURE, "attachments", "image.png"),
    );
    expect(vault.resolveAttachment("paper.pdf", home).path).toBe(
      path.join(OBSIDIAN_FIXTURE, "attachments", "paper.pdf"),
    );
    expect(vault.resolveAttachment("audio.mp3", home).path).toBe(
      path.join(OBSIDIAN_FIXTURE, "attachments", "audio.mp3"),
    );
    // A note embedded by name is a note.
    expect(vault.resolveAttachment("Note", home).note).toBe(true);
    expect(vault.resolveAttachment("nothing.png", home).path).toBe(null);
    expect(isImageName("image.png")).toBe(true);
    expect(isImageName("paper.pdf")).toBe(false);
  } finally {
    vault.release();
  }
});

test("the index follows files added while the folder is open", async () => {
  const dir = await copyFixture("vault-refresh", OBSIDIAN_FIXTURE);
  const index = await Vault.index(dir, "");
  try {
    await fs.writeFile(path.join(dir, "New Note.md"), "# New\n");
    const change = await Vault.refresh(index.id);
    expect(change.entries.some((e) => e.rel === "New Note.md")).toBe(true);
    await fs.unlink(path.join(dir, "New Note.md"));
    const again = await Vault.refresh(index.id);
    expect(again.removed).toContain("New Note.md");
  } finally {
    Vault.close(index.id);
    await removeCopy(dir);
  }
});

test("a vault of 20,000 notes indexes within 1 s, and a link resolves under 1 ms", async () => {
  const dir = path.join(WORK, `vault-20k-${Date.now()}`);
  await fs.mkdir(path.join(dir, ".obsidian"), { recursive: true });
  await fs.writeFile(path.join(dir, ".obsidian", "app.json"), JSON.stringify({ attachmentFolderPath: "attachments" }));
  const count = 20_000;
  for (let start = 0; start < count; start += 500) {
    const bucket = Math.floor(start / 5000);
    await fs.mkdir(path.join(dir, `d${bucket}`), { recursive: true });
    const writes: Promise<void>[] = [];
    for (let i = start; i < Math.min(count, start + 500); i++) {
      writes.push(
        fs.writeFile(
          path.join(dir, `d${Math.floor(i / 5000)}`, `Note ${i}.md`),
          `---\naliases: [Alias ${i}]\n---\n# Note ${i}\n`,
        ),
      );
      if (writes.length === 100) {
        await Promise.all(writes);
        writes.length = 0;
      }
    }
    await Promise.all(writes);
  }
  try {
    const started = performance.now();
    const index = await Vault.index(dir, "");
    const elapsed = performance.now() - started;
    console.log(`vault index: ${count} notes in ${elapsed.toFixed(1)} ms`);
    expect(index.entries.length).toBe(count);
    // The budget the task sets.
    expect(elapsed).toBeLessThan(1000);

    const lookup = lookupFor(index.entries);
    const at = performance.now();
    const rounds = 1000;
    for (let i = 0; i < rounds; i++) {
      const target = resolveEntry(lookup, `Note ${i * 17 % count}`, "", true);
      if (!target) throw new Error("not found");
    }
    const per = (performance.now() - at) / rounds;
    console.log(`vault resolve: ${per.toFixed(4)} ms per link`);
    expect(per).toBeLessThan(1);
    Vault.close(index.id);
  } finally {
    await rm(dir);
  }
});

/** Removes a test folder. */
async function rm(dir: string): Promise<void> {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (let i = 0; i < entries.length; i += 100) {
    await Promise.all(
      entries.slice(i, i + 100).map((e) => {
        const p = path.join(dir, e.name);
        return e.isDirectory() ? rm(p) : fs.unlink(p);
      }),
    );
  }
  await fs.rmdir(dir);
}
