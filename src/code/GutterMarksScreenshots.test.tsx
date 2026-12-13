// The change marks of a modified file on the real macOS host, in Paper light
// and Night dark, for docs/screenshots/gutter-marks/:
//
//     nsh test src/code/GutterMarksScreenshots.test.tsx
//     nsh test --target macos src/code/GutterMarksScreenshots.test.tsx
//
// A test file on the host cannot reach the native module, so the headless run
// builds the repository and the macOS run reuses it. Headless, a screenshot
// has no pixels: the steps still run.

import { beforeAll, expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { GitRepo } from "comonad-native";
import { removeCopy, settleForScreenshot, WORK, open, test, waitFor } from "../testing/testing";

const SHOTS = "docs/screenshots/gutter-marks";
const CODE = decodeURIComponent(new URL("../../fixtures/highlight/showcase.rs", import.meta.url).pathname);

/** The repository the shots read, kept between runs. */
const REPO = path.join(WORK, "gutter-shot-repo");
/** Written last, so its presence says the repository is complete. */
const READY = `${REPO}.ready`;

/** The committed file with lines modified, added and deleted near its top. */
function edited(source: string): string {
  const lines = source.split("\n");
  lines.splice(18, 2);
  lines.splice(9, 0, "// Added since the last commit:", "// a second new line,", "// and a third.");
  lines[3] = `${lines[3]} // modified`;
  return lines.join("\n");
}

beforeAll(async () => {
  if (await fs.stat(READY).catch(() => null)) return;
  // Another run of the suite may be building it: one builds, the others wait.
  const lock = `${REPO}.lock`;
  await fs.mkdir(WORK, { recursive: true });
  await waitFor(() => fs.mkdir(lock).then(() => true, () => false), { what: `the lock ${lock}` });
  try {
    if (await fs.stat(READY).catch(() => null)) return;
    const source = await fs.readFile(CODE, "utf8");
    await GitRepo.fixtureFile(REPO, "showcase.rs", source);
    await fs.writeFile(`${REPO}/showcase.rs`, edited(source));
    await fs.writeFile(READY, "");
  } finally {
    await fs.rmdir(lock);
  }
}, 120_000);

for (const [theme, scheme] of [
  ["paper", "light"],
  ["night", "dark"],
] as const) {
  test(`on screen: the change marks in ${theme} ${scheme}`, async () => {
    const data = path.join(WORK, `gutter-shot-${theme}-data-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    await fs.mkdir(data, { recursive: true });
    await fs.writeFile(
      `${data}/settings.json`,
      JSON.stringify({ themeLight: theme, themeDark: theme, appearance: scheme }, null, 2) + "\n",
    );
    let app: Awaited<ReturnType<typeof open>>;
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
      await app.press("id:tree-row:showcase.rs");
      await app.waitFor("id:code-editor");
      let drawn = true;
      try {
        await app.screenshot();
      } catch (e) {
        if (!String(e).includes("needs a real platform")) throw e;
        drawn = false;
      }
      // A headless run cannot start git: it has no marks to wait for.
      if (drawn) {
        await app.waitFor("id:change-mark:3");
        await app.press("id:toggle-changes");
        await app.waitFor("id:change:showcase.rs");
        await settleForScreenshot(app);
        await fs.mkdir(SHOTS, { recursive: true });
        await app.screenshot(`${SHOTS}/${theme}-${scheme}.png`);
      }
      expect(app.shows("id:code-editor")).toBe(true);
    } finally {
      app.dispose();
      await removeCopy(data);
    }
  }, 120_000);
}
