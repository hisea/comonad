import { expect, open, test } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { copyFixture, removeCopy, WORK } from "../testing/testing";
import { settingKeys } from "./settings";
import { SETTING_ROWS } from "./settingsSchema";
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
  const end = Date.now() + 5000;
  while (Date.now() < end) {
    try {
      if (check(await saved(data))) return;
    } catch {
      // Not written yet, or between two writes: look again.
    }
    await app.wait(25);
  }
  throw new Error(`settings.json did not match: ${await saved(data).then((v) => JSON.stringify(v))}`);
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
    await app.press("id:settings-theme:github");
    await untilSaved(app, data, (values) => values.theme === "github");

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
      return fonts.uiSize === 15;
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
    expect(app.shows("id:settings-row:theme")).toBe(false);

    await searchFor(app, "theme");
    await app.waitFor("id:settings-row:theme");
    expect(app.shows("id:settings-row:fonts.code.family")).toBe(false);

    await searchFor(app, "zzzz");
    await app.waitFor("id:settings-no-results");
    await searchFor(app, "");

    await app.press("id:settings-modified-filter");
    await app.waitFor("id:settings-row:appearance");
    expect(app.shows("id:settings-row:appearance")).toBe(true);
    expect(app.shows("id:settings-row:theme")).toBe(false);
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

test("Open settings.json shows the file in the code view and comes back", async () => {
  const folder = await copyFixture("settings-file-view");
  const data = await tempData("settings-file-view-data");
  await fs.writeFile(`${data}/settings.json`, JSON.stringify({ theme: "comonad" }, null, 2) + "\n");
  const app = await start(folder, data);
  try {
    await app.keyboard.press("mod+,");
    await app.waitFor("id:settings-view");
    await app.press("id:settings-open-file");
    await app.waitFor("id:code-editor");
    expect(app.value("id:code-editor")).toContain('"theme": "comonad"');
    await app.press("id:settings-file-back");
    await app.waitFor("id:settings-row:general.recent");
  } finally {
    app.dispose();
    await removeCopy(folder);
  }
});

test("editing settings.json in the code view reloads the page and shows an invalid file", async () => {
  const folder = await copyFixture("settings-file-edit");
  const data = await tempData("settings-file-edit-data");
  await fs.writeFile(`${data}/settings.json`, JSON.stringify({ theme: "comonad", appearance: "dark" }, null, 2) + "\n");
  const app = await start(folder, data);
  try {
    await app.keyboard.press("mod+,");
    await app.waitFor("id:settings-view");
    await app.press("id:settings-open-file");
    await app.waitFor("id:code-editor");
    expect(app.value("id:code-editor")).toContain('"appearance": "dark"');

    // The file was opened to be changed: edit it and save, as the code view does.
    await app.keyboard.press("mod+down");
    await app.type("id:code-editor", "\n{");
    await app.keyboard.press("mod+s");
    await app.waitFor("id:settings-notice");
    expect(await fs.readFile(`${data}/settings.json`, "utf8")).toContain("\n{");
    // The page is back on the defaults while the file stays as it is.
    await app.press("id:settings-file-back");
    await app.waitFor("id:settings-row:general.recent");
    await part(app, "appearance");
    await app.waitFor("id:settings-appearance:system");
    expect(app.accessibility("id:settings-appearance:system")?.selected).toBe(true);
  } finally {
    app.dispose();
    await removeCopy(folder);
  }
});

test("Open settings.json starts a missing file, and Save creates it", async () => {
  const folder = await copyFixture("settings-file-missing");
  const data = await tempData("settings-file-missing-data");
  const app = await start(folder, data);
  try {
    await expect(fs.readFile(`${data}/settings.json`, "utf8")).rejects.toThrow();
    await app.keyboard.press("mod+,");
    await app.waitFor("id:settings-view");
    await app.press("id:settings-open-file");
    await app.waitFor("id:code-editor");
    // The defaults are shown as a new file, not a missing-file message.
    expect(app.value("id:code-editor")).toContain('"theme": "comonad"');
    expect(app.value("id:code-editor")).toContain('"fonts"');
    // Nothing is written until the user saves.
    await expect(fs.readFile(`${data}/settings.json`, "utf8")).rejects.toThrow();

    await app.keyboard.press("mod+s");
    await untilSaved(app, data, (values) => values.theme === "comonad");
  } finally {
    app.dispose();
    await removeCopy(folder);
  }
});

test("closing Settings asks about unsaved edits to settings.json", async () => {
  const folder = await copyFixture("settings-file-unsaved");
  const data = await tempData("settings-file-unsaved-data");
  const original = JSON.stringify({ theme: "comonad", appearance: "system" }, null, 2) + "\n";
  await fs.writeFile(`${data}/settings.json`, original);
  const app = await start(folder, data);
  try {
    await app.keyboard.press("mod+,");
    await app.waitFor("id:settings-view");
    await app.press("id:settings-open-file");
    await app.waitFor("id:code-editor");
    await app.keyboard.press("mod+down");
    await app.type("id:code-editor", "\n");
    await app.waitFor("id:status:unsaved");

    let answer: string | null = "Cancel";
    app.onDialog(() => answer);
    await app.keyboard.press("escape");
    await app.waitUntil(() => app.dialogs().length === 1);
    expect(app.dialogs()[0]).toMatchObject({
      title: "Save the changes to settings.json?",
      buttons: ["Save all", "Discard all", "Cancel"],
    });
    // Cancel kept the page, and its edits, open.
    await app.waitFor("id:settings-view");
    expect(app.value("id:code-editor")).toContain('"appearance": "system"');

    answer = "Discard all";
    await app.keyboard.press("escape");
    await app.waitFor("id:settings-view", { state: "gone" });
    // Discarding wrote nothing.
    expect(await fs.readFile(`${data}/settings.json`, "utf8")).toBe(original);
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

test("font choices stay under 50 ms at 1,000 installed families", () => {
  const families = Array.from({ length: 1000 }, (_, i) => `Family ${i} Mono`);
  const installed = { families, monospace: families.filter((_, i) => i % 2 === 0) };
  const started = performance.now();
  const choices = fontChoices("", true, installed);
  const built = performance.now() - started;
  const typing = performance.now();
  for (const query of ["fam", "mono", "f1", "999"]) filterFontChoices(choices, query);
  const filtered = performance.now() - typing;
  console.log(`font picker: 1,000 families built in ${built.toFixed(1)} ms, four queries in ${filtered.toFixed(1)} ms`);
  // The budget the task sets for opening the dropdown and typing.
  expect(built).toBeLessThan(50);
  expect(filtered).toBeLessThan(50);
  expect(choices.length).toBe(1000);
});
