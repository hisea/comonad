import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { copyFixture, removeCopy, WORK, open, test, waitFor } from "../testing/testing";

type App = Awaited<ReturnType<typeof open>>;

function native(folder: string, data: string) {
  return {
    "comonad-native": {
      "Folders.pick": () => null,
      "Launch.args": () => [folder],
      "Launch.cwd": () => "/",
      "Launch.storeDirForTests": () => `${data}/annotations`,
    },
  };
}

async function tempData(name: string): Promise<string> {
  const dir = path.join(WORK, `${name}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

async function start(
  folder: string,
  data: string,
  platform: "macos" | "windows" | "linux" = "macos",
): Promise<App> {
  const app = await open("../App.tsx", {
    platform,
    width: 1100,
    height: 800,
    colorScheme: "light",
    modules: native(folder, data),
  });
  await app.waitFor("id:file-tree");
  return app;
}

async function openShortcuts(app: App): Promise<void> {
  await app.keyboard.press("mod+,");
  await app.waitFor("id:settings-view");
  await app.press("id:settings-part:keybindings");
  await app.waitFor("id:keybindings-settings");
}

async function bindingsFile(data: string): Promise<unknown> {
  try {
    return JSON.parse(await fs.readFile(`${data}/keybindings.json`, "utf8"));
  } catch {
    return null;
  }
}

async function untilBindings(app: App, data: string, check: (value: unknown) => boolean): Promise<void> {
  await waitFor(async () => check(await bindingsFile(data)), { app, what: "keybindings.json matching" });
}

test("the Keyboard Shortcuts part lists every command with its key, searchable by title, id and key", async () => {
  const folder = await copyFixture("keys-part");
  const data = await tempData("keys-part-data");
  const app = await start(folder, data);
  try {
    await openShortcuts(app);
    await app.waitFor("id:keybinding:zoom-in");
    await app.waitFor("id:keybinding:editor.toggleComment");
    // The editor commands are listed before a file is open.
    expect(app.shows("id:keybinding:editor.moveLinesUp")).toBe(true);
    expect(app.texts()).toContain("Zoom in");

    await app.type("id:keybindings-search", "editor.moveLinesUp");
    await app.waitFor("id:keybinding:editor.moveLinesUp");
    expect(app.shows("id:keybinding:zoom-in")).toBe(false);

    await app.clear("id:keybindings-search");
    await app.type("id:keybindings-search", "mod+shift+a");
    await app.waitUntil(() => app.shows("id:keybinding:annotations.show"));
    expect(app.shows("id:keybinding:zoom-in")).toBe(false);

    await app.clear("id:keybindings-search");
    await app.type("id:keybindings-search", "toggle line comment");
    await app.waitFor("id:keybinding:editor.toggleComment");
  } finally {
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("recording a key writes keybindings.json, a conflicting key is shown, and a row resets", async () => {
  const folder = await copyFixture("keys-record");
  const data = await tempData("keys-record-data");
  const app = await start(folder, data);
  try {
    await openShortcuts(app);
    await app.type("id:keybindings-search", "zoom");
    await app.waitFor("id:keybinding:zoom-in");
    await app.press("id:keybinding-record:zoom-in");
    await app.waitFor("id:keybindings-recording");
    await app.wait(150);
    await app.keyboard.press("ctrl+alt+k");
    await untilBindings(app, data, (value) => JSON.stringify(value).includes("ctrl+alt+k"));
    await app.waitFor("id:keybinding-reset:zoom-in");

    // The same key on another command is a conflict both rows name.
    await app.clear("id:keybindings-search");
    await app.type("id:keybindings-search", "zoom");
    await app.press("id:keybinding-record:zoom-out");
    await app.waitFor("id:keybindings-recording");
    await app.wait(150);
    await app.keyboard.press("ctrl+alt+k");
    await untilBindings(
      app,
      data,
      (value) => JSON.stringify(value).split("ctrl+alt+k").length === 3,
    );
    await app.waitFor("id:keybindings-conflicts");
    await app.waitFor("id:keybinding-conflict:zoom-in");
    await app.waitFor("id:keybinding-conflict:zoom-out");

    // Modified keeps the changed rows only; Reset puts the default back.
    await app.press("id:keybindings-modified");
    await app.waitFor("id:keybinding:zoom-in");
    expect(app.shows("id:keybinding:folder.open")).toBe(false);
    await app.press("id:keybinding-reset:zoom-in");
    await untilBindings(app, data, (value) => !JSON.stringify(value).includes('"command":"zoom-in"') && !JSON.stringify(value).includes('"command": "zoom-in"'));
    await app.waitFor("id:keybinding-reset:zoom-in", { state: "gone" });
  } finally {
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("keybindings.json is followed while the app runs, and invalid JSON shows a quiet notice", async () => {
  const folder = await copyFixture("keys-reload");
  const data = await tempData("keys-reload-data");
  await fs.writeFile(`${data}/keybindings.json`, "{ not json\n");
  const app = await start(folder, data);
  try {
    await app.waitFor("id:keybindings-invalid-notice");
    await fs.writeFile(`${data}/keybindings.json`, JSON.stringify([{ key: "ctrl+alt+k", command: "zoom-in" }], null, 2) + "\n");
    await app.waitFor("id:keybindings-invalid-notice", { state: "gone" });
    await app.keyboard.press("ctrl+alt+k");
    await app.waitFor("text:110%");
    await app.waitFor("id:zoom-notice", { state: "gone" });
    await app.keyboard.press("mod+0");
    await app.waitUntil(() => app.storage().zoom === "1");
    // An entry with a "-" command removes a default.
    await fs.writeFile(`${data}/keybindings.json`, JSON.stringify([{ command: "-zoom-in" }], null, 2) + "\n");
    await app.wait(300);
    await app.keyboard.press("mod+plus");
    await app.wait(300);
    expect(app.storage().zoom).toBe("1");
  } finally {
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("the base keymap setting offers vim, and the code view follows it", async () => {
  const folder = await copyFixture("keys-keymap");
  const data = await tempData("keys-keymap-data");
  const app = await start(folder, data);
  try {
    await app.press("text:Zeta.toml");
    await app.waitFor("id:code-editor");
    await app.keyboard.press("mod+,");
    await app.waitFor("id:settings-view");
    await app.press("id:settings-part:code");
    await app.waitFor("id:settings-keymap:vim");
    expect(app.texts()).toContain("Modes, motions, operators and the : line");
    await app.press("id:settings-keymap:vim");
    await app.wait(100);
    await app.keyboard.press("escape");
    await app.waitFor("id:settings-view", { state: "gone" });
    await app.press("id:toggle-edit");
    await app.waitUntil(() => app.accessibility("id:toggle-edit")?.pressed === "true");
    const saved = JSON.parse(await fs.readFile(`${data}/settings.json`, "utf8"));
    expect(saved.keymap).toBe("vim");
    await app.waitFor("id:vim-status");
    // The app's commands keep their keys under vim.
    await app.keyboard.press("mod+shift+e");
    await app.waitUntil(() => app.accessibility("id:toggle-edit")?.pressed === "false");
  } finally {
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("a key from keybindings.json runs an editor command while the code view has the focus", async () => {
  const folder = await copyFixture("keys-editor");
  const data = await tempData("keys-editor-data");
  await fs.writeFile(
    `${data}/keybindings.json`,
    JSON.stringify([{ key: "ctrl+alt+d", command: "editor.duplicateLinesDown" }], null, 2) + "\n",
  );
  const app = await start(folder, data);
  try {
    await app.press("text:src");
    await app.waitFor("text:main.rs");
    await app.press("text:main.rs");
    await app.waitFor("id:code-editor");
    await app.press("id:toggle-edit");
    await app.waitUntil(() => app.accessibility("id:toggle-edit")?.pressed === "true");
    const before = (app.value("id:code-editor") ?? "").split("\n").length;
    await app.keyboard.press("ctrl+alt+d");
    await app.waitUntil(() => (app.value("id:code-editor") ?? "").split("\n").length === before + 1);
  } finally {
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("Open keybindings.json shows the file as unsaved defaults when it does not exist", async () => {
  const folder = await copyFixture("keys-open-file");
  const data = await tempData("keys-open-file-data");
  const app = await start(folder, data);
  try {
    await openShortcuts(app);
    await app.press("id:keybindings-open-file");
    await app.waitFor("id:code-editor");
    await app.waitUntil(() => (app.value("id:code-editor") ?? "").includes("[]"));
    await expect(fs.readFile(`${data}/keybindings.json`, "utf8")).rejects.toThrow();
  } finally {
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("a removed editor shortcut consumes the Editor's own key, and a rebound one takes the new key", async () => {
  const folder = await copyFixture("keys-editor-remove");
  const data = await tempData("keys-editor-remove-data");
  await fs.writeFile(
    `${data}/keybindings.json`,
    JSON.stringify(
      [
        { command: "-editor.toggleComment" },
        { key: "ctrl+alt+k", command: "editor.toggleComment" },
      ],
      null,
      2,
    ) + "\n",
  );
  const app = await start(folder, data);
  try {
    await app.press("text:src");
    await app.waitFor("text:main.rs");
    await app.press("text:main.rs");
    await app.waitFor("id:code-editor");
    await app.press("id:toggle-edit");
    await app.waitUntil(() => app.accessibility("id:toggle-edit")?.pressed === "true");
    const before = app.value("id:code-editor") ?? "";
    // The default key is gone, although nsh's Editor binds it itself.
    await app.keyboard.press("mod+/");
    await app.wait(200);
    expect(app.value("id:code-editor")).toBe(before);
    // The new key runs the command (the fixture's first line starts commented).
    await app.keyboard.press("ctrl+alt+k");
    await app.waitUntil(() => (app.value("id:code-editor") ?? "").startsWith("A small Rust"));
  } finally {
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("an editor shortcut does not reach the file while a field has the focus", async () => {
  const folder = await copyFixture("keys-editor-focus");
  const data = await tempData("keys-editor-focus-data");
  await fs.writeFile(
    `${data}/keybindings.json`,
    JSON.stringify([{ key: "ctrl+alt+d", command: "editor.duplicateLinesDown" }], null, 2) + "\n",
  );
  const app = await start(folder, data);
  try {
    await app.press("text:src");
    await app.waitFor("text:main.rs");
    await app.press("text:main.rs");
    await app.waitFor("id:code-editor");
    await app.press("id:toggle-edit");
    await app.waitUntil(() => app.accessibility("id:toggle-edit")?.pressed === "true");
    const before = app.value("id:code-editor") ?? "";
    await app.keyboard.press("mod+f");
    await app.waitFor("id:find-bar");
    // Find's field has the focus now: the editor's shortcut must not edit.
    await app.keyboard.press("ctrl+alt+d");
    await app.wait(200);
    expect(app.value("id:code-editor")).toBe(before);
  } finally {
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("the palette and zoom aliases follow their commands' removals", async () => {
  const folder = await copyFixture("keys-aliases");
  const data = await tempData("keys-aliases-data");
  await fs.writeFile(
    `${data}/keybindings.json`,
    JSON.stringify([{ command: "-palette.commands" }, { command: "-zoom-in" }], null, 2) + "\n",
  );
  const app = await start(folder, data);
  try {
    // Settings lists the removals: the file is loaded and the bindings follow it.
    await openShortcuts(app);
    await app.waitFor("id:keybinding-reset:palette.commands");
    await app.waitFor("id:keybinding-reset:zoom-in");
    await app.keyboard.press("escape");
    await app.waitFor("id:settings-view", { state: "gone" });
    // The older mod+k palette key and Command+Shift+= zoom key are gone with
    // the commands they stand for.
    await app.keyboard.press("mod+k");
    await app.wait(300);
    expect(app.shows("id:command-palette")).toBe(false);
    await app.keyboard.press("mod+shift+plus");
    await app.wait(300);
    expect(app.shows("id:zoom-notice")).toBe(false);
  } finally {
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("default keys follow the platform, and every editor default resolves", async () => {
  const folder = await copyFixture("keys-platforms");
  const data = await tempData("keys-platforms-data");
  try {
    for (const platform of ["macos", "windows", "linux"] as const) {
      const app = await start(folder, data, platform);
      await openShortcuts(app);
      await app.waitFor("id:keybinding:editor.moveWordLeft");
      expect(app.accessibility("id:keybinding-key:editor.moveWordLeft")?.label).toBe(
        platform === "macos" ? "alt+left" : "ctrl+left",
      );
      expect(app.accessibility("id:keybinding-key:editor.fold")?.label).toBe(
        platform === "macos" ? "mod+alt+[" : "ctrl+shift+[",
      );
      expect(app.accessibility("id:keybinding-key:history.back")?.label).toBe(
        platform === "macos" ? "ctrl+minus" : "alt+left",
      );
      await app.dispose();
    }
  } finally {
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("a row is one line high with a long id, in a narrow window, with a conflict and a changed key", async () => {
  const folder = await copyFixture("keys-rows");
  const data = await tempData("keys-rows-data");
  const id = "editor.selectPreviousOccurrence";
  await fs.writeFile(`${data}/keybindings.json`, JSON.stringify([{ key: "mod+shift+a", command: id }]) + "\n");
  const app = await start(folder, data);
  try {
    await openShortcuts(app);
    await app.setViewport(760, 700);
    await app.type("id:keybindings-search", "mod+shift+a");
    await app.waitFor(`id:keybinding-conflict:${id}`);
    for (const row of [id, "annotations.show"]) {
      expect(app.layout(`id:keybinding:${row}`)!.height).toBe(32);
      expect(app.layout(`id:keybinding-id:${row}`)!.height).toBeLessThanOrEqual(17);
    }
    // One cap for each key.
    expect(app.texts().join(" ")).toContain("⇧ ⌘ A");
    // Each category is a heading, and the rows do not repeat it.
    expect(app.shows("id:keybindings-group:Annotations")).toBe(true);
    expect(app.texts().filter((text) => text === "Annotations").length).toBe(1);
    // The hidden Record and Remove take no room from the text.
    await app.clear("id:keybindings-search");
    await app.type("id:keybindings-search", "annotations.connect");
    await app.waitFor("id:keybinding-id:annotations.connect");
    expect(app.layout("id:keybinding-id:annotations.connect")!.width).toBeGreaterThan(100);
  } finally {
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("Record and Remove show for the row under the pointer or the keyboard, and a double click or Enter records", async () => {
  const folder = await copyFixture("keys-row-actions");
  const data = await tempData("keys-row-actions-data");
  const app = await start(folder, data);
  try {
    await openShortcuts(app);
    await app.type("id:keybindings-search", "annotations show");
    const row = "id:keybinding:annotations.show";
    const shown = () => app.viewStyle("id:keybinding-actions:annotations.show")!.opacity;
    await app.waitFor(row);
    expect(shown()).toBe(0);
    await app.hover(row);
    await app.waitUntil(() => shown() === 1);

    // One click records nothing; the second of a double click does.
    await app.press(row);
    expect(app.shows("id:keybindings-recording")).toBe(false);
    await app.press(row);
    await app.waitFor("id:keybindings-recording");
    await app.keyboard.press("escape");
    await app.waitFor("id:keybindings-recording", { state: "gone" });

    // Tab from the search reaches the row, which shows its actions; Enter records.
    await app.hover("id:keybindings-header");
    await app.type("id:keybindings-search", "");
    for (let i = 0; i < 6 && shown() !== 1; i++) await app.keyboard.press("tab");
    expect(shown()).toBe(1);
    await app.keyboard.press("enter");
    await app.waitFor("id:keybindings-recording");
  } finally {
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("a changed key can be removed from its row, leaving the command unbound", async () => {
  const folder = await copyFixture("keys-remove-changed");
  const data = await tempData("keys-remove-changed-data");
  await fs.writeFile(
    `${data}/keybindings.json`,
    JSON.stringify([
      { key: "ctrl+alt+k", command: "annotations.show" },
      { key: "ctrl+alt+j", command: "annotations.connect" },
    ]) + "\n",
  );
  const app = await start(folder, data);
  try {
    await openShortcuts(app);
    await app.type("id:keybindings-search", "annotations");
    // A command with a default key keeps a removal; one without just loses its entry.
    await app.press("id:keybinding-remove:annotations.show");
    await app.press("id:keybinding-remove:annotations.connect");
    await untilBindings(app, data, (value) => JSON.stringify(value) === '[{"command":"-annotations.show"}]');
    for (const id of ["annotations.show", "annotations.connect"]) {
      expect(app.accessibility(`id:keybinding-key:${id}`)?.label).toBe("No key");
      expect(app.shows(`id:keybinding-remove:${id}`)).toBe(false);
    }
    expect(app.shows("id:keybinding-reset:annotations.connect")).toBe(false);
  } finally {
    await removeCopy(folder);
    await removeCopy(data);
  }
});

test("Reset to default keeps the vim mappings, which do not count as changes", async () => {
  const folder = await copyFixture("keys-reset-vim");
  const data = await tempData("keys-reset-vim-data");
  const mapping = { key: "j k", command: "vim.escape", when: "vim.mode == 'insert'" };
  await fs.writeFile(
    `${data}/keybindings.json`,
    JSON.stringify([mapping, { key: "ctrl+alt+k", command: "zoom-in" }]) + "\n",
  );
  const app = await start(folder, data);
  try {
    await openShortcuts(app);
    await app.press("id:settings-reset:keybindings.list");
    await untilBindings(app, data, (value) => JSON.stringify(value) === JSON.stringify([mapping]));
    await app.waitFor("id:settings-reset:keybindings.list", { state: "gone" });
    expect(app.shows("id:settings-modified:keybindings.list")).toBe(false);
  } finally {
    await removeCopy(folder);
    await removeCopy(data);
  }
});
