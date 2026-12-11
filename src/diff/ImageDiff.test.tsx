import { expect, open, test } from "nsh/test";
import { copyFixture, removeCopy } from "../testing/testing";

// Git cannot hand image bytes through its text output in the headless engine,
// so the runner's blob method is stood in for by the native module here; the
// changes and the base's blob id still come through the ordinary Git runner.

const IMAGES = decodeURIComponent(new URL("../../fixtures/images", import.meta.url).pathname);
const STATUS = "status --porcelain=v2 -z --untracked-files=all -- .";
const H = "78981922613b2afb6025042ff6bd878ac1994e85";
const OLD = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

type Answer = { code?: number; stdout?: string; stderr?: string };

function fakeGit(folder: string, answers: Record<string, Answer>) {
  const run = (command: string, args: string[]) => {
    if (command !== "git" || args[0] !== "--no-optional-locks" || args[1] !== "-C" || args[2] !== folder) {
      throw Object.assign(new Error(`unexpected ${command} ${args.join(" ")}`), { code: "ERR_ACCESS_DENIED" });
    }
    const a = answers[args.slice(3).join(" ")] ?? { code: 1, stderr: "fatal: no answer" };
    return { code: a.code ?? 0, stdout: a.stdout ?? "", stderr: a.stderr ?? "" };
  };
  return run;
}

test("a changed image over the guard asks before the new side is decoded", async () => {
  const dir = await copyFixture("image-diff-large", IMAGES);
  const git = fakeGit(dir, {
    "rev-parse --show-prefix": { stdout: "\n" },
    [STATUS]: { stdout: `1 .M N... 100644 100644 100644 ${H} ${H} sample.png\x00` },
    "rev-parse --verify --quiet HEAD:./sample.png": { stdout: `${H}\n` },
  });
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1200,
    height: 700,
    modules: {
      "comonad-native": {
        "Folders.pick": () => null,
        "Launch.args": () => [dir],
        "Launch.cwd": () => "/",
        "Images.gitBlob": () => ({ data: OLD, format: "png", width: 32, height: 32, size: 100 }),
        "Images.metadata": () => ({ format: "png", width: 20_000, height: 6_000, size: 1024, mtimeMs: 1 }),
      },
      process: { run: git },
    },
  });
  await app.waitFor("id:file-tree");
  await app.press("id:toggle-changes");
  await app.waitFor("id:change:sample.png");
  await app.press("id:change:sample.png");
  await app.waitFor("id:image-diff");
  await app.waitFor("id:image-diff-new-open-anyway");
  expect(app.texts()).toContain("This image is large: 1.0 KB.");
  expect(app.shows("id:image-diff-new")).toBe(false);
  await app.press("id:image-diff-new-open-anyway");
  await app.waitFor("id:image-diff-new");
  await removeCopy(dir);
});

test("a base BMP over 100 megapixels is not decoded until Open anyway", async () => {
  const dir = await copyFixture("image-diff-bmp-base", IMAGES);
  const git = fakeGit(dir, {
    "rev-parse --show-prefix": { stdout: "\n" },
    [STATUS]: { stdout: `1 .M N... 100644 100644 100644 ${H} ${H} sample.bmp\x00` },
    "rev-parse --verify --quiet HEAD:./sample.bmp": { stdout: `${H}\n` },
  });
  const calls: boolean[] = [];
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1200,
    height: 700,
    modules: {
      "comonad-native": {
        "Folders.pick": () => null,
        "Launch.args": () => [dir],
        "Launch.cwd": () => "/",
        "Images.gitBlob": (_folder: string, _id: string, allowLarge: boolean) => {
          calls.push(allowLarge);
          return allowLarge
            ? { data: OLD, format: "png", width: 32, height: 32, size: 100 }
            : { data: "", format: "bmp", width: 20_000, height: 6_000, size: 54 };
        },
      },
      process: { run: git },
    },
  });
  await app.waitFor("id:file-tree");
  await app.press("id:toggle-changes");
  await app.waitFor("id:change:sample.bmp");
  await app.press("id:change:sample.bmp");
  await app.waitFor("id:image-diff-old-open-anyway");
  expect(calls).toEqual([false]);
  expect(app.shows("id:image-diff-old")).toBe(false);
  expect(app.texts()).toContain("This image is large: 54 B.");
  await app.press("id:image-diff-old-open-anyway");
  await app.waitFor("id:image-diff-old");
  expect(calls).toContain(true);
  await removeCopy(dir);
});

test("a base image whose size could not be measured still offers Open anyway", async () => {
  const dir = await copyFixture("image-diff-unmeasured-base", IMAGES);
  const git = fakeGit(dir, {
    "rev-parse --show-prefix": { stdout: "\n" },
    [STATUS]: { stdout: `1 .M N... 100644 100644 100644 ${H} ${H} sample.jpg\x00` },
    "rev-parse --verify --quiet HEAD:./sample.jpg": { stdout: `${H}\n` },
  });
  const calls: boolean[] = [];
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1200,
    height: 700,
    modules: {
      "comonad-native": {
        "Folders.pick": () => null,
        "Launch.args": () => [dir],
        "Launch.cwd": () => "/",
        "Images.gitBlob": (_folder: string, _id: string, allowLarge: boolean) => {
          calls.push(allowLarge);
          return allowLarge
            ? { data: OLD, format: "png", width: 32, height: 32, size: 100 }
            : { data: "", format: "jpeg", width: 0, height: 0, size: 70_000 };
        },
      },
      process: { run: git },
    },
  });
  await app.waitFor("id:file-tree");
  await app.press("id:toggle-changes");
  await app.waitFor("id:change:sample.jpg");
  await app.press("id:change:sample.jpg");
  await app.waitFor("id:image-diff-old-open-anyway");
  expect(calls).toEqual([false]);
  expect(app.shows("id:image-diff-old")).toBe(false);
  await app.press("id:image-diff-old-open-anyway");
  await app.waitFor("id:image-diff-old");
  expect(calls).toContain(true);
  await removeCopy(dir);
});

test("a changed image shows the base's picture and the file's side by side with their sizes", async () => {
  const dir = await copyFixture("image-diff", IMAGES);
  const git = fakeGit(dir, {
    "rev-parse --show-prefix": { stdout: "\n" },
    [STATUS]: { stdout: `1 .M N... 100644 100644 100644 ${H} ${H} sample.png\x00` },
    "rev-parse --verify --quiet HEAD:./sample.png": { stdout: `${H}\n` },
  });
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1200,
    height: 700,
    modules: {
      "comonad-native": {
        "Folders.pick": () => null,
        "Launch.args": () => [dir],
        "Launch.cwd": () => "/",
        "Images.gitBlob": (_folder: string, id: string) =>
          id === H ? { data: OLD, format: "png", width: 32, height: 32, size: 100 } : null,
      },
      process: { run: git },
    },
  });
  await app.waitFor("id:file-tree");
  await app.press("id:toggle-changes");
  await app.waitFor("id:change:sample.png");
  await app.press("id:change:sample.png");
  await app.waitFor("id:image-diff");
  await app.waitUntil(() => app.texts().includes("64 × 64 · 3.2 KB · PNG"), { timeout: 2000 });
  expect(app.texts()).toContain("32 × 32 · 100 B · PNG");
  expect(app.shows("id:image-diff-old")).toBe(true);
  expect(app.shows("id:image-diff-new")).toBe(true);
  expect(app.texts()).not.toContain("This file is not text: there is no diff to show.");
  await removeCopy(dir);
});
