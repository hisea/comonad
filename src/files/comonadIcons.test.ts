// Comonad's own icon set: the generated SVGs share a 16 px grid, a thin
// stroke and the folded-corner silhouette; folders carry no letter; every file
// type in the table has an icon, and the default is always there to fall back
// to.

import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import {
  COMONAD_EXTENSIONS,
  COMONAD_FILE_ICONS,
  COMONAD_FILE_NAMES,
  COMONAD_FILE_TYPES,
  COMONAD_FOLDER_ICONS,
  COMONAD_ICONS,
  comonadFileIcon,
  comonadFolderIcon,
  iconColorToken,
} from "./comonadIconData";
import { comonadIconUrls } from "./comonad-icon-urls.generated";
import { test, bestOf, expectWithinBudget } from "../testing/testing";

const ICON_DIR = new URL("./comonad-icons/", import.meta.url).pathname;

test("every icon is a 16 px drawing on one half-point grid with a 1.07 px stroke", async () => {
  for (const icon of COMONAD_ICONS) {
    const svg = await fs.readFile(path.join(ICON_DIR, `${icon.id}.svg`), "utf8");
    const at = `${icon.id}.svg`;
    expect([at, svg.includes('viewBox="0 0 16 16"')]).toEqual([at, true]);
    expect([at, svg.includes('width="16"') && svg.includes('height="16"')]).toEqual([at, true]);
    expect([at, svg.includes('stroke-width="1.07"')]).toEqual([at, true]);
    // Every drawn coordinate is a half point on the 16 point grid.
    const numbers = [...svg.matchAll(/ d="([^"]*)"/g)].flatMap((m) =>
      [...m[1].matchAll(/-?\d+(?:\.\d+)?/g)].map((n) => Number(n[0])),
    );
    for (const n of numbers) {
      expect([`${at} ${n}`, n >= 0 && n <= 16 && Math.abs(n * 2 - Math.round(n * 2)) < 1e-9]).toEqual([
        `${at} ${n}`,
        true,
      ]);
    }
  }
});

test("a folder is one drawing closed and one open, with no letter", async () => {
  const drawings = new Set<string>();
  for (const icon of COMONAD_FOLDER_ICONS) {
    const svg = await fs.readFile(path.join(ICON_DIR, `${icon.id}.svg`), "utf8");
    expect([icon.id, svg.includes("<text")]).toEqual([icon.id, false]);
    drawings.add(svg);
  }
  expect(drawings.size).toBe(2);
});

test("source, docs and test folders take a quiet tint, the others the folder ink", () => {
  const token = (name: string) => iconColorToken(comonadFolderIcon(name).category);
  expect([token("src"), token("docs"), token("test")]).toEqual(["icon-code", "icon-docs", "icon-test"]);
  for (const name of ["unknown", ".git", "node_modules", "assets"]) {
    expect([name, token(name)]).toEqual([name, "icon-folder"]);
  }
});

test("an icon's mark is escaped so the SVG stays valid", async () => {
  const html = await fs.readFile(path.join(ICON_DIR, "html.svg"), "utf8");
  expect(html).toContain("&lt;&gt;");
  expect(html).not.toContain("<></text>");
});

test("every icon has a URL and every file type in the table has an icon", () => {
  expect(Object.keys(comonadIconUrls).sort()).toEqual(COMONAD_ICONS.map((icon) => icon.id).sort());
  expect(COMONAD_FILE_TYPES.length).toBeGreaterThanOrEqual(60);
  for (const type of COMONAD_EXTENSIONS) {
    const icon = comonadFileIcon(`file.${type}`);
    expect([type, icon.id]).not.toEqual([type, "file"]);
  }
  for (const name of COMONAD_FILE_NAMES) {
    const icon = comonadFileIcon(name);
    expect([name, icon.id]).not.toEqual([name, "file"]);
  }
});

test("the resolver uses names, the longest extension, language and the default", () => {
  expect(comonadFileIcon("package.json").id).toBe("npm");
  expect(comonadFileIcon("Cargo.toml").id).toBe("toml");
  expect(comonadFileIcon("README.md").id).toBe("readme");
  expect(comonadFileIcon("foo.test.ts").id).toBe("test");
  expect(comonadFileIcon("foo.spec.rb").id).toBe("test");
  expect(comonadFileIcon("main.rs").id).toBe("rs");
  expect(comonadFileIcon("script", "typescript").id).toBe("ts");
  expect(comonadFileIcon("notes.unknown").id).toBe("file");
  expect(comonadFileIcon("no-extension").id).toBe("file");
});

test("folders have closed, open and named forms", () => {
  expect(comonadFolderIcon("src").id).toBe("folder-src");
  expect(comonadFolderIcon("src", true).id).toBe("folder-src-open");
  expect(comonadFolderIcon("node_modules", true).id).toBe("folder-node-open");
  expect(comonadFolderIcon("unknown").id).toBe("folder");
  expect(comonadFolderIcon("unknown", true).id).toBe("folder-open");
  const ids = new Set(COMONAD_FOLDER_ICONS.map((icon) => icon.id));
  for (const name of ["folder", "folder-src", "folder-docs", "folder-test", "folder-git", "folder-node", "folder-assets"]) {
    expect([name, ids.has(name) && ids.has(`${name}-open`)]).toEqual([name, true]);
  }
});

test("each category takes its own theme token", () => {
  const tokens = new Set(COMONAD_FILE_ICONS.map((icon) => iconColorToken(icon.category)));
  expect([...tokens].sort()).toEqual(
    ["icon-code", "icon-config", "icon-data", "icon-default", "icon-docs", "icon-markup", "icon-media", "icon-test", "icon-build"].sort(),
  );
  expect(iconColorToken("folder")).toBe("icon-folder");
});

test("10,000 file names resolve within the icon lookup budget", async () => {
  const names: string[] = [];
  for (let i = 0; i < 10_000; i += 1) {
    const ext = COMONAD_EXTENSIONS[i % COMONAD_EXTENSIONS.length];
    names.push(`file-${i}.${ext}`);
  }
  const { ms, result: found } = await bestOf(() => {
    let count = 0;
    for (const name of names) {
      if (comonadFileIcon(name).id !== "file") count += 1;
    }
    return count;
  }, { within: 100 });
  expect(found).toBeGreaterThan(9_000);
  // As the Material icon set's lookup test: a few map reads per row, against
  // the icon lookup budget (docs/performance.md, under 100 ms).
  expectWithinBudget("comonad icon lookup: 10000 names", ms, 100);
});
