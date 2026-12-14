// The sidebar panels' layout: one title row shared by every view, a scope row
// that never runs past the sidebar, and one-line rows whose text has room.
// The widths are the sidebar's minimum and a wide sidebar, as in the owner's
// screenshot.

import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { createAnnotation } from "./model";
import { resolveScope } from "./scope";
import { saveAnnotations } from "./store";
import { WORK, copyFixture, removeCopy, open, test } from "../testing/testing";

type App = Awaited<ReturnType<typeof open>>;

/** The launch parameters for the fixture and a store of the test's own. */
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

/** Opens the fixture with one annotation (pending or already sent) or none, and the Annotations panel showing. */
async function openPanel(
  name: string,
  withNote: boolean,
  status: "pending" | "sent" = "pending",
): Promise<{ app: App; dir: string; data: string }> {
  const dir = await copyFixture(name);
  const data = path.join(WORK, `${name}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  await fs.mkdir(data, { recursive: true });
  if (withNote) {
    const text = await fs.readFile(path.join(dir, "src/main.rs"), "utf8");
    const note = {
      ...createAnnotation({
        id: "sidebar-note",
        path: "src/main.rs",
        text,
        range: { start: { line: 2, column: 0 }, end: { line: 2, column: 28 } },
        content: { kind: "comment", text: "Why a String?" },
      }),
      status,
    };
    await saveAnnotations(`${data}/annotations`, await resolveScope(dir), [note]);
  }
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1200,
    height: 800,
    modules: native(dir, data),
  });
  await app.waitFor("id:file-tree");
  await app.press("id:toggle-annotations");
  await app.waitFor("id:annotations-panel");
  return { app, dir, data };
}

/** Drags the sidebar's edge to `width` points and waits for it to settle. */
async function setWidth(app: App, width: number): Promise<void> {
  const now = app.layout("id:sidebar-pane")!.width;
  // The sidebar grows with a leftward drag, as the resize handle says.
  await app.drag("id:sidebar-resize", { x: now - width });
  await app.waitUntil(() => Math.abs(app.layout("id:sidebar-pane")!.width - width) < 2);
}

/** Every named view of the panel stays inside the sidebar, and its text has room. */
function expectInside(app: App, ids: string[]): void {
  const pane = app.layout("id:sidebar-pane")!;
  for (const id of ids) {
    const frame = app.layout(`id:${id}`);
    expect([id, frame !== null]).toEqual([id, true]);
    if (!frame) continue;
    expect([
      id,
      frame.x >= pane.x - 0.5 && frame.x + frame.width <= pane.x + pane.width + 0.5,
    ]).toEqual([id, true]);
  }
}

/** Text that a sliver would squeeze: each is at least 40 points wide. */
function expectTextHasRoom(app: App, ids: string[]): void {
  for (const id of ids) {
    const frame = app.layout(`id:${id}`);
    expect([id, frame !== null]).toEqual([id, true]);
    if (frame) expect([id, frame.width >= 40]).toEqual([id, true]);
  }
}

for (const width of [220, 480]) {
  test(`the panels' rows stay inside the sidebar at ${width} points, with no squeezed text`, async () => {
    const { app, dir, data } = await openPanel(`sidebar-layout-${width}`, true);
    try {
      // The toolbar is the one switcher: the panel has no strip of its own.
      expect(app.shows("id:sidebar-strip")).toBe(false);
      expect(app.count("id:sidebar-view:annotations")).toBe(0);
      await setWidth(app, width);
      expect(Math.round(app.layout("id:sidebar-pane")!.width)).toBe(width);

      // The title row is one line: title, count badge, close.
      expect(app.texts()).toContain("Annotations");
      expect(app.texts()).toContain("1 pending");
      expect(app.shows("id:sidebar-close")).toBe(true);
      expect(app.layout("id:annotations-header")!.height).toBe(36);

      // The scope row is its own full-width row and its pill fits exactly.
      const panel = app.layout("id:annotations-panel")!;
      const pane = app.layout("id:sidebar-pane")!;
      const pill = app.layout("id:scope-pill")!;
      expect(pill.x).toBeGreaterThanOrEqual(pane.x);
      expect(pill.x + pill.width).toBeLessThanOrEqual(pane.x + pane.width);
      expect(pill.width).toBeLessThanOrEqual(panel.width);
      // A branch or commit icon, not a glyph.
      expect(app.shows("id:scope-kind")).toBe(true);
      expect(app.texts()).not.toContain("◆");

      const ids = [
        "annotations-header",
        "sidebar-title-label",
        "annotations-scope",
        "scope-pill",
        "scope-kind",
        "scope-name",
        "scope-chevron",
        "annotation-actions",
        "copy-for-agent",
        "copy-for-agent-icon",
        "copy-for-agent-label",
        "connect-agent",
        "annotation-filter",
        "filter:pending",
        "filter:handled",
        "filter:all",
        "panel:src/main.rs:3",
      ];
      expectInside(app, ids);
      expectTextHasRoom(app, ["sidebar-title-label", "pending-count", "scope-name", "copy-for-agent-label"]);

      // The actions row is a single line high.
      expect(app.layout("id:annotation-actions")!.height).toBeLessThanOrEqual(37);
      expect(app.shows("id:copy-for-agent-label")).toBe(true);
    } finally {
      app.dispose();
      await removeCopy(dir);
      await removeCopy(data);
    }
  });
}

test("a sent annotation's row keeps its status text whole at the minimum width", async () => {
  const { app, dir, data } = await openPanel("sidebar-layout-sent", true, "sent");
  try {
    await setWidth(app, 220);
    await app.press("id:sent-section");
    await app.waitFor("id:sent:src/main.rs:3");
    expect(app.texts()).toContain("sent");
    // The action buttons are icons, so the row's own text is not squeezed.
    const row = app.layout("id:panel:src/main.rs:3")!;
    const sent = app.layout("id:sent:src/main.rs:3")!;
    expect(sent.clipped).toBe(false);
    expect(sent.width).toBeGreaterThanOrEqual(20);
    expect(row.width).toBeGreaterThanOrEqual(140);
    expect(app.layout("id:unsend:src/main.rs:3")!.width).toBeLessThanOrEqual(30);
    expect(app.layout("id:resolve:src/main.rs:3")!.width).toBeLessThanOrEqual(30);
  } finally {
    app.dispose();
    await removeCopy(dir);
    await removeCopy(data);
  }
});

test("with nothing to copy the action stays one line and the reason is its tooltip", async () => {
  const { app, dir, data } = await openPanel("sidebar-layout-empty", false);
  try {
    await setWidth(app, 220);
    expect(app.shows("id:pending-count")).toBe(false);
    expect(app.layout("id:annotation-actions")!.height).toBeLessThanOrEqual(37);
    expect(app.enabled("id:copy-for-agent")).toBe(false);
    expect(app.shows("id:no-annotations")).toBe(true);
    expect(app.texts()).toContain("No annotations yet");
    expectTextHasRoom(app, ["sidebar-title-label", "scope-name", "copy-for-agent-label", "no-annotations-hint"]);

    // The reason is in the button's tooltip; nothing in the row squeezes it.
    await app.hover("id:copy-for-agent");
    await app.wait(400);
    expect(app.texts()).toContain("No pending annotations to copy");

    // The empty state is centred, with its hint.
    const panel = app.layout("id:annotations-panel")!;
    const empty = app.layout("id:no-annotations")!;
    expect(Math.abs(empty.width - panel.width)).toBeLessThanOrEqual(1);
    expect(empty.height).toBeGreaterThan(36);
  } finally {
    app.dispose();
    await removeCopy(dir);
    await removeCopy(data);
  }
});

test("every sidebar view shares the title row, and its close closes the sidebar", async () => {
  const { app, dir, data } = await openPanel("sidebar-layout-views", false);
  try {
    for (const [view, panel, title] of [
      ["changes", "changes-panel", "Changes"],
      ["search", "search-files-panel", "Search"],
      ["backlinks", "backlinks-panel", "Links"],
    ] as const) {
      await app.press(`id:toggle-${view}`);
      await app.waitFor(`id:${panel}`);
      expect(app.texts()).toContain(title);
      const pane = app.layout("id:sidebar-pane")!;
      const frame = app.layout(`id:${view === "search" ? "search" : view}-header`);
      expect([view, frame !== null]).toEqual([view, true]);
      if (frame) {
        expect(frame.x).toBeGreaterThanOrEqual(pane.x);
        expect(frame.x + frame.width).toBeLessThanOrEqual(pane.x + pane.width + 0.5);
      }
      expect(app.shows("id:sidebar-close")).toBe(true);
      expect(app.shows("id:sidebar-view:annotations")).toBe(false);
    }

    await app.press("id:sidebar-close");
    await app.waitFor("id:sidebar", { state: "gone" });
  } finally {
    app.dispose();
    await removeCopy(dir);
    await removeCopy(data);
  }
});
