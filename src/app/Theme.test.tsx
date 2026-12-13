import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { copyFixture, removeCopy, WORK, open, test } from "../testing/testing";

type App = Awaited<ReturnType<typeof open>>;

async function tempData(name: string): Promise<string> {
  const dir = path.join(WORK, `${name}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

function native(folder: string, data: string) {
  return {
    "comonad-native": {
      "Folders.pick": () => null,
      "Launch.args": () => [folder],
      "Launch.cwd": () => "/",
      // The store lives in <data>/annotations; settings.json is beside it.
      "Launch.storeDirForTests": () => `${data}/annotations`,
    },
  };
}

async function start(folder: string, data: string, colorScheme: "light" | "dark" = "light"): Promise<App> {
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1000,
    height: 700,
    colorScheme,
    modules: native(folder, data),
  });
  await app.waitFor("id:file-tree");
  return app;
}

/** The resolved color of the location pill's branch, which follows `foreground`. */
function foreground(app: App): string {
  try {
    return app.spanStyle("id:location-branch-foreground").color;
  } catch {
    return "";
  }
}

const PAPER_LIGHT = "#2b2722ff";
const NIGHT_DARK = "#e6e8ebff";
const INSTRUMENT_LIGHT = "#16181dff";
const GITHUB_DARK = "#e6edf3ff";
const GITHUB_LIGHT = "#1f2328ff";

test("settings.json selects the theme and appearance at start", async () => {
  const folder = await copyFixture("theme-start");
  const data = await tempData("theme-start-data");
  await fs.writeFile(
    `${data}/settings.json`,
    JSON.stringify({ theme: "github", appearance: "dark" }, null, 2) + "\n",
  );
  const app = await start(folder, data);
  await app.waitUntil(() => foreground(app) === GITHUB_DARK);
  expect(foreground(app)).toBe(GITHUB_DARK);
  app.dispose();
  await removeCopy(folder);
});

test("Settings switches the UI theme and appearance, and keeps them in settings.json", async () => {
  const folder = await copyFixture("theme-settings");
  const data = await tempData("theme-settings-data");
  const app = await start(folder, data);
  await app.waitUntil(() => foreground(app) === PAPER_LIGHT);

  await app.keyboard.press("mod+,");
  await app.waitFor("id:settings-view");
  await app.press("id:settings-part:appearance");
  await app.waitFor("id:settings-appearance:system");
  expect(app.shows("id:settings-appearance:system")).toBe(true);
  await app.press("id:settings-theme-light");
  await app.press("id:settings-theme-light:github");
  await app.waitUntil(() => foreground(app) === GITHUB_LIGHT);
  await app.press("id:settings-theme-dark");
  await app.press("id:settings-theme-dark:github");
  await app.press("id:settings-appearance:dark");
  await app.waitUntil(() => foreground(app) === GITHUB_DARK);

  await app.waitUntil(async () => {
    try {
      const saved = JSON.parse(await fs.readFile(`${data}/settings.json`, "utf8"));
      return saved.themeLight === "github" && saved.themeDark === "github" && saved.appearance === "dark";
    } catch {
      return false;
    }
  });
  const saved = JSON.parse(await fs.readFile(`${data}/settings.json`, "utf8"));
  expect(saved.themeLight).toBe("github");
  expect(saved.themeDark).toBe("github");
  expect(saved.appearance).toBe("dark");

  await app.keyboard.press("escape");
  await app.waitFor("id:settings-view", { state: "gone" });
  app.dispose();
  await removeCopy(folder);
});

test("an invalid settings file falls back to defaults, says so, and is only replaced by a change", async () => {
  const folder = await copyFixture("theme-invalid");
  const data = await tempData("theme-invalid-data");
  const broken = "{ this is not json\n";
  await fs.writeFile(`${data}/settings.json`, broken);
  const app = await start(folder, data);
  await app.waitUntil(() => foreground(app) === PAPER_LIGHT);
  await app.waitFor("id:settings-invalid-notice");
  expect(await fs.readFile(`${data}/settings.json`, "utf8")).toBe(broken);

  await app.keyboard.press("mod+,");
  await app.waitFor("id:settings-view");
  await app.press("id:settings-part:appearance");
  await app.waitFor("id:settings-appearance:system");
  await app.press("id:settings-appearance:dark");
  await app.waitUntil(async () => {
    try {
      const saved = JSON.parse(await fs.readFile(`${data}/settings.json`, "utf8"));
      return saved.appearance === "dark";
    } catch {
      return false;
    }
  });
  const saved = JSON.parse(await fs.readFile(`${data}/settings.json`, "utf8"));
  expect(saved.themeLight).toBe("paper");
  expect(saved.themeDark).toBe("night");
  expect(saved.appearance).toBe("dark");

  app.dispose();
  await removeCopy(folder);
});

test("the Color theme palette previews as the selection moves, and Escape restores the theme", async () => {
  const folder = await copyFixture("theme-preview");
  const data = await tempData("theme-preview-data");
  const app = await start(folder, data);
  await app.waitUntil(() => foreground(app) === PAPER_LIGHT);

  await app.keyboard.press("mod+shift+p");
  await app.type("id:quick-input", "color theme");
  await app.waitFor("id:command:theme.color");
  await app.keyboard.press("enter");
  await app.waitFor("id:theme-palette");
  await app.waitFor("id:theme:paper");  expect(app.accessibility("id:theme:paper")?.selected).toBe(true);

  // Instrument is the next theme: moving previews it before Enter or a press.
  await app.keyboard.press("down");  await app.waitUntil(() => foreground(app) === INSTRUMENT_LIGHT);
  await app.keyboard.press("escape");
  await app.waitFor("id:theme-palette", { state: "gone" });  await app.waitUntil(() => foreground(app) === PAPER_LIGHT);

  // Escape kept no preview: nothing was written.
  await expect(fs.readFile(`${data}/settings.json`, "utf8")).rejects.toThrow();

  // Choosing the next theme keeps it, and writes it.
  await app.keyboard.press("mod+shift+p");
  await app.type("id:quick-input", "color theme");
  await app.waitFor("id:command:theme.color");
  await app.keyboard.press("enter");
  await app.waitFor("id:theme-palette");
  await app.keyboard.press("down");
  await app.keyboard.press("enter");
  await app.waitFor("id:theme-palette", { state: "gone" });  await app.waitUntil(() => foreground(app) === INSTRUMENT_LIGHT);
  await app.waitUntil(async () => {
    try {
      const saved = JSON.parse(await fs.readFile(`${data}/settings.json`, "utf8"));
      return saved.themeLight === "instrument";
    } catch {
      return false;
    }
  });

  app.dispose();
  await removeCopy(folder);
});

test("a valid settings file keeps keys a later task adds", async () => {
  const folder = await copyFixture("theme-extra-keys");
  const data = await tempData("theme-extra-keys-data");
  await fs.writeFile(
    `${data}/settings.json`,
    JSON.stringify({ theme: "comonad", appearance: "light", font: { size: 15 } }, null, 2) + "\n",
  );
  const app = await start(folder, data);
  await app.keyboard.press("mod+,");
  await app.waitFor("id:settings-view");
  await app.press("id:settings-part:appearance");
  await app.waitFor("id:settings-appearance:system");
  await app.press("id:settings-appearance:dark");
  await app.waitUntil(async () => {
    try {
      const saved = JSON.parse(await fs.readFile(`${data}/settings.json`, "utf8"));
      return saved.appearance === "dark";
    } catch {
      return false;
    }
  });
  const saved = JSON.parse(await fs.readFile(`${data}/settings.json`, "utf8"));
  expect(saved.font).toEqual({ size: 15 });
  app.dispose();
  await removeCopy(folder);
});

test("System follows the system appearance live", async () => {
  const folder = await copyFixture("theme-system");
  const data = await tempData("theme-system-data");
  const app = await start(folder, data);
  await app.waitUntil(() => foreground(app) === PAPER_LIGHT);
  // The setting is System (the default), so the app follows the system.
  await app.setColorScheme("dark");
  await app.waitUntil(() => foreground(app) === NIGHT_DARK);
  await app.setColorScheme("light");
  await app.waitUntil(() => foreground(app) === PAPER_LIGHT);
  app.dispose();
  await removeCopy(folder);
});

test("Toggle light/dark switches the appearance and persists it", async () => {
  const folder = await copyFixture("theme-toggle");
  const data = await tempData("theme-toggle-data");
  const app = await start(folder, data);
  await app.waitUntil(() => foreground(app) === PAPER_LIGHT);

  await app.keyboard.press("mod+shift+p");
  await app.type("id:quick-input", "toggle light");
  await app.waitFor("id:command:theme.toggle");
  await app.keyboard.press("enter");
  await app.waitUntil(() => foreground(app) !== PAPER_LIGHT);
  await app.waitUntil(async () => {
    try {
      const saved = JSON.parse(await fs.readFile(`${data}/settings.json`, "utf8"));
      return saved.appearance === "dark";
    } catch {
      return false;
    }
  });

  app.dispose();
  await removeCopy(folder);
});

test("light and dark themes are chosen separately, and the icon set follows the setting", async () => {
  const folder = await copyFixture("theme-pair");
  const data = await tempData("theme-pair-data");
  const app = await start(folder, data);
  try {
    await app.waitUntil(() => foreground(app) === PAPER_LIGHT);
    await app.keyboard.press("mod+,");
    await app.waitFor("id:settings-view");
    await app.press("id:settings-part:appearance");
    await app.waitFor("id:settings-theme-light");

    // The light choice leaves the dark choice alone.
    await app.press("id:settings-theme-light");
    await app.press("id:settings-theme-light:github");
    await app.waitUntil(() => foreground(app) === GITHUB_LIGHT);
    const lightOnly = JSON.parse(await fs.readFile(`${data}/settings.json`, "utf8"));
    expect(lightOnly.themeLight).toBe("github");
    expect(lightOnly.themeDark).toBe("night");

    await app.press("id:settings-theme-dark");
    await app.press("id:settings-theme-dark:paper");
    await app.press("id:settings-appearance:dark");
    await app.waitUntil(() => foreground(app) === "#2b2722ff".replace("2b2722", "e8e0d4"));
    const both = JSON.parse(await fs.readFile(`${data}/settings.json`, "utf8"));
    expect(both.themeLight).toBe("github");
    expect(both.themeDark).toBe("paper");

    // The icon set is a setting of its own and is written at once.
    await app.press("id:settings-file-icons:material");
    await app.waitUntil(async () => {
      try {
        const saved = JSON.parse(await fs.readFile(`${data}/settings.json`, "utf8"));
        return saved.fileIcons === "material";
      } catch {
        return false;
      }
    });
    await app.press("id:settings-file-icons:none");
    await app.waitUntil(async () => {
      try {
        const saved = JSON.parse(await fs.readFile(`${data}/settings.json`, "utf8"));
        return saved.fileIcons === "none";
      } catch {
        return false;
      }
    });
    await app.press("id:settings-file-icons:comonad");
    await app.waitUntil(async () => {
      try {
        const saved = JSON.parse(await fs.readFile(`${data}/settings.json`, "utf8"));
        return saved.fileIcons === "comonad";
      } catch {
        return false;
      }
    });
  } finally {
    app.dispose();
    await removeCopy(folder);
  }
});
