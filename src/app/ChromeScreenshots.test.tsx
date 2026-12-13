// Every built-in theme on the real macOS host, light and dark, with the tree
// and the Changes sidebar open, for docs/screenshots/themes/: the toolbar, the
// tree, the editor and the sidebar must read as one family. Run on a real
// platform:
//
//     nsh test --target macos src/app/ChromeScreenshots.test.tsx
//
// A test file on the host cannot reach the native module, so a headless run
// builds the repository and the macOS run reuses it: run it headless once first.
// Headless, a screenshot has no pixels: one variant runs, to keep the steps
// working, and the others are left to the host, so that the suite's timing
// tests do not share the machine with 16 copies of the app.

import { beforeAll, expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { GitRepo } from "comonad-native";
import { COLOR_THEMES } from "./theme";
import { removeCopy, settleForScreenshot, WORK, open, test, waitFor } from "../testing/testing";

const SHOTS = "docs/screenshots/themes";

type App = Awaited<ReturnType<typeof open>>;

/** The repository the shots read, kept between runs. */
const REPO = path.join(WORK, "chrome-shot-repo");
/** Written last, so its presence says the repository is complete. */
const READY = `${REPO}.ready`;
const CODE = decodeURIComponent(new URL("../../fixtures/highlight/showcase.rs", import.meta.url).pathname);

/** The native test repository, with a modified, an added and a deleted file. */
async function buildRepo(): Promise<void> {
  await GitRepo.fixture(REPO);
  await fs.writeFile(`${REPO}/src/showcase.rs`, await fs.readFile(CODE, "utf8"));
  await fs.writeFile(`${REPO}/src/main.txt`, "main\nchanged\n");
  await fs.unlink(`${REPO}/gone.txt`);
  await fs.writeFile(READY, "");
}

beforeAll(async () => {
  if (await fs.stat(READY).catch(() => null)) return;
  // Another run of the suite may be building it: one builds, the others wait.
  const lock = `${REPO}.lock`;
  await fs.mkdir(WORK, { recursive: true });
  await waitFor(() => fs.mkdir(lock).then(() => true, () => false), { what: `the lock ${lock}` });
  try {
    if (!(await fs.stat(READY).catch(() => null))) await buildRepo();
  } finally {
    await fs.rmdir(lock);
  }
}, 120_000);

/** Set once a screenshot has said this run cannot draw. */
let headless = false;

for (const theme of COLOR_THEMES) {
  for (const scheme of ["light", "dark"] as const) {
    test(`on screen: the chrome of ${theme.id} in ${scheme}`, async () => {
      if (headless) return;
      const name = `chrome-shot-${theme.id}-${scheme}`;
      const data = path.join(WORK, `${name}-data-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
      await fs.mkdir(data, { recursive: true });
      await fs.writeFile(
        `${data}/settings.json`,
        JSON.stringify({ themeLight: theme.id, themeDark: theme.id, appearance: scheme, fileIcons: "comonad" }, null, 2) + "\n",
      );
      let app: App;
      try {
        app = await open("../App.tsx", {
          platform: "macos",
          width: 1200,
          height: 760,
          colorScheme: scheme,
          host: { params: { folder: REPO, storeDir: `${data}/annotations` } },
        });
      } catch (e) {
        if ((e as { code?: string }).code !== "ERR_NSH_TEST_UNSUPPORTED") throw e;
        await removeCopy(data);
        return;
      }
      try {
        await app.waitFor("id:file-tree");
        await app.keyboard.press("mod+p");
        await app.waitFor("id:quick-input");
        await app.type("id:quick-input", "showcase.rs");
        // Enter before the results are in would open nothing.
        await app.waitFor("id:quick:src/showcase.rs");
        await app.keyboard.press("enter");
        await app.waitFor("id:code-editor");
        // Expand to the open file, so the tree's selected row is in the shot.
        await app.press("id:tree-row:src");
        await app.press("id:tree-row:showcase.rs");
        await app.press("id:toggle-changes");
        await app.waitFor("id:change:src/main.txt");
        await settleForScreenshot(app);
        try {
          await app.screenshot(`${SHOTS}/${theme.id}-${scheme}.png`);
        } catch (e) {
          if (!String(e).includes("needs a real platform")) throw e;
          headless = true;
        }
        expect(app.shows("id:file-tree")).toBe(true);
      } finally {
        app.dispose();
        await removeCopy(data);
      }
    }, 120_000);
  }
}
