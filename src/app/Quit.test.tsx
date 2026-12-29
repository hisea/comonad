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

// Two windows, the second with the keyboard and an unsaved file: the quit prompt
// shows in the second. It stays unanswered until `answer` is called.
async function promptInSecondWindow(name: string) {
  const first = await copyFixture(`${name}-first`);
  const second = await copyFixture(`${name}-second`);
  const file = `${second}/notes.txt`;
  await fs.writeFile(`${first}/notes.txt`, "Notes.\n");
  await fs.writeFile(file, "Notes.\n");
  let asked = 0;
  let chosen: string | null = null;
  let answered = false;
  const show = async () => {
    if (++asked > 1) return { action: "cancel" };
    while (chosen === null) await elapse(20);
    answered = true;
    return { action: chosen };
  };
  const app = await start(first, "macos", { "nsh/base": { "AlertDialog.show": show } });
  // The main window holds an editable file with nothing typed yet.
  await app.press("text:notes.txt");
  await app.press("id:toggle-edit");
  await app.waitFor("label:Stop editing");
  await app.openWithUrl(`comonad://open?target=${encodeURIComponent(file)}`);
  await app.waitUntil(() => app.windowIds().length === 2);
  const other = app.windowIds().find((id) => id !== "main")!;
  await app.press("id:toggle-edit >> nth=1");
  await app.keyboard.press("mod+down");
  await app.type("id:code-editor >> nth=1", "Mine.");
  await app.waitFor("id:status:unsaved");
  expect(app.window(other).state()?.focused).toBe(true);

  // The app is not quiet while the prompt is up, so later steps are not waited for.
  void app.quitRequest().catch(() => {});
  await waitFor(() => asked === 1);
  // Saved while the prompt is up, so a window closes without asking.
  void app.keyboard.press("mod+s").catch(() => {});
  // A save moves the file aside before the new one takes its place: missing, it is not saved yet.
  await waitFor(async () => (await fs.readFile(file, "utf8").catch(() => "")) === "Notes.\nMine.");

  return {
    app,
    other,
    file,
    asked: () => asked,
    answered: () => answered,
    answer: (action: string) => void (chosen = action),
    remove: async () => {
      await removeCopy(first);
      await removeCopy(second);
    },
  };
}

// A further unsaved change in the file the window shows.
async function editAgain(app: App): Promise<void> {
  void app.type("id:code-editor", " More.").catch(() => {});
  await waitFor(() => app.shows("id:status:unsaved"));
}

for (const action of ["save", "discard"] as const) {
  test(`closing another window keeps the quit prompt: ${action} still applies, and the app quits`, async () => {
    const t = await promptInSecondWindow(`quit-keep-${action}`);
    void t.app.window("main").pressClose().catch(() => {});
    await waitFor(() => t.app.windowIds().length === 1);
    await editAgain(t.app);

    // A second Quit shares the prompt that is up.
    void t.app.quitRequest().catch(() => {});
    await expectStays(() => t.asked() === 1 && !t.app.quit(), { ms: 200 });

    t.answer(action);
    await waitFor(() => t.app.quit());
    expect(t.asked()).toBe(1);
    const saved = action === "save" ? "Notes.\nMine. More." : "Notes.\nMine.";
    expect(await fs.readFile(t.file, "utf8")).toBe(saved);
    await t.remove();
  });
}

for (const action of ["cancel", "save"] as const) {
  test(`a Quit after the changes are saved separately waits for the prompt that is up: ${action}`, async () => {
    const t = await promptInSecondWindow(`quit-saved-${action}`);
    void t.app.window("main").pressClose().catch(() => {});
    await waitFor(() => t.app.windowIds().length === 1);

    // Nothing is unsaved now.
    void t.app.quitRequest().catch(() => {});
    await expectStays(() => t.asked() === 1 && !t.app.quit(), { ms: 200 });

    t.answer(action);
    await waitFor(() => t.answered());
    if (action === "save") await waitFor(() => t.app.quit());
    else await expectStays(() => !t.app.quit(), { ms: 200 });
    expect(t.asked()).toBe(1);
    await t.remove();
  });
}

for (const action of ["save", "discard"] as const) {
  test(`a file changed while the quit prompt is up is asked about before quitting: ${action}`, async () => {
    const first = await copyFixture(`quit-later-${action}-first`);
    const second = await copyFixture(`quit-later-${action}-second`);
    const listed = `${second}/other.txt`;
    const later = `${first}/notes.txt`;
    await fs.writeFile(listed, "Other.\n");
    await fs.writeFile(later, "Notes.\n");
    const prompts: { description: string; answer(action: string): void }[] = [];
    const show = async (options: { description: string }) => {
      let chosen: string | null = null;
      prompts.push({ description: options.description, answer: (a) => void (chosen = a) });
      while (chosen === null) await elapse(20);
      return { action: chosen };
    };
    const app = await start(first, "macos", { "nsh/base": { "AlertDialog.show": show } });
    await app.press("text:notes.txt");
    await app.press("id:toggle-edit");
    await app.waitFor("label:Stop editing");
    await app.openWithUrl(`comonad://open?target=${encodeURIComponent(listed)}`);
    await app.waitUntil(() => app.windowIds().length === 2);
    await app.press("id:toggle-edit >> nth=1");
    await app.keyboard.press("mod+down");
    await app.type("id:code-editor >> nth=1", "Mine.");
    await app.waitFor("id:status:unsaved");

    void app.quitRequest().catch(() => {});
    await waitFor(() => prompts.length === 1);
    expect(prompts[0].description).toContain("other.txt");
    expect(prompts[0].description).not.toContain("notes.txt");
    void app.type("id:code-editor >> nth=0", "Later.").catch(() => {});
    await waitFor(() => app.shows("label:2 files with unsaved changes >> nth=0"));

    prompts[0].answer(action);
    // The harness delivers the next prompt to the stub only while a step runs.
    void app.waitUntil(() => prompts.length === 2).catch(() => {});
    await waitFor(() => prompts.length === 2);
    expect(prompts[1].description).toContain("notes.txt");
    expect(prompts[1].description).not.toContain("other.txt");
    expect(app.quit()).toBe(false);
    expect(await fs.readFile(listed, "utf8")).toBe(action === "save" ? "Other.\nMine." : "Other.\n");
    expect(await fs.readFile(later, "utf8")).toBe("Notes.\n");

    prompts[1].answer(action);
    await waitFor(() => app.quit());
    expect(await fs.readFile(later, "utf8")).toContain(action === "save" ? "Later." : "Notes.\n");
    expect(prompts.length).toBe(2);
    await removeCopy(first);
    await removeCopy(second);
  });
}

test("closing the prompt's window gives it up: the next Quit asks again, and its late answer does nothing", async () => {
  const t = await promptInSecondWindow("quit-lost");
  void t.app.window(t.other).pressClose().catch(() => {});
  await waitFor(() => t.app.windowIds().length === 1);

  // An unsaved file in the window that is left.
  await editAgain(t.app);

  void t.app.quitRequest().catch(() => {});
  await waitFor(() => t.asked() === 2);
  t.answer("discard");
  await waitFor(() => t.answered());
  await expectStays(() => t.app.shows("id:status:unsaved") && !t.app.quit(), { app: t.app, ms: 200 });
  await t.remove();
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
