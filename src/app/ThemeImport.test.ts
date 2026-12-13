import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { Highlight, Themes } from "comonad-native";
import { removeCopy, WORK, open, test } from "../testing/testing";

const THEMES = decodeURIComponent(new URL("../../fixtures/themes", import.meta.url).pathname);
const HIGHLIGHT = decodeURIComponent(new URL("../../fixtures/highlight", import.meta.url).pathname);

type App = Awaited<ReturnType<typeof open>>;

function native(folder: string | null, data: string) {
  return {
    "comonad-native": {
      "Folders.pick": () => null,
      "Launch.args": () => (folder ? [folder] : []),
      "Launch.cwd": () => "/",
      "Launch.storeDirForTests": () => `${data}/annotations`,
    },
  };
}

async function tempData(name: string): Promise<string> {
  const dir = path.join(WORK, `${name}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  await fs.mkdir(path.join(dir, "themes"), { recursive: true });
  return dir;
}

/** The style of the first `fn` in a Rust text parsed with the loaded theme. */
async function keywordStyle(theme: { lightName: string; darkName: string }) {
  const id = `theme-${crypto.randomUUID()}`;
  const info = await Highlight.begin(id, "x.rs", "fn main() {}\n", theme.lightName, theme.darkName);
  const run = (await Highlight.slice(id, 0, 0)).runs.find((r) => r.start === 0 && r.end === 2);
  Highlight.finish(id);
  return run ? info.styles[run.style] : null;
}

test("a VS Code theme loads with its include, comments and trailing commas", async () => {
  const loaded = await Themes.load(path.join(THEMES, "vscode-child.jsonc"));
  expect(loaded.kind).toBe("vscode");
  expect(loaded.name).toBe("Fixture VS Code Child");
  expect(loaded.darkColors.find((c) => c.key === "editor.background")?.value).toBe("#14181c");
  expect(loaded.darkColors.find((c) => c.key === "sideBar.background")?.value).toBe("#0b0e11");
  const style = await keywordStyle(loaded);
  expect(style?.light.toLowerCase().startsWith("#ff8800")).toBe(true);
  expect(style?.dark.toLowerCase().startsWith("#ff8800")).toBe(true);
});

test("a Zed theme maps its syntax captures to TextMate scopes", async () => {
  const loaded = await Themes.load(path.join(THEMES, "zed-custom.json"));
  expect(loaded.kind).toBe("zed");
  expect(loaded.lightName).toBeTruthy();
  expect(loaded.darkName).toBeTruthy();
  expect(loaded.lightColors.find((c) => c.key === "editor.background")?.value).toBe("#ffffff");
  expect(loaded.darkColors.find((c) => c.key === "editor.background")?.value).toBe("#101418");
  const style = await keywordStyle(loaded);
  expect(style?.light.toLowerCase().startsWith("#aa0000")).toBe(true);
  expect(style?.dark.toLowerCase().startsWith("#ff5555")).toBe(true);
  expect(style?.italic).toBe(true);
});

test("an invalid theme file says why", async () => {
  let error = "";
  try {
    await Themes.load(path.join(THEMES, "invalid.json"));
  } catch (e) {
    error = String((e as Error).message ?? e);
  }
  expect(error).toContain("invalid.json");
  expect(error.length).toBeGreaterThan("invalid.json".length + 2);
});

test("an imported theme colors the code and the UI, and settings select it", async () => {
  const data = await tempData("theme-imported");
  await fs.writeFile(path.join(data, "themes", "vscode-base.json"), await fs.readFile(path.join(THEMES, "vscode-base.json")));
  await fs.writeFile(path.join(data, "themes", "vscode-child.jsonc"), await fs.readFile(path.join(THEMES, "vscode-child.jsonc")));
  await fs.writeFile(
    path.join(data, "settings.json"),
    JSON.stringify({ theme: "imported:vscode-child.jsonc", appearance: "dark", highlighter: "giallo" }, null, 2) + "\n",
  );
  const app = await open("../../src/App.tsx", {
    platform: "macos",
    width: 1000,
    height: 700,
    modules: native(HIGHLIGHT, data),
  });
  await app.waitFor("id:file-tree");
  await app.waitUntil(() => app.spanStyle("id:location-branch-foreground").color === "#d8dee9ff");
  expect(app.spanStyle("id:location-branch-foreground").color).toBe("#d8dee9ff");
  await app.press("text:showcase.rs");
  await app.waitFor("id:code-editor");
  await app.wait(500);
  // The theme's keyword rule came through the include.
  expect(app.spanStyle("id:code-editor >> text:fn >> nth=0").color).toBe("#ff8800ff");
  app.dispose();
  await removeCopy(data);
});

test("Settings lists an invalid theme file with the reason", async () => {
  const data = await tempData("theme-invalid-file");
  await fs.writeFile(path.join(data, "themes", "broken.json"), "{ not a theme\n");
  const app = await open("../../src/App.tsx", {
    platform: "macos",
    width: 900,
    height: 700,
    modules: native(null, data),
  });
  await app.waitFor("id:app-root");
  await app.keyboard.press("mod+,");
  await app.waitFor("id:settings-view");
  await app.press("id:settings-part:appearance");
  await app.waitFor("id:settings-theme-error:broken.json");
  const text = app.texts().find((t) => t.startsWith("broken.json:"));
  expect(text).toBeTruthy();
  expect(text!.length).toBeGreaterThan("broken.json: ".length);
  app.dispose();
  await removeCopy(data);
});

test("Install theme from file copies a theme into the themes folder", async () => {
  const data = await tempData("theme-install");
  const bytes = new Uint8Array(await fs.readFile(path.join(THEMES, "vscode-child.jsonc")));
  const app = await open("../../src/App.tsx", {
    platform: "macos",
    width: 900,
    height: 700,
    modules: native(null, data),
  });
  await app.waitFor("id:app-root");
  const base = new Uint8Array(await fs.readFile(path.join(THEMES, "vscode-base.json")));
  app.onPick(() => [
    { name: "vscode-child.jsonc", type: "application/json", data: bytes },
    { name: "vscode-base.json", type: "application/json", data: base },
  ]);
  await app.keyboard.press("mod+,");
  await app.waitFor("id:settings-view");
  await app.press("id:settings-part:appearance");
  await app.waitFor("id:settings-theme-install");
  await app.press("id:settings-theme-install");
  // The installed theme joins the list once it is read.
  await app.press("id:settings-theme-light");
  await app.waitFor("id:settings-theme-light:imported:vscode-child.jsonc");
  expect((await fs.readFile(path.join(data, "themes", "vscode-child.jsonc"), "utf8")).includes("Fixture VS Code Child")).toBe(true);
  await app.press("id:settings-theme-light:imported:vscode-child.jsonc");
  await app.wait(300);
  expect(JSON.parse(await fs.readFile(path.join(data, "settings.json"), "utf8")).themeLight).toBe("imported:vscode-child.jsonc");
  app.dispose();
  await removeCopy(data);
});
