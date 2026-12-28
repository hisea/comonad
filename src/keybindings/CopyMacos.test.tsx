// The real keys on real AppKit, where the application menu takes part (the
// headless runner has none). Run by hand, as it uses the system clipboard:
//
//   COMONAD_MACOS=1 nsh test src/keybindings/CopyMacos.test.tsx --target macos --headless
//
// The host takes no stand-ins: the app opens the folder the test runs in, the
// repository, and a second window of its own that is closed.

import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import process from "process";
import { afterInput, open, test } from "../testing/testing";

const README = decodeURIComponent(new URL("../../README.md", import.meta.url).pathname);

if (process.env.COMONAD_MACOS) {
  test("cmd+x, cmd+v and cmd+c work in a field, and cmd+a in the preview copies the whole file", async () => {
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

    await app.press("text:Go to file >> nth=0");
    await app.waitFor("id:quick-input");
    await app.type("id:quick-input", path.basename(README));
    await app.waitFor("id:quick-results >> text:README.md >> nth=0");
    await app.keyboard.press("enter");
    await app.waitFor("id:md-block:0");
    await app.drag("id:md-block:0", { x: 40 });
    await app.keyboard.press("mod+a");
    await app.keyboard.press("mod+c");
    // Words from the end of the file, far below what is drawn.
    const last = "keeps its own license";
    expect(await fs.readFile(README, "utf8")).toContain(last);
    await app.waitUntil(() => (app.clipboard() ?? "").includes(last));
    expect(app.clipboard()!.length).toBeGreaterThan(10_000);
  });
}
