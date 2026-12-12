import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { copyFixture, removeCopy, open, test } from "../testing/testing";

// The image fixtures: one small file of each format the viewer shows.
const IMAGES = decodeURIComponent(new URL("../../fixtures/images", import.meta.url).pathname);

function native(args: string[], more: Record<string, unknown> = {}) {
  return {
    "comonad-native": {
      "Folders.pick": () => null,
      "Launch.args": () => args,
      "Launch.cwd": () => "/",
      ...more,
    },
  };
}

async function openImages(dir: string, more: Record<string, unknown> = {}) {
  const app = await open("../App.tsx", { platform: "macos", width: 1000, height: 700, modules: native([dir], more) });
  await app.waitFor("id:file-tree");
  return app;
}

function zoomText(app: Awaited<ReturnType<typeof open>>): string | undefined {
  return app.texts().find((t) => /^(Fit \(\d+%\)|\d+%)$/.test(t));
}

const FORMATS: { file: string; format: string; pixels: string }[] = [
  { file: "sample.png", format: "PNG", pixels: "64 × 64" },
  { file: "sample.jpg", format: "JPEG", pixels: "64 × 64" },
  { file: "sample.gif", format: "GIF", pixels: "64 × 64" },
  { file: "sample.webp", format: "WebP", pixels: "1 × 1" },
  { file: "sample.bmp", format: "BMP", pixels: "64 × 64" },
  { file: "sample.ico", format: "ICO", pixels: "64 × 64" },
  { file: "sample.svg", format: "SVG", pixels: "48 × 24" },
];

test("each image format opens with its pixel size, file size and format in the header", async () => {
  const app = await openImages(IMAGES);
  for (const fixture of FORMATS) {
    await app.press(`text:${fixture.file}`);
    await app.waitFor("id:image-view");
    await app.waitUntil(() => app.texts().includes(fixture.pixels), { timeout: 2000 });
    expect(app.texts()).toContain(fixture.format);
    expect(app.shows("id:image-file-size")).toBe(true);
    expect(app.shows("id:code-editor")).toBe(false);
  }
  await app.press("text:sample.png");
  await app.waitUntil(() => app.texts().includes("3.2 KB"));
  expect(app.texts()).toContain("PNG");
});

test("zoom steps from fit through 100% and back, and 100% is actual pixels", async () => {
  const app = await openImages(IMAGES);
  await app.press("text:sample.png");
  await app.waitFor("id:image-view");
  await app.waitUntil(() => zoomText(app)?.startsWith("Fit") ?? false);
  await app.wait(100);

  // cmd+= steps the picture's zoom, not the app's text.
  await app.keyboard.press("mod+plus");
  await app.waitUntil(() => zoomText(app) === "125%");
  await app.keyboard.press("mod+minus");
  await app.waitUntil(() => zoomText(app) === "100%");
  const box = app.layout("id:image-box");
  expect(box?.width).toBe(64); // 100%: one image pixel per point in the headless run
  await app.keyboard.press("mod+0");
  await app.waitUntil(() => zoomText(app)?.startsWith("Fit") ?? false);
});

test("a replaced image reloads, and a deleted one shows the gone state", async () => {
  const dir = await copyFixture("image-sync", IMAGES);
  const file = path.join(dir, "sample.png");
  const original = await fs.readFile(file);
  const app = await openImages(dir);
  await app.press("text:sample.png");
  await app.waitFor("id:image-view");
  await app.waitUntil(() => app.texts().includes("64 × 64"));

  await fs.writeFile(file, await fs.readFile(path.join(dir, "sample-small.png")));
  await app.waitUntil(() => app.texts().includes("32 × 32"), { timeout: 2000 });
  await app.waitFor("label:Changed on disk: reloaded");

  await fs.unlink(file);
  await app.waitFor("label:Deleted or renamed on disk: this image is gone", { timeout: 2000 });
  await app.waitFor("id:image-gone");
  expect(app.texts()).toContain("Deleted or renamed on disk: this image is gone.");

  await fs.writeFile(file, original);
  await app.waitFor("id:image-gone", { state: "gone", timeout: 2000 });
  await app.waitUntil(() => app.texts().includes("64 × 64"));
  await removeCopy(dir);
});

test("an image over 50 MB shows its size and waits for Open anyway", async () => {
  const big = {
    format: "png",
    width: 100,
    height: 100,
    size: 51 * 1024 * 1024,
    mtimeMs: 1,
  };
  const app = await openImages(IMAGES, { "Images.metadata": () => big });
  await app.press("text:sample.png");
  await app.waitFor("id:image-large");
  expect(app.texts()).toContain("This image is large: 51.0 MB, 100 × 100.");
  expect(app.shows("id:image")).toBe(false);
  await app.press("id:image-open-anyway");
  await app.waitFor("id:image");
});

test("an image over 100 megapixels waits for Open anyway too", async () => {
  const huge = {
    format: "png",
    width: 20_000,
    height: 6_000,
    size: 1024,
    mtimeMs: 1,
  };
  const app = await openImages(IMAGES, { "Images.metadata": () => huge });
  await app.press("text:sample.png");
  await app.waitFor("id:image-large");
  expect(app.texts()).toContain("This image is large: 1.0 KB, 20000 × 6000.");
  await app.press("id:image-open-anyway");
  await app.waitFor("id:image");
});

test("an image whose size cannot be measured asks before it is decoded", async () => {
  const unmeasured = {
    format: "svg",
    width: 0,
    height: 0,
    size: 248,
    mtimeMs: 1,
  };
  const app = await openImages(IMAGES, { "Images.metadata": () => unmeasured });
  await app.press("text:sample.svg");
  await app.waitFor("id:image-large");
  expect(app.texts()).toContain("This image is large: 248 B.");
  expect(app.shows("id:image")).toBe(false);
  await app.press("id:image-open-anyway");
  await app.waitFor("id:image");
});

test("SVG width and height come from the root's exact attribute names", async () => {
  const dir = await copyFixture("image-svg-attributes", IMAGES);
  const dataWidth = path.join(dir, "data-width.svg");
  const strokeWidth = path.join(dir, "stroke-width.svg");
  const commented = path.join(dir, "commented.svg");
  await fs.writeFile(
    dataWidth,
    '<svg xmlns="http://www.w3.org/2000/svg" data-width="1" width="20000" height="6000"></svg>',
  );
  await fs.writeFile(
    strokeWidth,
    '<svg xmlns="http://www.w3.org/2000/svg" stroke-width="1" width="20000" height="6000"></svg>',
  );
  await fs.writeFile(
    commented,
    '<!-- <svg width="1" height="1"> --><svg xmlns="http://www.w3.org/2000/svg" width="20000" height="6000"></svg>',
  );
  const app = await openImages(dir);
  for (const name of ["data-width.svg", "stroke-width.svg", "commented.svg"]) {
    await app.press(`text:${name}`);
    await app.waitFor("id:image-large");
    expect(app.texts()).toContain("20000 × 6000");
    expect(app.shows("id:image")).toBe(false);
    await app.press("id:image-open-anyway");
    await app.waitFor("id:image");
  }
  await removeCopy(dir);
});

test("an SVG can be shown as its source, where it is text like any other file", async () => {
  const app = await openImages(IMAGES);
  await app.press("text:sample.svg");
  await app.waitFor("id:image-view");
  await app.press("id:view-source");
  await app.waitFor("id:code-editor");
  expect(app.value("id:code-editor")).toContain("<svg");
  await app.press("id:view-rendered");
  await app.waitFor("id:image-view");
  expect(app.shows("id:code-editor")).toBe(false);
});
