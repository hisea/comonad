// The shapes of Settings' controls: the theme popups, the square step buttons
// and where "Reset to default" sits.

import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { open, test, waitFor, WORK } from "../testing/testing";

type App = Awaited<ReturnType<typeof open>>;

async function start(settings: Record<string, unknown>): Promise<{ app: App; data: string }> {
  const data = path.join(WORK, `settings-shapes-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  await fs.mkdir(data, { recursive: true });
  await fs.writeFile(`${data}/settings.json`, JSON.stringify(settings) + "\n");
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1100,
    height: 800,
    colorScheme: "light",
    modules: {
      "comonad-native": {
        "Launch.args": () => [data],
        "Launch.cwd": () => "/",
        "Launch.storeDirForTests": () => `${data}/annotations`,
      },
    },
  });
  await app.waitFor("id:file-tree");
  await app.keyboard.press("mod+,");
  await app.waitFor("id:settings-view");
  return { app, data };
}

async function themeSaved(app: App, data: string, id: string): Promise<void> {
  await waitFor(async () => {
    try {
      return JSON.parse(await fs.readFile(`${data}/settings.json`, "utf8")).themeLight === id;
    } catch {
      return false;
    }
  }, { app });
}

/** How far the middle of `inner` is from the middle of `outer`, in points. */
function offCentre(app: App, outer: string, inner: string): number {
  const a = app.layout(outer)!;
  const b = app.layout(inner)!;
  return Math.max(
    Math.abs(a.x + a.width / 2 - (b.x + b.width / 2)),
    Math.abs(a.y + a.height / 2 - (b.y + b.height / 2)),
  );
}

test("Reset to default is level with the first row of its control", async () => {
  const { app } = await start({
    fonts: { code: { family: "Menlo, Courier New", size: 15 } },
    appearance: "dark",
  });
  await app.press("id:settings-part:fonts");
  for (const [key, firstRow] of [
    ["fonts.code.family", "id:settings-code-font:primary"],
    ["fonts.code.size", "id:settings-code-size"],
  ]) {
    await app.waitFor(`id:settings-reset:${key}`);
    const reset = app.layout(`id:settings-reset:${key}`)!;
    expect(reset.y).toBe(app.layout(`id:settings-control:${key}`)!.y);
    expect(reset.y).toBe(app.layout(firstRow)!.y);
    expect(reset.height).toBe(app.layout(firstRow)!.height);
  }
  await app.press("id:settings-part:appearance");
  await app.waitFor("id:settings-reset:appearance");
  const reset = app.layout("id:settings-reset:appearance")!;
  const choice = app.layout("id:settings-appearance:dark")!;
  expect(reset.y).toBe(choice.y);
  expect(reset.height).toBe(choice.height);
});

test("the step buttons are square, their mark in the middle", async () => {
  const { app } = await start({});
  await app.press("id:settings-part:fonts");
  for (const id of ["settings-code-size:up", "settings-code-size:down", "settings-zoom-in", "settings-zoom-out"]) {
    await app.waitFor(`id:${id}`);
    const button = app.layout(`id:${id}`)!;
    expect(button.width).toBe(button.height);
    expect(offCentre(app, `id:${id}`, `id:${id}:icon`)).toBeLessThanOrEqual(0.5);
  }
});

test("a theme popup lists the themes, the current one checked, and applies the choice", async () => {
  const { app, data } = await start({ themeLight: "paper" });
  await app.press("id:settings-part:appearance");
  await app.waitFor("id:settings-theme-light");
  expect(app.shows("id:settings-theme-light:list")).toBe(false);

  await app.press("id:settings-theme-light");
  await app.waitFor("id:settings-theme-light:list");
  expect(app.shows("id:settings-theme-light-current:paper")).toBe(true);
  expect(app.shows("id:settings-theme-light-current:night")).toBe(false);

  // Escape closes the list and leaves the page and the choice.
  await app.keyboard.press("escape");
  await app.waitFor("id:settings-theme-light:list", { state: "gone" });
  expect(app.shows("id:settings-view")).toBe(true);

  // The arrows move the highlight, Home and End go to the ends; the parts
  // list behind does not move.
  await app.press("id:settings-theme-light");
  await app.keyboard.press("end");
  await app.keyboard.press("home");
  await app.keyboard.press("down");
  await app.keyboard.press("enter");
  await app.waitFor("id:settings-theme-light:list", { state: "gone" });
  await themeSaved(app, data, "instrument");
  expect(app.texts()).toContain("Instrument");
  expect(app.shows("id:settings-row:themeLight")).toBe(true);

  await app.press("id:settings-theme-light");
  expect(app.shows("id:settings-theme-light-current:instrument")).toBe(true);
  await app.press("id:settings-theme-light:github");
  await themeSaved(app, data, "github");
});
