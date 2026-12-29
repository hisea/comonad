// The real keys and menu items on real AppKit, where the application menu takes
// part (the headless runner has none). Run by hand, as the preview's copy goes
// to the system clipboard (nsh's own copies go to the test's), with the probe that chooses menu items (scripts/macos-menu-probe.m):
//
//   clang -dynamiclib -framework AppKit -o /tmp/comonad-menu-probe.dylib scripts/macos-menu-probe.m
//   DYLD_INSERT_LIBRARIES=/tmp/comonad-menu-probe.dylib COMONAD_MACOS=1 \
//     nsh test src/keybindings/CopyMacos.test.tsx --target macos --headless
//
// The host takes no stand-ins: the app opens the folder the test runs in, the
// repository, and a second window of its own that is closed.

import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import process from "process";
import { afterInput, open, test, waitFor, WORK } from "../testing/testing";

const README = decodeURIComponent(new URL("../../README.md", import.meta.url).pathname);

/** Chooses an application menu item, by title or action, and says what became of it. */
async function choose(app: Awaited<ReturnType<typeof open>>, item: string): Promise<string> {
  const chosen = path.join(WORK, "menu-chosen");
  await fs.mkdir(WORK, { recursive: true });
  await fs.unlink(chosen).catch(() => {});
  await fs.writeFile(path.join(WORK, "menu-choose"), item);
  let said = "";
  await waitFor(async () => {
    said = await fs.readFile(chosen, "utf8").catch(() => "");
    return said !== "";
  });
  return said;
}

/** Waits until the system clipboard holds what `wanted` says, as the probe reads it. */
async function systemClipboard(app: Awaited<ReturnType<typeof open>>, wanted: (text: string) => boolean): Promise<void> {
  await waitFor(async () => wanted(await choose(app, "system clipboard")));
}

if (process.env.COMONAD_MACOS) {
  test("the keys and the Edit menu's items work in a field, the editor and the preview", async () => {
    const app = await open("../App.tsx", { platform: "macos", width: 1100, height: 800 });
    // The second window is the one the host was started in.
    await app.waitUntil(() => app.windowIds().length > 1);
    await app.window("main").pressClose();
    await app.waitUntil(() => app.windowIds().length === 1);

    await app.press("text:Go to file >> nth=0");
    await app.waitFor("id:quick-input");
    await app.type("id:quick-input", "abc 中😀");
    await app.keyboard.press("mod+a");
    await app.keyboard.press("mod+x");
    await app.waitUntil(() => app.value("id:quick-input") === "");
    await app.keyboard.press("mod+v");
    await app.waitUntil(() => app.value("id:quick-input") === "abc 中😀");

    // The same by the Edit menu, as a click: the platform's items in a field.
    expect(await choose(app, "selectAll:")).toBe("done");
    expect(await choose(app, "cut:")).toBe("done");
    await app.waitUntil(() => app.value("id:quick-input") === "");
    expect(await choose(app, "paste:")).toBe("done");
    await app.waitUntil(() => app.value("id:quick-input") === "abc 中😀");

    // The editor, on a file that is only edited in the window, never saved.
    await app.clear("id:quick-input");
    await app.type("id:quick-input", "nsh.json");
    await app.waitFor("id:quick-results >> text:nsh.json >> nth=0");
    await app.keyboard.press("enter");
    await app.waitFor("id:code-editor");
    await app.press("id:toggle-edit");
    await app.waitUntil(() => app.accessibility("id:toggle-edit")?.pressed === "true");
    await afterInput(app);
    const text = app.value("id:code-editor")!;
    await app.keyboard.press("mod+a");
    await app.keyboard.press("mod+x");
    await app.waitUntil(() => app.value("id:code-editor") === "");
    expect(app.clipboard()).toBe(text);
    await app.keyboard.press("mod+v");
    await app.waitUntil(() => app.value("id:code-editor") === text);
    await app.keyboard.press("mod+z");
    await app.keyboard.press("mod+z");
    await app.waitUntil(() => app.value("id:code-editor") === text);
    // And by the menu, where the editor has items of the app's own.
    expect(await choose(app, "Select All")).toBe("done");
    expect(await choose(app, "Cut")).toBe("done");
    await app.waitUntil(() => app.value("id:code-editor") === "");
    expect(await choose(app, "Paste")).toBe("done");
    await app.waitUntil(() => app.value("id:code-editor") === text);

    await app.press("text:Go to file >> nth=0");
    await app.waitFor("id:quick-input");
    await app.type("id:quick-input", path.basename(README));
    await app.waitFor("id:quick-results >> text:README.md >> nth=0");
    await app.keyboard.press("enter");
    await app.waitFor("id:md-block:0");
    // By the menu first: with the preview's selection, its items are the app's.
    await app.drag("id:md-block:0", { y: 60 });
    // Words from the end of the file, far below what is drawn.
    const last = "keeps its own license";
    expect(await fs.readFile(README, "utf8")).toContain(last);
    expect(await choose(app, "Select All")).toBe("done");
    await afterInput(app);
    expect(await choose(app, "Copy")).toBe("done");
    await systemClipboard(app, (copy) => copy.includes(last));

    // And by the keys, in another file, so its text is told apart.
    await app.press("text:Go to file >> nth=0");
    await app.waitFor("id:quick-input");
    await app.type("id:quick-input", "decisions.md");
    await app.waitFor("id:quick-results >> text:decisions.md >> nth=0");
    await app.keyboard.press("enter");
    await app.waitFor("id:md-block:0");
    await app.drag("id:md-block:0", { y: 60 });
    await app.keyboard.press("mod+a");
    await app.keyboard.press("mod+c");
    await systemClipboard(app, (copy) => !copy.includes(last) && copy.length > 10_000);
  });
}
