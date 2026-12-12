// The fixed sidebar panels on the real macOS host, for
// docs/screenshots/sidebar/: the Annotations panel, with the worktree's long
// branch name in its scope row, at the sidebar's minimum and at a wide
// sidebar, in the light and dark themes. Run on a real platform:
//
//     nsh test --target macos src/app/SidebarScreenshots.test.tsx
//
// Headless, a screenshot has no pixels and the tests end before taking one.

import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { createAnnotation } from "../annotations/model";
import type { Scope } from "../annotations/scope";
import { saveAnnotations } from "../annotations/store";
import { WORK, removeCopy, open, test } from "../testing/testing";

const SHOTS = "docs/screenshots/sidebar";
const ROOT = decodeURIComponent(new URL("../../", import.meta.url).pathname).replace(/\/$/, "");
const FOLDER = path.join(ROOT, "fixtures/sample");

type App = Awaited<ReturnType<typeof open>>;

/** The commit a loose or packed ref names. */
export async function refCommit(common: string, ref: string): Promise<string> {
  try {
    return (await fs.readFile(path.join(common, ref), "utf8")).trim();
  } catch {
    // Git's maintenance packs loose refs into packed-refs.
    const packed = await fs.readFile(path.join(common, "packed-refs"), "utf8");
    for (const line of packed.split("\n")) {
      if (line === "" || line.startsWith("#") || line.startsWith("^")) continue;
      const [commit, name] = line.trim().split(/\s+/);
      if (name === ref) return commit;
    }
    throw new Error(`cannot find ${ref}`);
  }
}

/** The folder's annotation scope, read from the worktree's `.git` file and refs (no native module in a test file on the host). */
async function worktreeScope(folder: string): Promise<Scope> {
  const dot = path.join(ROOT, ".git");
  const isDirectory = (await fs.stat(dot)).isDirectory();
  const pointer = isDirectory ? dot : (await fs.readFile(dot, "utf8")).trim().replace(/^gitdir:\s*/, "");
  const gitDir = path.resolve(ROOT, pointer);
  const common = await fs
    .readFile(path.join(gitDir, "commondir"), "utf8")
    .then((text) => path.resolve(gitDir, text.trim()))
    .catch(() => gitDir);
  const head = (await fs.readFile(path.join(gitDir, "HEAD"), "utf8")).trim();
  // A verifier may check the tree out detached; the app keeps one set per commit then.
  if (!head.startsWith("ref:")) {
    return {
      state: "ok",
      message: "",
      kind: "repo",
      repo: common,
      folder,
      root: ROOT,
      branch: null,
      detached: true,
      commit: head,
      short: head.slice(0, 8),
    };
  }
  const ref = head.replace(/^ref:\s*/, "");
  const commit = await refCommit(common, ref);
  return {
    state: "ok",
    message: "",
    kind: "repo",
    repo: common,
    folder,
    root: ROOT,
    branch: ref.replace(/^refs\/heads\//, ""),
    detached: false,
    commit,
    short: commit.slice(0, 8),
  };
}

test("a packed ref names its commit, after Git's maintenance", async () => {
  const common = path.join(WORK, `packed-refs-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  await fs.mkdir(common, { recursive: true });
  const commit = "0123456789abcdef0123456789abcdef01234567";
  await fs.writeFile(
    path.join(common, "packed-refs"),
    `# pack-refs with: peeled fully-peeled sorted\n${commit} refs/heads/main\n^fedcba9876543210fedcba9876543210fedcba98\n`,
  );
  expect(await refCommit(common, "refs/heads/main")).toBe(commit);
  // A loose ref that exists is still the first answer.
  await fs.mkdir(path.join(common, "refs/heads"), { recursive: true });
  await fs.writeFile(path.join(common, "refs/heads/main"), "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\n");
  expect(await refCommit(common, "refs/heads/main")).toBe("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
  await removeCopy(common);
});

/** The test's store and settings, away from the worktree. */
async function prepare(name: string, scheme: "light" | "dark"): Promise<string> {
  const data = path.join(WORK, `sidebar-shot-${name}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, "data");
  await fs.mkdir(data, { recursive: true });
  await fs.writeFile(
    path.join(data, "settings.json"),
    JSON.stringify({ themeLight: "paper", themeDark: "night", appearance: scheme, fileIcons: "comonad" }, null, 2) + "\n",
  );
  const text = await fs.readFile(path.join(FOLDER, "README.md"), "utf8");
  const note = createAnnotation({
    id: "sidebar-shot-note",
    path: "README.md",
    text,
    range: { start: { line: 0, column: 0 }, end: { line: 0, column: 7 } },
    content: { kind: "comment", text: "A note that the agent should read." },
  });
  await saveAnnotations(`${data}/annotations`, await worktreeScope(FOLDER), [note]);
  return data;
}

/** The sidebar width is set by dragging its edge, as the user does. */
async function setWidth(app: App, width: number): Promise<void> {
  const now = app.layout("id:sidebar-pane")!.width;
  // The sidebar grows with a leftward drag, as the resize handle says.
  await app.drag("id:sidebar-resize", { x: now - width });
  await app.waitUntil(() => Math.abs(app.layout("id:sidebar-pane")!.width - width) < 2);
}

for (const scheme of ["light", "dark"] as const) {
  for (const width of [220, 480] as const) {
    test(`on screen: annotations at ${width} points in ${scheme}`, async () => {
      const data = await prepare(`${scheme}-${width}`, scheme);
      let app: App;
      try {
        app = await open("../App.tsx", {
          platform: "macos",
          width: 1200,
          height: 820,
          colorScheme: scheme,
          host: { params: { folder: FOLDER, storeDir: `${data}/annotations` } },
        });
      } catch (e) {
        if ((e as { code?: string }).code === "ERR_NSH_TEST_UNSUPPORTED") {
          await removeCopy(path.dirname(data));
          return;
        }
        throw e;
      }
      try {
        await app.waitFor("id:file-tree");
        await app.press("id:toggle-annotations");
        await app.waitFor("id:annotations-panel");
        await app.waitUntil(() => app.texts().includes("1 pending"), { timeout: 5000 });
        await setWidth(app, width);
        await app.wait(600);
        try {
          await app.screenshot(`${ROOT}/${SHOTS}/annotations-${width === 220 ? "min" : "wide"}-${scheme}.png`);
        } catch {
          // A headless run has no pixels; the real host writes the file.
        }
        expect(app.shows("id:sidebar-close")).toBe(true);
      } finally {
        app.dispose();
        await removeCopy(path.dirname(data));
      }
    }, 120_000);
  }
}
