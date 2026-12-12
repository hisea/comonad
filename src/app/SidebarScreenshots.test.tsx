// The fixed sidebar panels on the real macOS host, for
// docs/screenshots/sidebar/: the Annotations panel, with a long branch name in
// its scope row, at the sidebar's minimum and at a wide sidebar, in the light
// and dark themes. Run on a real platform:
//
//     nsh test --target macos src/app/SidebarScreenshots.test.tsx
//
// Headless, a screenshot has no pixels and the tests end before taking one.

import { expect, open, test } from "nsh/test";
import { GitRepo } from "comonad-native";
import fs from "fs/promises";
import path from "path";
import { createAnnotation } from "../annotations/model";
import { resolveScope } from "../annotations/scope";
import { saveAnnotations } from "../annotations/store";
import { readRepository } from "../git/repository";
import { WORK } from "../testing/testing";

const SHOTS = "docs/screenshots/sidebar";
const BRANCH = "work/T-0063-sidebar-panel-layout-a-very-long-branch-name";

type App = Awaited<ReturnType<typeof open>>;

/** A repository on a long branch, its annotation store and its settings. */
async function prepare(name: string, scheme: "light" | "dark"): Promise<{ root: string; data: string }> {
  const base = path.join(WORK, `sidebar-shot-${name}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  const asked = path.join(base, "comonad");
  await fs.mkdir(asked, { recursive: true });
  await GitRepo.fixture(asked);
  const root = (await readRepository(asked)).overview?.root ?? asked;
  const head = await fs.readFile(path.join(root, ".git/refs/heads/main"), "utf8");
  await fs.mkdir(path.join(root, ".git/refs/heads/work"), { recursive: true });
  await fs.writeFile(path.join(root, ".git/refs/heads", BRANCH), head);
  await fs.writeFile(path.join(root, ".git/HEAD"), `ref: refs/heads/${BRANCH}\n`);

  const data = path.join(base, "data");
  await fs.mkdir(data, { recursive: true });
  await fs.writeFile(
    path.join(data, "settings.json"),
    JSON.stringify({ themeLight: "paper", themeDark: "night", appearance: scheme, fileIcons: "comonad" }, null, 2) + "\n",
  );

  const text = await fs.readFile(path.join(root, "readme.txt"), "utf8");
  const note = createAnnotation({
    id: "sidebar-shot-note",
    path: "readme.txt",
    text,
    range: { start: { line: 1, column: 0 }, end: { line: 1, column: 3 } },
    content: { kind: "comment", text: "A note that the agent should read." },
    branch: BRANCH,
    commit: head.trim(),
  });
  await saveAnnotations(`${data}/annotations`, await resolveScope(root), [note]);
  return { root, data };
}

/** The sidebar width is set by dragging its edge, as the user does. */
async function setWidth(app: App, width: number): Promise<void> {
  const now = app.layout("id:sidebar-pane")!.width;
  await app.drag("id:sidebar-resize", { x: width - now });
  await app.waitUntil(() => Math.abs(app.layout("id:sidebar-pane")!.width - width) < 2);
}

for (const scheme of ["light", "dark"] as const) {
  for (const width of [220, 480] as const) {
    test(`on screen: annotations at ${width} points in ${scheme}`, async () => {
      const { root, data } = await prepare(`${scheme}-${width}`, scheme);
      let app: App;
      try {
        app = await open("../App.tsx", {
          platform: "macos",
          width: 1200,
          height: 820,
          colorScheme: scheme,
          host: { params: { folder: root, storeDir: `${data}/annotations` } },
        });
      } catch (e) {
        if ((e as { code?: string }).code === "ERR_NSH_TEST_UNSUPPORTED") {
          await GitRepo.fixtureCleanup(path.dirname(root));
          return;
        }
        throw e;
      }
      try {
        await app.waitFor("id:file-tree");
        await app.press("text:readme.txt");
        await app.waitFor("id:code-editor");
        await app.press("id:toggle-annotations");
        await app.waitFor("id:annotations-panel");
        await app.waitUntil(() => app.texts().includes("1 pending"), { timeout: 5000 });
        await setWidth(app, width);
        await app.wait(600);
        await fs.mkdir(SHOTS, { recursive: true });
        try {
          await app.screenshot(`${SHOTS}/annotations-${width === 220 ? "min" : "wide"}-${scheme}.png`);
        } catch {
          // A headless run has no pixels; the real host writes the file.
        }
        expect(app.shows("id:sidebar-close")).toBe(true);
      } finally {
        app.dispose();
        await GitRepo.fixtureCleanup(path.dirname(root));
      }
    }, 120_000);
  }
}
