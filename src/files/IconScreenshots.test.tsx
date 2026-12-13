// The file tree with Comonad's own icons on the real macOS host, for
// docs/screenshots/icons/, in Paper light and Night dark. Run on a real
// platform:
//
//     nsh test --target macos src/files/IconScreenshots.test.tsx
//
// Headless, a screenshot has no pixels and the tests end at once.

import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { removeCopy, WORK, open, test, settleForScreenshot } from "../testing/testing";

const SHOTS = "docs/screenshots/icons";

/** One row per kind of icon; `src` is opened to show the open folder. */
const FILES = [
  "assets/logo.png",
  "docs/notes.md",
  "node_modules/left-pad/index.js",
  "src/app/main.ts",
  "src/App.tsx",
  "src/index.js",
  "src/lib.rs",
  "src/main.py",
  "src/server.go",
  "src/style.css",
  "src/tree.test.ts",
  "test/fixture.json",
  "vendor/keep.txt",
  "Cargo.toml",
  "index.html",
  "LICENSE",
  "Makefile",
  "README.md",
  "config.yaml",
  "data.json",
];

const VARIANTS = [
  { theme: "paper", scheme: "light" },
  { theme: "night", scheme: "dark" },
] as const;

for (const variant of VARIANTS) {
  test(`on screen: file icons in ${variant.theme} ${variant.scheme}`, async () => {
    const name = `icon-shot-${variant.theme}-${variant.scheme}`;
    const folder = path.join(WORK, `${name}-${Date.now()}`);
    for (const file of FILES) {
      await fs.mkdir(path.dirname(`${folder}/${file}`), { recursive: true });
      await fs.writeFile(`${folder}/${file}`, "x\n");
    }
    const data = path.join(WORK, `${name}-data-${Date.now()}`);
    await fs.mkdir(data, { recursive: true });
    await fs.writeFile(
      `${data}/settings.json`,
      JSON.stringify({ themeLight: variant.theme, themeDark: variant.theme, appearance: variant.scheme, fileIcons: "comonad" }) + "\n",
    );
    let app: Awaited<ReturnType<typeof open>>;
    try {
      app = await open("../App.tsx", {
        platform: "macos",
        width: 640,
        height: 720,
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
      await app.press("id:tree-row:src");
      await app.waitFor("id:tree-row:lib.rs");
      await settleForScreenshot(app);
      try {
        await app.screenshot(`${SHOTS}/${variant.theme}-${variant.scheme}.png`);
      } catch {
        // A headless run has no pixels; the real host writes the file.
      }
      expect(app.shows("id:file-tree")).toBe(true);
    } finally {
      app.dispose();
      await removeCopy(folder);
    }
  }, 120000);
}
