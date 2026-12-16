import { expect } from "nsh/test";
import fs from "fs/promises";
import { PROMPT_ACTIONS } from "../files/edit";
import { copyFixture, removeCopy, open, test } from "../testing/testing";

// Quitting: every request is answered, and closing the last window quits.

type App = Awaited<ReturnType<typeof open>>;
type Platform = "macos" | "windows" | "linux";

async function start(
  dir: string,
  platform: Platform = "macos",
  modules: Record<string, Record<string, unknown>> = {},
): Promise<App> {
  const app = await open("../App.tsx", {
    platform,
    width: 1000,
    height: 700,
    modules: {
      "comonad-native": { "Folders.pick": () => null, "Launch.args": () => [dir], "Launch.cwd": () => "/" },
      ...modules,
    },
  });
  await app.waitFor("id:file-tree");
  return app;
}

// Makes the open file editable and types at its end.
async function typeIntoOpenFile(app: App): Promise<void> {
  await app.waitFor("id:toggle-edit");
  await app.press("id:toggle-edit");
  await app.waitFor("label:Stop editing");
  await app.keyboard.press("mod+down");
  await app.type("id:code-editor", "Mine.");
  await app.waitFor("id:status:unsaved");
}

async function editNotes(app: App): Promise<void> {
  await app.press("text:notes.txt");
  await typeIntoOpenFile(app);
}

for (const platform of ["macos", "windows", "linux"] as const) {
  test(`closing the last window quits the app on ${platform}`, async () => {
    const dir = await copyFixture(`quit-last-${platform}`);
    const app = await start(dir, platform);
    expect(app.quit()).toBe(false);
    await app.window("main").pressClose();
    await app.waitUntil(() => app.quit());
    await removeCopy(dir);
  });
}

test("closing one of two windows does not quit; closing the other does", async () => {
  const first = await copyFixture("quit-two-first");
  const second = await copyFixture("quit-two-second");
  const app = await start(first);
  await app.openWithUrl(`comonad://open?target=${encodeURIComponent(second)}`);
  await app.waitUntil(() => app.windowIds().length === 2);
  const other = app.windowIds().find((id) => id !== "main")!;

  await app.window("main").pressClose();
  await app.waitUntil(() => app.windowIds().length === 1);
  await app.wait(200);
  expect(app.quit()).toBe(false);

  await app.window(other).pressClose();
  await app.waitUntil(() => app.quit());
  await removeCopy(first);
  await removeCopy(second);
});

test("a second Quit while the prompt is up asks no more, and the answer settles both", async () => {
  const dir = await copyFixture("quit-twice");
  await fs.writeFile(`${dir}/notes.txt`, "Notes.\n");
  let asked = 0;
  let answered = 0;
  // The prompt stays up long enough for the second request to arrive.
  const show = async () => {
    asked++;
    await new Promise((resolve) => setTimeout(resolve, 500));
    answered++;
    return { action: "save" };
  };
  const app = await start(dir, "macos", { "nsh/base": { "AlertDialog.show": show } });
  await editNotes(app);

  const first = app.quitRequest();
  const second = app.quitRequest();
  expect(answered).toBe(0);
  await Promise.all([first, second]);
  await app.waitUntil(() => app.quit());
  expect(asked).toBe(1);
  expect(await fs.readFile(`${dir}/notes.txt`, "utf8")).toBe("Notes.\nMine.");
  await removeCopy(dir);
});

test("a prompt that fails cancels the quit, and the next Quit asks again", async () => {
  const dir = await copyFixture("quit-failed-prompt");
  await fs.writeFile(`${dir}/notes.txt`, "Notes.\n");
  let asked = 0;
  let cancelled = 0;
  const show = async () => {
    if (++asked === 1) throw new Error("no window to ask in");
    return { action: "discard" };
  };
  const app = await start(dir, "macos", {
    "nsh/base": { "AlertDialog.show": show },
    "nsh/desktop": { "Application.cancelQuitRequest": () => void cancelled++ },
  });
  await editNotes(app);

  await app.quitRequest();
  await app.waitUntil(() => cancelled === 1);
  expect(app.quit()).toBe(false);

  await app.quitRequest();
  await app.waitUntil(() => app.quit());
  expect(asked).toBe(2);
  expect(await fs.readFile(`${dir}/notes.txt`, "utf8")).toBe("Notes.\n");
  await removeCopy(dir);
});

test("with the main window closed, quitting still asks about another window's unsaved file", async () => {
  const first = await copyFixture("quit-other-first");
  const second = await copyFixture("quit-other-second");
  await fs.writeFile(`${second}/notes.txt`, "Notes.\n");
  const app = await start(first);
  await app.openWithUrl(`comonad://open?target=${encodeURIComponent(`${second}/notes.txt`)}`);
  await app.waitUntil(() => app.windowIds().length === 2);
  await app.window("main").pressClose();
  await app.waitUntil(() => app.windowIds().length === 1);
  await typeIntoOpenFile(app);

  app.onDialog(() => PROMPT_ACTIONS.saveAll);
  await app.quitRequest();
  await app.waitUntil(() => app.quit());
  expect(app.dialogs().length).toBe(1);
  expect(await fs.readFile(`${second}/notes.txt`, "utf8")).toBe("Notes.\nMine.");
  await removeCopy(first);
  await removeCopy(second);
});
