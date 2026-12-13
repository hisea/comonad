import { expect } from "nsh/test";
import { FIXTURE, open, test, bestOf, expectWithinBudget } from "../testing/testing";

const COUNT = 10_000;

/** A directory entry as the native tree returns it. */
function entries(dir: string) {
  return Array.from({ length: COUNT }, (_, index) => {
    const name = `file-${String(index).padStart(5, "0")}.txt`;
    return { path: `${dir}/${name}`, name, isDirectory: false };
  });
}

/** The tree of `FIXTURE` with 10,000 entries, without reading the disk. */
function bigTree() {
  return {
    "comonad-native": {
      "Folders.pick": () => null,
      "Launch.args": () => [FIXTURE],
      "Launch.cwd": () => "/",
      "Tree.list": (dir: string) => ({ entries: entries(dir), truncated: false }),
      "Tree.refresh": (_id: string, dirs: string[]) => ({
        listings: dirs.map((dir) => ({
          dir,
          entries: dir === FIXTURE ? entries(dir) : [],
          truncated: false,
          missing: false,
          error: "",
          changed: false,
        })),
        recent: [],
        recentChanged: false,
      }),
      "Tree.finish": () => {},
    },
  };
}

test("a folder of 10,000 entries renders and scrolls within today's budget", async () => {
  let app: Awaited<ReturnType<typeof open>> | null = null;
  const shown = await bestOf(
    async () => {
      app = await open("../App.tsx", { platform: "macos", width: 1000, height: 700, modules: bigTree() });
      await app.waitFor("id:file-tree");
      await app.waitFor("text:file-00000.txt");
    },
    { within: 1_500, reset: () => app?.dispose() },
  );
  // Startup, listing, icons and the first rows, at the headless budget.
  expectWithinBudget("tree with 10,000 entries: first rows", shown.ms, 1_500);

  let down = false;
  const scrolled = await bestOf(
    async () => {
      down = true;
      await app!.scroll("id:file-tree", 1_000);
      await app!.waitFor("text:file-00050.txt");
    },
    {
      within: 2_000,
      reset: async () => {
        if (!down) return;
        await app!.scroll("id:file-tree", -1_000);
        await app!.waitFor("text:file-00000.txt");
      },
    },
  );
  // Under two seconds to scroll 1,000 points through 10,000 rows, headless.
  expectWithinBudget("tree with 10,000 entries: scrolled 1,000 points", scrolled.ms, 2_000);
  app!.dispose();
});
