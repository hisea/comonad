import { expect } from "nsh/test";
import fs from "fs/promises";
import { PROMPT_ACTIONS } from "../files/edit";
import { copyFixture, removeCopy, open, test, elapse, expectStays, waitFor } from "../testing/testing";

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
  await expectStays(() => !app.quit(), { app, ms: 200 });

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
    await elapse(500);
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

test("a prompt never answered holds no Quit request", async () => {
  const dir = await copyFixture("quit-unanswered");
  await fs.writeFile(`${dir}/notes.txt`, "Notes.\n");
  let asked = 0;
  let cancelled = 0;
  // Unanswered for as long as the test runs (the harness fails a promise that
  // nothing can ever resolve).
  let over = false;
  const show = async () => {
    asked++;
    while (!over) await elapse(20);
    return { action: "cancel" };
  };
  const app = await start(dir, "macos", {
    "nsh/base": { "AlertDialog.show": show },
    "nsh/desktop": { "Application.cancelQuitRequest": () => void cancelled++ },
  });
  await editNotes(app);

  // The app is never quiet again, so these steps are not waited for.
  void app.quitRequest().catch(() => {});
  await waitFor(() => cancelled === 1 && asked === 1);
  void app.quitRequest().catch(() => {});
  await waitFor(() => cancelled === 2);
  expect(asked).toBe(1);
  expect(app.quit()).toBe(false);
  expect(await fs.readFile(`${dir}/notes.txt`, "utf8")).toBe("Notes.\n");
  over = true;
  await removeCopy(dir);
});

test("a prompt whose window closed is given up: the next Quit asks again, and its late answer does nothing", async () => {
  const first = await copyFixture("quit-lost-first");
  const second = await copyFixture("quit-lost-second");
  await fs.writeFile(`${first}/notes.txt`, "Notes.\n");
  await fs.writeFile(`${second}/notes.txt`, "Notes.\n");
  let asked = 0;
  // The first prompt is answered only when told to, the second at once.
  let answerFirst = false;
  let lateAnswer = false;
  const show = async () => {
    if (++asked > 1) return { action: "cancel" };
    while (!answerFirst) await elapse(20);
    lateAnswer = true;
    return { action: "discard" };
  };
  const app = await start(first, "macos", { "nsh/base": { "AlertDialog.show": show } });
  await app.openWithUrl(`comonad://open?target=${encodeURIComponent(`${second}/notes.txt`)}`);
  await app.waitUntil(() => app.windowIds().length === 2);
  await app.press("text:notes.txt >> nth=0");
  await app.press("id:toggle-edit >> nth=0");
  await app.waitFor("label:Stop editing");
  await app.keyboard.press("mod+down");
  await app.type("id:code-editor >> nth=0", "Mine.");
  await app.waitFor("id:status:unsaved");

  // The app is not quiet while the prompt is up, so these steps are not waited for.
  void app.quitRequest().catch(() => {});
  await waitFor(() => asked === 1);
  // Saved while the prompt is up, so the window closes without asking.
  void app.keyboard.press("mod+s").catch(() => {});
  await waitFor(async () => (await fs.readFile(`${first}/notes.txt`, "utf8")) === "Notes.\nMine.");
  void app.window("main").pressClose().catch(() => {});
  await waitFor(() => app.windowIds().length === 1);

  void typeIntoOpenFile(app).catch(() => {});
  await waitFor(() => app.shows("id:status:unsaved"));
  void app.quitRequest().catch(() => {});
  await waitFor(() => asked === 2);

  answerFirst = true;
  await waitFor(() => lateAnswer);
  await expectStays(() => app.shows("id:status:unsaved") && !app.quit(), { app, ms: 200 });
  expect(await fs.readFile(`${second}/notes.txt`, "utf8")).toBe("Notes.\n");
  await removeCopy(first);
  await removeCopy(second);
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
