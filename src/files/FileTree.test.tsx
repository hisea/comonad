import { expect, open, test } from "nsh/test";
import { FIXTURE } from "../testing/testing";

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
  // A loaded test machine can double a wall-clock measurement: the fastest of
  // three opens is the one that shows the code's own cost.
  let shown = Infinity;
  let app: Awaited<ReturnType<typeof open>> | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    app?.dispose();
    const started = performance.now();
    app = await open("../App.tsx", {
      platform: "macos",
      width: 1000,
      height: 700,
      modules: bigTree(),
    });
    await app.waitFor("id:file-tree");
    await app.waitFor("text:file-00000.txt");
    shown = Math.min(shown, performance.now() - started);
    if (shown < 1_500) break;
  }
  console.log(`tree with 10,000 entries: first rows after ${shown.toFixed(0)} ms (best of 3)`);
  // Startup, listing, icons and the first rows, at the headless budget.
  expect(shown).toBeLessThan(1_500);

  const scrollStarted = performance.now();
  await app!.scroll("id:file-tree", 1_000);
  await app!.waitFor("text:file-00050.txt");
  const scrolled = performance.now() - scrollStarted;
  console.log(`tree with 10,000 entries: scrolled 1,000 points in ${scrolled.toFixed(0)} ms`);
  // Under two seconds to scroll 1,000 points through 10,000 rows, headless.
  expect(scrolled).toBeLessThan(2_000);
  app!.dispose();
});
