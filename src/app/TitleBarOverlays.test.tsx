// The views drawn over the whole window, where the system's title bar is
// hidden: they keep clear of its controls.

import { expect } from "nsh/test";
import { FIXTURE, open, test } from "../testing/testing";

/** A hidden title bar with macOS's traffic lights, as `titleBar()` reports it. */
const LIGHTS = { height: 40, left: 78, right: 0 };

async function start(area: typeof LIGHTS, height = 800) {
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1000,
    height,
    modules: {
      "comonad-native": { "Launch.args": () => [FIXTURE], "Launch.cwd": () => "/" },
      // A headless window has no controls of its own.
      "nsh/desktop": { titleBar: area },
    },
  });
  await app.waitFor("id:file-tree");
  await app.keyboard.press("mod+,");
  await app.waitFor("id:settings-view");
  return app;
}

test("the Settings header is the title row, clear of the window's controls", async () => {
  const app = await start(LIGHTS);
  for (const id of ["settings-title", "settings-search", "settings-modified-filter"]) {
    expect(app.layout(`id:${id}`)!.x).toBeGreaterThan(LIGHTS.left);
  }
  const header = app.layout("id:settings-header")!;
  expect(header.y).toBe(0);
  expect(header.height).toBe(LIGHTS.height);
});

test("in full screen the Settings heading starts at the header's own padding", async () => {
  const app = await start({ height: 40, left: 0, right: 0 });
  expect(app.layout("id:settings-title")!.x).toBe(14);
});

test("the licenses card stays below the title bar in a low window", async () => {
  const app = await start(LIGHTS, 560);
  await app.press("id:settings-part:about");
  await app.press("id:settings-licenses");
  await app.waitFor("id:licenses-card");
  const card = app.layout("id:licenses-card")!;
  expect(card.y).toBeGreaterThanOrEqual(LIGHTS.height);
  expect(card.y + card.height).toBeLessThanOrEqual(560);
});

test("the About card stays below the title bar in a very low window", async () => {
  const app = await open("../../fixtures/about/Harness.tsx", {
    platform: "macos",
    width: 600,
    height: 200,
    modules: { "nsh/desktop": { titleBar: LIGHTS } },
  });
  await app.waitFor("id:about-card");
  const card = app.layout("id:about-card")!;
  expect(card.y).toBeGreaterThanOrEqual(LIGHTS.height);
  expect(card.y + card.height).toBeLessThanOrEqual(200);
});
