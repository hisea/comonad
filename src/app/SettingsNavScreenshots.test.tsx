// The Settings page's list of parts on the real macOS host, for
// docs/screenshots/settings/, in Paper light and Night dark. Run on a real
// platform:
//
//     nsh test --target macos src/app/SettingsNavScreenshots.test.tsx
//
// Headless, a screenshot has no pixels and the tests end at once.

import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { copyFixture, removeCopy, WORK, open, test, settleForScreenshot } from "../testing/testing";

const SHOTS = "docs/screenshots/settings";

const VARIANTS = [
  { theme: "paper", scheme: "light" },
  { theme: "night", scheme: "dark" },
] as const;

for (const variant of VARIANTS) {
  test(`on screen: settings parts in ${variant.theme} ${variant.scheme}`, async () => {
    const name = `settings-nav-shot-${variant.theme}-${variant.scheme}`;
    const folder = await copyFixture(name);
    const data = path.join(WORK, `${name}-data-${Date.now()}`);
    await fs.mkdir(data, { recursive: true });
    await fs.writeFile(
      `${data}/settings.json`,
      JSON.stringify({ themeLight: variant.theme, themeDark: variant.theme, appearance: variant.scheme }) + "\n",
    );
    let app: Awaited<ReturnType<typeof open>>;
    try {
      app = await open("../App.tsx", {
        platform: "macos",
        width: 760,
        height: 360,
        colorScheme: variant.scheme,
        host: { params: { folder, storeDir: `${data}/annotations` } },
      });
    } catch (e) {
      if ((e as { code?: string }).code === "ERR_NSH_TEST_UNSUPPORTED") {
        await removeCopy(folder);
        return;
      }
      throw e;
    }
    try {
      await app.waitFor("id:file-tree");
      await app.keyboard.press("mod+,");
      await app.waitFor("id:settings-view");
      await settleForScreenshot(app);
      try {
        await app.screenshot(`${SHOTS}/${variant.theme}-${variant.scheme}.png`);
      } catch {
        // A headless run has no pixels; the real host writes the file.
      }
      expect(app.shows("id:settings-parts")).toBe(true);
      // The theme rows, then one of their popups open.
      await app.setViewport(900, 640);
      await app.press("id:settings-part:appearance");
      await app.waitFor("id:settings-theme-light");
      await settleForScreenshot(app);
      try {
        await app.screenshot(`${SHOTS}/${variant.theme}-${variant.scheme}-appearance.png`);
        await app.press("id:settings-theme-light");
        await app.waitFor("id:settings-theme-light:list");
        await settleForScreenshot(app);
        await app.screenshot(`${SHOTS}/${variant.theme}-${variant.scheme}-themes.png`);
      } catch {
        // As above.
      }
      // The list of shortcuts, with the pointer on one row for its actions.
      // A headless run has no popup open, and Escape would close Settings.
      if (app.shows("id:settings-theme-light:list")) {
        await app.keyboard.press("escape");
        await app.waitFor("id:settings-theme-light:list", { state: "gone" });
      }
      await app.press("id:settings-part:keybindings");
      await app.waitFor("id:keybindings-settings");
      await app.hover("id:keybinding:annotations.copy");
      await settleForScreenshot(app);
      try {
        await app.screenshot(`${SHOTS}/${variant.theme}-${variant.scheme}-shortcuts.png`);
      } catch {
        // As above.
      }
    } finally {
      app.dispose();
      await removeCopy(folder);
    }
  }, 120000);
}
