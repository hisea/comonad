// The designed themes on the real macOS host, for docs/screenshots/: Paper
// reading a note, Instrument reading code, and Night following code, each in
// the light and the dark variant. Run on a real platform:
//
//     nsh test --target macos src/app/ThemeScreenshots.test.tsx
//
// Headless, a screenshot has no pixels and the tests end at once.

import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { copyFixture, removeCopy, WORK, open, test } from "../testing/testing";

const SHOTS = "docs/screenshots";

type App = Awaited<ReturnType<typeof open>>;

/** The launch parameters an embedding host adds: the folder and its data directory. */
function launchParams(folder: string, data: string) {
  return { params: { folder, storeDir: `${data}/annotations` } };
}

async function tempData(name: string): Promise<string> {
  const dir = path.join(WORK, `${name}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

const VARIANTS = [
  { theme: "paper", scheme: "light", file: "guide.md" },
  { theme: "paper", scheme: "dark", file: "guide.md" },
  { theme: "instrument", scheme: "light", file: "showcase.rs" },
  { theme: "instrument", scheme: "dark", file: "showcase.rs" },
  { theme: "night", scheme: "light", file: "showcase.rs" },
  { theme: "night", scheme: "dark", file: "showcase.rs" },
] as const;

const GUIDE = decodeURIComponent(new URL("../../fixtures/markdown/guide.md", import.meta.url).pathname);
const CODE = decodeURIComponent(new URL("../../fixtures/highlight/showcase.rs", import.meta.url).pathname);

for (const variant of VARIANTS) {
  test(`on screen: ${variant.theme} in ${variant.scheme}`, async () => {
    const folder = await copyFixture(`theme-shot-${variant.theme}-${variant.scheme}`);
    await fs.writeFile(`${folder}/guide.md`, await fs.readFile(GUIDE, "utf8"));
    await fs.writeFile(`${folder}/showcase.rs`, await fs.readFile(CODE, "utf8"));
    const data = await tempData(`theme-shot-${variant.theme}-${variant.scheme}-data`);
    await fs.writeFile(
      `${data}/settings.json`,
      JSON.stringify(
        {
          themeLight: variant.theme,
          themeDark: variant.theme,
          appearance: variant.scheme,
          fileIcons: "comonad",
        },
        null,
        2,
      ) + "\n",
    );
    let app: App;
    try {
      app = await open("../App.tsx", {
        platform: "macos",
        width: 1200,
        height: 820,
        colorScheme: variant.scheme,
        host: launchParams(folder, data),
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
      await app.keyboard.press("mod+p");
      await app.waitFor("id:quick-input");
      await app.type("id:quick-input", path.basename(variant.file));
      // Enter before the results are in would open nothing.
      await app.waitFor(`id:quick:${variant.file}`);
      await app.keyboard.press("enter");
      await app.waitFor(variant.file.endsWith(".md") ? "id:markdown-view" : "id:code-editor");
      if (variant.theme !== "paper") {
        await app.press("id:toggle-search");
        await app.waitFor("id:search-files-panel");
        await app.type("id:search-files-input", "Config");
        await app.wait(900);
      }
      await app.wait(800);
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
