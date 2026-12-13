import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import {
  copyFixture,
  removeCopy,
  WORK,
  open,
  test,
  bestOf,
  expectWithinBudget,
  waitFor,
} from "../testing/testing";
import { settingKeys } from "./settings";
import { SETTING_ROWS, SETTINGS_PARTS } from "./settingsSchema";
import { iconUrls } from "./icons.generated";
import { filterFontChoices, fontChoices } from "./FontPicker";

type App = Awaited<ReturnType<typeof open>>;

const FAMILIES = [
  "Georgia",
  "Menlo",
  "New York",
  "SF Mono",
  "Andale Mono",
  "Courier New",
  "Fira Code",
  "JetBrains Mono",
  "Noto Sans SC",
  "Source Code Pro",
];

async function tempData(name: string): Promise<string> {
  const dir = path.join(WORK, `${name}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

function native(folder: string, data: string, extra: Record<string, unknown> = {}) {
  return {
    "comonad-native": {
      "Folders.pick": () => null,
      "Launch.args": () => [folder],
      "Launch.cwd": () => "/",
      "Launch.storeDirForTests": () => `${data}/annotations`,
      "Fonts.list": () => ({ families: FAMILIES, monospace: ["Menlo", "SF Mono", "Andale Mono", "Courier New", "Fira Code", "JetBrains Mono", "Source Code Pro"] }),
      ...extra,
    },
  };
}

async function start(
  folder: string,
  data: string,
  settings?: Record<string, unknown>,
  extra: Record<string, unknown> = {},
): Promise<App> {
  if (settings) await fs.writeFile(`${data}/settings.json`, JSON.stringify(settings, null, 2) + "\n");
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1100,
    height: 800,
    colorScheme: "light",
    modules: native(folder, data, extra),
  });
  await app.waitFor("id:file-tree");
  return app;
}

async function saved(data: string): Promise<Record<string, unknown>> {
  return JSON.parse(await fs.readFile(`${data}/settings.json`, "utf8"));
}

/** Waits until settings.json passes `check`, reading the file again between looks. */
async function untilSaved(
  app: App,
  data: string,
  check: (values: Record<string, unknown>) => boolean,
): Promise<void> {
  await waitFor(
    async () => {
      try {
        return check(await saved(data));
      } catch {
        // Not written yet, or between two writes: look again.
        return false;
      }
    },
    { app, what: "settings.json matching" },
  );
}

async function part(app: App, name: string): Promise<void> {
  await app.press(`id:settings-part:${name}`);
}

async function chooseFont(app: App, field: string, query: string, family: string): Promise<void> {
  await app.press(`id:${field}:open`);
  await app.waitFor("id:settings-font-picker");
  await app.type("id:settings-font-picker:search", query);
  await app.waitFor(`id:settings-font-picker:choose:${family}`);
  await app.press(`id:settings-font-picker:choose:${family}`);
}

async function addFallback(app: App, field: string, query: string, family: string): Promise<void> {
  await app.press(`id:${field}:add-fallback`);
  await app.waitFor("id:settings-font-picker");
  await app.type("id:settings-font-picker:search", query);
  await app.waitFor(`id:settings-font-picker:choose:${family}`);
  await app.press(`id:settings-font-picker:choose:${family}`);
}

async function addCustomFallback(app: App, field: string, text: string): Promise<void> {
  await app.press(`id:${field}:add-fallback`);
  await app.waitFor("id:settings-font-picker");
  await app.type("id:settings-font-picker:search", text);
  await app.waitFor("id:settings-font-picker:custom");
  await app.press("id:settings-font-picker:custom");
}

/** Replaces the search field's text; `type` appends, as typing does. */
async function searchFor(app: App, text: string): Promise<void> {
  await app.clear("id:settings-search");
  if (text.length > 0) await app.type("id:settings-search", text);
}

test("opening and closing Settings keeps the tree and the open file", async () => {
  const folder = await copyFixture("settings-window-state");
  const data = await tempData("settings-window-state-data");
  const app = await start(folder, data);
  try {
    await app.press("text:Zeta.toml");
    await app.waitFor("id:code-editor");
    expect(app.value("id:code-editor")).toBe('name = "zeta"\n');

    await app.keyboard.press("mod+,");
    await app.waitFor("id:settings-view");
    await app.keyboard.press("escape");
    await app.waitFor("id:settings-view", { state: "gone" });
    // The folder view and its file were never unmounted.
    expect(app.value("id:code-editor")).toBe('name = "zeta"\n');
    expect(app.shows("text:README.md")).toBe(true);

    await app.keyboard.press("mod+,");
    await app.waitFor("id:settings-view");
    await app.press("id:settings-close");
    await app.waitFor("id:settings-view", { state: "gone" });
    expect(app.value("id:code-editor")).toBe('name = "zeta"\n');
  } finally {
    app.dispose();
    await removeCopy(folder);
  }
});

test("the parts move by keyboard and the last one is remembered", async () => {
  const folder = await copyFixture("settings-parts");
  const data = await tempData("settings-parts-data");
  const app = await start(folder, data);
  try {
    await app.keyboard.press("mod+,");
    await app.waitFor("id:settings-view");
    await app.waitFor("id:settings-row:general.recent");

    await app.keyboard.press("down");
    await app.waitFor("id:settings-row:appearance");
    await app.keyboard.press("up");
    await app.waitFor("id:settings-row:general.recent");
    await app.keyboard.press("end");
    await app.waitFor("id:settings-row:about.info");
    await app.keyboard.press("home");
    await app.waitFor("id:settings-row:general.recent");

    await part(app, "fonts");
    await app.waitFor("id:settings-code-font:open");
    await app.keyboard.press("escape");
    await app.waitFor("id:settings-view", { state: "gone" });

    await app.keyboard.press("mod+,");
    await app.waitFor("id:settings-view");
    // The last part is the one it opens at.
    await app.waitFor("id:settings-code-font:open");
    expect(app.accessibility("id:settings-part:fonts")?.selected).toBe(true);
  } finally {
    app.dispose();
    await removeCopy(folder);
  }
});

test("each kind of control writes settings.json at once", async () => {
  const folder = await copyFixture("settings-controls");
  const data = await tempData("settings-controls-data");
  const app = await start(folder, data);
  try {
    await app.keyboard.press("mod+,");
    await app.waitFor("id:settings-view");

    await part(app, "appearance");
    await app.press("id:settings-appearance:dark");
    await untilSaved(app, data, (values) => values.appearance === "dark");
    await app.press("id:settings-theme-light");
    await app.press("id:settings-theme-light:github");
    await untilSaved(app, data, (values) => values.themeLight === "github");

    await part(app, "fonts");
    await chooseFont(app, "settings-code-font", "Menlo", "Menlo");
    await untilSaved(app, data, (values) => {
      const fonts = values.fonts as { code?: { family?: string } };
      return fonts.code?.family === "Menlo";
    });
    await app.press("id:settings-code-size:up");
    await untilSaved(app, data, (values) => {
      const fonts = values.fonts as { code?: { size?: number } };
      return fonts.code?.size === 14;
    });
    await app.press("id:settings-code-ligatures");
    await untilSaved(app, data, (values) => {
      const fonts = values.fonts as { code?: { ligatures?: boolean } };
      return fonts.code?.ligatures === false;
    });
    await app.press("id:settings-reading-width:narrow");
    await untilSaved(app, data, (values) => {
      const fonts = values.fonts as { reading?: { width?: string } };
      return fonts.reading?.width === "narrow";
    });
    await app.press("id:settings-ui-size:up");
    await untilSaved(app, data, (values) => {
      const fonts = values.fonts as { uiSize?: number };
      return fonts.uiSize === 14;
    });

    // A family typed by hand is written as a quoted member of the list.
    await app.press("id:settings-code-font:open");
    await app.type("id:settings-font-picker:search", "My Custom Mono");
    await app.waitFor("id:settings-font-picker:custom");
    await app.press("id:settings-font-picker:custom");
    await untilSaved(app, data, (values) => {
      const fonts = values.fonts as { code?: { family?: string } };
      return fonts.code?.family === '"My Custom Mono"';
    });

    await part(app, "code");
    await app.press("id:settings-highlighter:nsh");
    await untilSaved(app, data, (values) => values.highlighter === "nsh");
  } finally {
    app.dispose();
    await removeCopy(folder);
  }
});

test("the font picker searches fuzzily, and fallbacks add, reorder and remove", async () => {
  const folder = await copyFixture("settings-font-picker");
  const data = await tempData("settings-font-picker-data");
  const app = await start(folder, data);
  try {
    await app.keyboard.press("mod+,");
    await app.waitFor("id:settings-view");
    await part(app, "fonts");

    await app.press("id:settings-code-font:open");
    await app.waitFor("id:settings-font-picker");
    // "mnl" is a fuzzy match for Menlo, not a substring of it.
    await app.type("id:settings-font-picker:search", "mnl");
    await app.waitFor("id:settings-font-picker:choose:Menlo");
    expect(app.shows("id:settings-font-picker:choose:Georgia")).toBe(false);
    await app.press("id:settings-font-picker:choose:Menlo");
    await untilSaved(app, data, (values) => {
      const fonts = values.fonts as { code?: { family?: string } };
      return fonts.code?.family === "Menlo";
    });

    await addFallback(app, "settings-code-font", "geo", "Georgia");
    await addFallback(app, "settings-code-font", "york", "New York");
    await untilSaved(app, data, (values) => {
      const fonts = values.fonts as { code?: { family?: string } };
      return fonts.code?.family === 'Menlo, Georgia, "New York"';
    });
    // Move New York before Georgia, then remove Georgia.
    await app.press("id:settings-code-font:fallback-up:1");
    await untilSaved(app, data, (values) => {
      const fonts = values.fonts as { code?: { family?: string } };
      return fonts.code?.family === 'Menlo, "New York", Georgia';
    });
    await app.press("id:settings-code-font:fallback-remove:1");
    await untilSaved(app, data, (values) => {
      const fonts = values.fonts as { code?: { family?: string } };
      return fonts.code?.family === 'Menlo, "New York"';
    });

    // A family the system does not have is kept and marked.
    await addCustomFallback(app, "settings-code-font", "Gone Font");
    await untilSaved(app, data, (values) => {
      const fonts = values.fonts as { code?: { family?: string } };
      return fonts.code?.family === 'Menlo, "New York", "Gone Font"';
    });
    expect(app.texts().join("\n")).toContain("Gone Font");
    expect(app.texts().join("\n")).toContain("not installed");
    expect(app.shows("id:settings-code-font-missing")).toBe(false);
  } finally {
    app.dispose();
    await removeCopy(folder);
  }
});

test("Reset to default puts a row's value back and clears its marker", async () => {
  const folder = await copyFixture("settings-reset");
  const data = await tempData("settings-reset-data");
  const app = await start(folder, data, {
    theme: "github",
    appearance: "dark",
    highlighter: "nsh",
    fonts: {
      code: { family: "Menlo", size: 15, lineHeight: 24, ligatures: false },
      reading: { family: "Georgia", size: 18, lineHeight: 32, width: "wide" },
      uiSize: 15,
    },
  });
  try {
    await app.keyboard.press("mod+,");
    await app.waitFor("id:settings-view");
    await part(app, "appearance");
    await app.waitFor("id:settings-modified:appearance");
    expect(app.shows("id:settings-default:appearance")).toBe(true);
    await app.press("id:settings-reset:appearance");
    await untilSaved(app, data, (values) => values.appearance === "system");
    await app.waitUntil(() => app.shows("id:settings-modified:appearance") === false);

    await part(app, "fonts");
    await app.waitFor("id:settings-modified:fonts.code.size");
    await app.press("id:settings-reset:fonts.code.size");
    await untilSaved(app, data, (values) => {
      const fonts = values.fonts as { code?: { size?: number } };
      return fonts.code?.size === 13;
    });
    await app.press("id:settings-reset:fonts.code.ligatures");
    await untilSaved(app, data, (values) => {
      const fonts = values.fonts as { code?: { ligatures?: boolean } };
      return fonts.code?.ligatures === true;
    });
    await app.press("id:settings-reset:fonts.reading.family");
    await untilSaved(app, data, (values) => {
      const fonts = values.fonts as { reading?: { family?: string } };
      return fonts.reading?.family === "System";
    });
    await app.press("id:settings-reset:fonts.reading.width");
    await untilSaved(app, data, (values) => {
      const fonts = values.fonts as { reading?: { width?: string } };
      return fonts.reading?.width === "medium";
    });

    await part(app, "code");
    await app.press("id:settings-reset:highlighter");
    await untilSaved(app, data, (values) => values.highlighter === "giallo");
  } finally {
    app.dispose();
    await removeCopy(folder);
  }
});

test("search filters rows across parts, and Modified keeps only changed rows", async () => {
  const folder = await copyFixture("settings-search");
  const data = await tempData("settings-search-data");
  const app = await start(folder, data, { appearance: "dark" });
  try {
    await app.keyboard.press("mod+,");
    await app.waitFor("id:settings-view");

    await app.type("id:settings-search", "family");
    await app.waitFor("id:settings-row:fonts.code.family");
    await app.waitFor("id:settings-row:fonts.reading.family");
    expect(app.shows("id:settings-row:appearance")).toBe(false);
    expect(app.shows("id:settings-row:themeLight")).toBe(false);

    await searchFor(app, "theme");
    await app.waitFor("id:settings-row:themeLight");
    await app.waitFor("id:settings-row:themeDark");
    expect(app.shows("id:settings-row:fonts.code.family")).toBe(false);

    await searchFor(app, "zzzz");
    await app.waitFor("id:settings-no-results");
    await searchFor(app, "");

    await app.press("id:settings-modified-filter");
    await app.waitFor("id:settings-row:appearance");
    expect(app.shows("id:settings-row:appearance")).toBe(true);
    expect(app.shows("id:settings-row:themeLight")).toBe(false);
    expect(app.shows("id:settings-modified:appearance")).toBe(true);
  } finally {
    app.dispose();
    await removeCopy(folder);
  }
});

test("a hand-edited settings.json reloads the page, and an invalid one shows the notice", async () => {
  const folder = await copyFixture("settings-reload");
  const data = await tempData("settings-reload-data");
  const app = await start(folder, data);
  try {
    await app.keyboard.press("mod+,");
    await app.waitFor("id:settings-view");
    await part(app, "appearance");
    await app.waitFor("id:settings-appearance:system");

    await fs.writeFile(
      `${data}/settings.json`,
      JSON.stringify({ theme: "github", appearance: "dark", highlighter: "nsh", fonts: { code: { size: 15 } } }, null, 2) + "\n",
    );
    await app.waitUntil(() => app.accessibility("id:settings-appearance:dark")?.selected === true);
    await untilSaved(app, data, (values) => values.appearance === "dark");

    const broken = "{ this is not json\n";
    await fs.writeFile(`${data}/settings.json`, broken);
    await app.waitFor("id:settings-notice");
    // The defaults come back and the invalid file is left as it is.
    await app.waitUntil(() => app.accessibility("id:settings-appearance:system")?.selected === true);
    expect(await fs.readFile(`${data}/settings.json`, "utf8")).toBe(broken);
  } finally {
    app.dispose();
    await removeCopy(folder);
  }
});

test("closing Settings with another file unsaved leaves it unsaved", async () => {
  const folder = await copyFixture("settings-close-unsaved");
  const data = await tempData("settings-close-unsaved-data");
  const app = await start(folder, data);
  try {
    await app.press("text:Zeta.toml");
    await app.waitFor("id:code-editor");
    await app.press("id:toggle-edit");
    await app.waitFor("label:Stop editing");
    await app.keyboard.press("mod+down");
    await app.type("id:code-editor", "x");
    await app.waitFor("id:status:unsaved");

    await app.keyboard.press("mod+,");
    await app.waitFor("id:settings-view");
    await app.keyboard.press("escape");
    await app.waitFor("id:settings-view", { state: "gone" });

    // Closing Settings neither asked about the file nor changed it.
    expect(app.dialogs()).toEqual([]);
    expect(app.shows("id:status:unsaved")).toBe(true);
    expect(app.value("id:code-editor")).toBe('name = "zeta"\nx');
  } finally {
    app.dispose();
    await removeCopy(folder);
  }
});

test("Open settings.json then edit and save reloads settings", async () => {
  const folder = await copyFixture("settings-open-main");
  const data = await tempData("settings-open-main-data");
  await fs.writeFile(
    `${data}/settings.json`,
    JSON.stringify({ theme: "comonad", appearance: "system" }, null, 2) + "\n",
  );
  const app = await start(folder, data);
  try {
    await app.keyboard.press("mod+,");
    await app.waitFor("id:settings-view");
    await app.press("id:settings-open-file");
    // The page closed, and settings.json opened in the main code view.
    await app.waitFor("id:settings-view", { state: "gone" });
    await app.waitFor("id:code-editor");
    expect(app.value("id:code-editor")).toContain('"appearance": "system"');

    await app.press("id:toggle-edit");
    await app.waitFor("label:Stop editing");
    await app.keyboard.press("mod+down");
    await app.type("id:code-editor", "\n{");
    await app.keyboard.press("mod+s");

    // The saved file reloads the settings, which no longer parse.
    await app.waitFor("id:settings-invalid-notice");
    expect(await fs.readFile(`${data}/settings.json`, "utf8")).toContain("\n{");
  } finally {
    app.dispose();
    await removeCopy(folder);
  }
});

test("Open settings.json starts a missing file and Save creates it", async () => {
  const folder = await copyFixture("settings-open-missing");
  const data = await tempData("settings-open-missing-data");
  const app = await start(folder, data);
  try {
    await expect(fs.readFile(`${data}/settings.json`, "utf8")).rejects.toThrow();
    await app.keyboard.press("mod+,");
    await app.waitFor("id:settings-view");
    await app.press("id:settings-open-file");
    await app.waitFor("id:settings-view", { state: "gone" });
    await app.waitFor("id:code-editor");
    // The defaults are the new file's unsaved text, and nothing is written yet.
    await app.waitUntil(() => (app.value("id:code-editor") ?? "").includes('"themeLight": "paper"'));
    await expect(fs.readFile(`${data}/settings.json`, "utf8")).rejects.toThrow();

    await app.keyboard.press("mod+s");
    await untilSaved(app, data, (values) => values.themeLight === "paper" && values.themeDark === "night");
  } finally {
    app.dispose();
    await removeCopy(folder);
  }
});

test("the Settings page shows every settings.json key exactly once", () => {
  const keys = settingKeys();
  expect(keys.length).toBeGreaterThan(0);
  for (const key of keys) {
    const rows = SETTING_ROWS.filter((row) => row.key === key);
    expect([key, rows.length]).toEqual([key, 1]);
  }
  // Every row that holds a value can say its default and reset to it.
  for (const row of SETTING_ROWS) {
    if (row.changed) {
      expect([row.key, typeof row.defaultText]).toEqual([row.key, "function"]);
      expect([row.key, typeof row.reset]).toEqual([row.key, "function"]);
    }
  }
});

test("every settings part names a bundled icon", () => {
  for (const entry of SETTINGS_PARTS) {
    expect([entry.id, typeof iconUrls[entry.icon]]).toEqual([entry.id, "string"]);
  }
});

// The box is a quarter wider than the icon, which follows the interface size.
for (const [uiSize, box] of [[13, 20], [24, 37]] as const) {
  test(`the settings parts have one height at interface size ${uiSize}`, async () => {
    const folder = await copyFixture(`settings-part-rows-${uiSize}`);
    const data = await tempData(`settings-part-rows-${uiSize}-data`);
    const app = await start(folder, data, { fonts: { uiSize } });
    try {
      await app.keyboard.press("mod+,");
      await app.waitFor("id:settings-view");
      const heights = SETTINGS_PARTS.map((entry) => app.layout(`id:settings-part:${entry.id}`)!.height);
      expect(heights).toEqual(SETTINGS_PARTS.map(() => heights[0]));
      for (const entry of SETTINGS_PARTS) {
        const icon = app.layout(`id:settings-part-icon:${entry.id}`)!;
        expect([entry.id, Math.round(icon.width), Math.round(icon.height)]).toEqual([entry.id, box, box]);
      }
    } finally {
      app.dispose();
      await removeCopy(folder);
    }
  });
}

test("font choices stay under 50 ms at 1,000 installed families", async () => {
  const families = Array.from({ length: 1000 }, (_, i) => `Family ${i} Mono`);
  const installed = { families, monospace: families.filter((_, i) => i % 2 === 0) };
  const built = await bestOf(() => fontChoices("", true, installed), { within: 50 });
  const choices = built.result;
  const filtered = await bestOf(() => {
    for (const query of ["fam", "mono", "f1", "999"]) filterFontChoices(choices, query);
  }, { within: 50 });
  // The budget the task sets for opening the dropdown and typing.
  expectWithinBudget("font picker: 1,000 families built", built.ms, 50);
  expectWithinBudget("font picker: four queries", filtered.ms, 50);
  expect(choices.length).toBe(1000);
});
