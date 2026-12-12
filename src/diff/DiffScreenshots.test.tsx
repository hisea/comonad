import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { removeCopy, WORK, open, test } from "../testing/testing";

// The real macOS host draws the diff gutter in docs/screenshots/diff/: the
// shape the owner saw in src/search/pathRank.test.ts (an edit at the top, a
// three-line removal replaced by twelve lines, a one-line change and blank
// lines), unified and side by side, at the top and scrolled halfway. A
// headless run draws nothing and returns before taking a picture.

const BASE = Array.from({ length: 240 }, (_, i) => `test("path ${i}", async () => { expect(rank(${i})).toBe(${i}); });`);
const NEXT = [...BASE];
NEXT[0] = 'test("pathRank ranks the top file first", async () => { expect(rank(0)).toBe(0); });';
NEXT.splice(
  10,
  3,
  ...Array.from({ length: 12 }, (_, i) => `test("pathRank replacement ${i}", async () => { expect(rank(${i})).toBe(${i}); });`),
);
NEXT[80] = 'test("pathRank keeps one line changed", async () => { expect(rank(80)).toBe(80); });';
NEXT.splice(150, 0, "", 'test("pathRank keeps a blank line above", async () => { expect(rank(150)).toBe(150); });', "");

const OLD = BASE.join("\n");
const NEW = NEXT.join("\n");
const SHOTS = "docs/screenshots/diff";

type App = Awaited<ReturnType<typeof open>>;

async function openOnScreen(layout: "unified" | "split", name: string): Promise<{ app: App; dir: string } | null> {
  const dir = path.join(WORK, `diff-shot-${name}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  await fs.mkdir(dir, { recursive: true });
  const oldFile = path.join(dir, "pathRank.test.ts");
  const newFile = path.join(dir, "pathRank.new.test.ts");
  await fs.writeFile(oldFile, OLD);
  await fs.writeFile(newFile, NEW);
  const app = await open("../../fixtures/diff/GutterHarness.tsx", {
    platform: "macos",
    width: 1200,
    height: 820,
    colorScheme: "dark",
    host: { params: { old: oldFile, new: newFile, path: "src/search/pathRank.test.ts", layout } },
  });
  try {
    await app.screenshot(); // a headless run has none
  } catch {
    await removeCopy(dir);
    return null;
  }
  await app.waitFor("id:diff-view");
  await app.waitFor("id:diff-number:new:0");
  return { app, dir };
}

for (const layout of ["unified", "split"] as const) {
  test(`on screen: ${layout} diff numbers in the real host, at the top and scrolled halfway`, async () => {
    const opened = await openOnScreen(layout, layout);
    if (!opened) return;
    const { app, dir } = opened;
    await fs.mkdir(SHOTS, { recursive: true });
    await app.wait(400);
    expect(app.shows("id:diff-view")).toBe(true);
    await app.screenshot(`${SHOTS}/${layout}-top.png`);
    await app.scroll(layout === "split" ? "id:diff-editor-old" : "id:diff-editor-new", 400);
    await app.wait(400);
    await app.screenshot(`${SHOTS}/${layout}-half.png`);
    await removeCopy(dir);
  }, 120_000);
}
