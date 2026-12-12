// Opening a file from the tree on the real macOS host: a git repository with a
// few thousand files, the real app entry and native module. Run with:
//
//     nsh test --target macos src/app/OpenFromTree.test.tsx

import { expect, open, test } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { removeCopy, WORK } from "../testing/testing";

const SHOTS = "docs/screenshots/hotfix";
const ROOT = decodeURIComponent(new URL("../../", import.meta.url).pathname).replace(/\/$/, "");

type App = Awaited<ReturnType<typeof open>>;

async function fixture(): Promise<{ base: string; folder: string; data: string }> {
  const base = path.join(WORK, `open-tree-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  const folder = path.join(base, "repo");
  const data = path.join(base, "data");
  await fs.mkdir(data, { recursive: true });
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(path.join(folder, ".gitignore"), "node_modules\ntarget\n");
  await fs.writeFile(path.join(folder, "README.md"), "# Fixture readme\n");
  for (let d = 0; d < 30; d++) {
    const dir = path.join(folder, `dir${d}`);
    await fs.mkdir(dir);
    await Promise.all(
      Array.from({ length: 100 }, (_, i) => fs.writeFile(path.join(dir, `file${i}.ts`), `export const v${i} = ${d};\n`)),
    );
  }
  // A repository with no commit yet, written by hand: a test file on the host
  // cannot run git.
  for (const d of ["objects", "refs/heads"]) await fs.mkdir(path.join(folder, ".git", d), { recursive: true });
  await fs.writeFile(path.join(folder, ".git/HEAD"), "ref: refs/heads/main\n");
  await fs.writeFile(path.join(folder, ".git/config"), "[core]\n\trepositoryformatversion = 0\n\tbare = false\n");
  return { base, folder, data };
}

test("on screen: a press in the tree shows the file", async () => {
  const { base, folder, data } = await fixture();
  let app: App;
  try {
    app = await open("../App.tsx", {
      platform: "macos",
      width: 1200,
      height: 820,
      colorScheme: "dark",
      host: { params: { folder, storeDir: `${data}/annotations` } },
    });
  } catch (e) {
    await removeCopy(base);
    if ((e as { code?: string }).code === "ERR_NSH_TEST_UNSUPPORTED") return;
    throw e;
  }
  try {
    await app.waitFor("id:tree-row:.gitignore", { timeout: 10000 });
    await app.wait(1500);
    await app.press("id:tree-row:.gitignore");
    await app.wait(1500);
    try {
      await app.screenshot(`${ROOT}/${SHOTS}/open.png`);
    } catch {
      // A headless run has no pixels.
    }
    console.log(JSON.stringify(app.texts().slice(0, 80)));
    await app.waitUntil(() => app.texts().some((t) => t.includes("node_modules")), { timeout: 5000 });
    expect(app.shows("id:tree-row:.gitignore")).toBe(true);
  } finally {
    app.dispose();
    await removeCopy(base);
  }
}, 120_000);
