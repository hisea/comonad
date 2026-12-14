// The Backlinks panel in the app: the toolbar, the key and the palette open
// it, a press opens the linking note at its link, unlinked mentions wait to be
// opened, and the panel follows a note added or renamed on disk.

import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { OBSIDIAN_FIXTURE, copyFixture, removeCopy, open, test } from "../testing/testing";

function native(args: string[]) {
  return {
    "comonad-native": {
      "Folders.pick": () => null,
      "Launch.args": () => args,
      "Launch.cwd": () => "/",
    },
  };
}

type App = Awaited<ReturnType<typeof open>>;

async function openVault(dir = OBSIDIAN_FIXTURE): Promise<App> {
  const app = await open("../App.tsx", { platform: "macos", width: 1200, height: 1000, modules: native([dir]), host: {} });
  await app.waitFor("id:file-tree");
  return app;
}

test("the toolbar opens the Backlinks panel, and a press opens the linking note at its link", async () => {
  const app = await openVault();
  await app.press("text:Note With Spaces.md");
  await app.waitFor("text:A note whose name has spaces.");
  await app.press("id:toggle-backlinks");
  await app.waitFor("id:backlinks-panel");
  await app.waitFor("id:backlink-group:Home.md");
  expect(app.texts()).toContain("4");
  const home = await fs.readFile(path.join(OBSIDIAN_FIXTURE, "Home.md"), "utf8");
  const line = home.split("\n").findIndex((l) => l.includes("[Standard Markdown]"));
  expect(line).toBeGreaterThan(0);
  await app.press(`id:backlink:Home.md:${line}:2`);
  await app.waitFor("id:markdown-view");
  await app.waitUntil(() => app.texts().some((t) => t.includes("Vault Home")));
});

test("a key and the palette open the panel too", async () => {
  const app = await openVault();
  await app.press("text:Note With Spaces.md");
  await app.waitFor("text:A note whose name has spaces.");
  await app.keyboard.press("mod+shift+l");
  await app.waitFor("id:backlinks-panel");
  // The command is in the palette under the panel's name.
  await app.press("id:toggle-backlinks");
  await app.waitFor("id:backlinks-panel", { state: "gone" });
  await app.keyboard.press("mod+shift+p");
  await app.waitFor("id:command-palette");
  await app.waitFor("id:quick-input");
  await app.type("id:quick-input", "Show Backlinks");
  await app.waitFor("id:command:backlinks.show");
  await app.keyboard.press("enter");
  await app.waitFor("id:backlinks-panel");
});

test("unlinked mentions are collapsed and computed only when opened, and skip code and links", async () => {
  const app = await openVault();
  await app.press("text:Aliased.md");
  await app.waitFor("text:This note is found by its alias.");
  await app.press("id:toggle-backlinks");
  await app.waitFor("id:backlinks-panel");
  // Collapsed: no mention is shown until the section is opened.
  expect(app.shows("id:unlinked-list")).toBe(false);
  expect(app.shows("id:unlinked-group:Mentions.md")).toBe(false);
  await app.press("id:unlinked-toggle");
  await app.waitFor("id:unlinked-group:Mentions.md");
  const texts = app.texts();
  expect(texts).not.toContain("Alternative in code");
  expect(texts).not.toContain("Alternative in a fence");
  expect(texts).not.toContain("is a link");
});

test("a note with thousands of backlinks renders only the rows in view", async () => {
  const dir = await copyFixture("backlinks-virtual", OBSIDIAN_FIXTURE);
  const many = Array.from({ length: 2_000 }, () => "[[Note With Spaces]]").join("\n");
  await fs.writeFile(path.join(dir, "Many.md"), `${many}\n`);
  const app = await openVault(dir);
  try {
    await app.press("text:Note With Spaces.md");
    await app.waitFor("text:A note whose name has spaces.");
    await app.press("id:toggle-backlinks");
    await app.waitFor("id:backlinks-panel");
    await app.waitFor("id:backlinks-count");
    expect(app.shows("id:backlink:Many.md:0:0")).toBe(true);
    expect(app.shows("id:backlink:Many.md:1999:0")).toBe(false);
  } finally {
    await removeCopy(dir);
  }
});

test("a backlink excerpt with a long unbroken token stays inside a narrow sidebar", async () => {
  const dir = await copyFixture("backlinks-long-token", OBSIDIAN_FIXTURE);
  await fs.writeFile(path.join(dir, "LongToken.md"), `[[Note With Spaces]] ${"x".repeat(400)}\n`);
  const app = await openVault(dir);
  try {
    await app.press("text:Note With Spaces.md");
    await app.waitFor("text:A note whose name has spaces.");
    await app.press("id:toggle-backlinks");
    await app.waitFor("id:backlinks-panel");
    await app.waitFor("id:backlink:LongToken.md:0:0");
    const start = app.layout("id:sidebar-pane")!;
    await app.drag("id:sidebar-resize", { x: start.width - 220 });
    await app.waitUntil(() => Math.abs(app.layout("id:sidebar-pane")!.width - 220) < 2);
    const pane = app.layout("id:sidebar-pane")!;
    const row = app.layout("id:backlink:LongToken.md:0:0")!;
    const text = app.layout("id:backlink-text:LongToken.md:0:0")!;
    expect(row.x).toBeGreaterThanOrEqual(pane.x);
    expect(row.x + row.width).toBeLessThanOrEqual(pane.x + pane.width + 0.5);
    expect(text.x + text.width).toBeLessThanOrEqual(row.x + row.width + 0.5);
    expect(row.clipped).toBe(false);
  } finally {
    app.dispose();
    await removeCopy(dir);
  }
});

test("the panel follows a note added and renamed on disk within a second", async () => {
  const dir = await copyFixture("backlinks-panel-updates", OBSIDIAN_FIXTURE);
  const app = await openVault(dir);
  try {
    await app.press("text:Note With Spaces.md");
    await app.waitFor("text:A note whose name has spaces.");
    await app.press("id:toggle-backlinks");
    await app.waitFor("id:backlinks-panel");
    await app.waitFor("id:backlink-group:Home.md");
    await fs.writeFile(path.join(dir, "New.md"), "# New\n\n[[Note With Spaces]]\n");
    await app.waitFor("id:backlink-group:New.md");
    await fs.rename(path.join(dir, "New.md"), path.join(dir, "Renamed.md"));
    await app.waitFor("id:backlink-group:Renamed.md");
    await app.waitFor("id:backlink-group:New.md", { state: "gone" });
  } finally {
    await removeCopy(dir);
  }
});

test("Links from here follows edits that are not saved", async () => {
  const dir = await copyFixture("backlinks-unsaved-links", OBSIDIAN_FIXTURE);
  const file = path.join(dir, "Note With Spaces.md");
  const before = await fs.readFile(file, "utf8");
  const app = await openVault(dir);
  try {
    await app.press("text:Note With Spaces.md");
    await app.waitFor("text:A note whose name has spaces.");
    await app.press("id:toggle-backlinks");
    await app.waitFor("id:backlinks-panel");
    expect(app.shows("id:link-to:Aliased")).toBe(false);
    await app.press("id:toggle-edit");
    await app.waitFor("id:code-editor");
    await app.type("id:code-editor", "[[Aliased]]\n");
    await app.waitFor("id:link-to:Aliased");
    expect(await fs.readFile(file, "utf8")).toBe(before);
  } finally {
    app.dispose();
    await removeCopy(dir);
  }
});
