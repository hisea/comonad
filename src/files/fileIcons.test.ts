import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import {
  type MaterialIconManifest,
  trimMaterialIcons,
} from "./fileIconData";
import {
  fileIcon,
  folderIcon,
  materialIconVersion,
  openFolderIcon,
} from "./fileIcons";
import { materialIconData, materialIconDataHash, materialIconManifestHash } from "./material-icons.generated";
import { materialIconUrls } from "./material-icon-urls.generated";
import { test, bestOf, expectWithinBudget } from "../testing/testing";

// A headless module URL may be `asset:Users/...` without the leading slash the
// pathname needs to be absolute; `path.join` would otherwise read from the
// runner's current directory instead of the repository.
const moduleRoot = decodeURIComponent(new URL("../../", import.meta.url).pathname);
const ROOT = path.isAbsolute(moduleRoot) ? moduleRoot : path.sep + moduleRoot;

test("a file resolves by exact name, then longest extension, then language, then the default", () => {
  expect(fileIcon("package.json")).toBe("nodejs.svg");
  expect(fileIcon(".autorc", { light: true })).toBe("auto_light.svg");
  expect(fileIcon("README.md")).toBe("readme.svg");
  expect(fileIcon("Dockerfile")).toBe("docker.svg");
  expect(fileIcon(".gitignore")).toBe("git.svg");
  expect(fileIcon("CLAUDE.md")).toBe("claude.svg");
  expect(fileIcon("foo.test.ts")).toBe("test-ts.svg");
  expect(fileIcon("foo.ts")).toBe("typescript.svg");
  expect(fileIcon("styles.css")).toBe("css.svg");
  expect(fileIcon("script", { languageId: "typescript" })).toBe("typescript.svg");
  expect(fileIcon("notes.unknown")).toBe("file.svg");
  expect(fileIcon("LICENSE-ish.unknown")).toBe("file.svg");
  expect(fileIcon("Cargo.toml", { light: true })).toBe("toml_light.svg");
  expect(fileIcon("example.toml", { light: true })).toBe("toml_light.svg");
});

test("a folder resolves by name, with the open and light forms", () => {
  expect(folderIcon("src", false)).toBe("folder-src.svg");
  expect(folderIcon("src", true)).toBe("folder-src-open.svg");
  expect(folderIcon("unknown-folder", false)).toBe("folder.svg");
  expect(folderIcon("unknown-folder", true)).toBe("folder-open.svg");
  expect(folderIcon("jinja", false, { light: true })).toBe("folder-jinja_light.svg");
  expect(folderIcon("jinja", true, { light: true })).toBe("folder-jinja-open_light.svg");
  expect(openFolderIcon("folder-gitea-workflows.clone.svg")).toBe("folder-gitea-workflows-open.clone.svg");
  expect(openFolderIcon("folder-jinja_light.svg")).toBe("folder-jinja-open_light.svg");
});

test("the generated tables and the copied SVGs match the pinned package", async () => {
  const rootPackage = JSON.parse(await fs.readFile(path.join(ROOT, "package.json"), "utf8")) as {
    devDependencies?: Record<string, string>;
  };
  expect(rootPackage.devDependencies?.["material-icon-theme"]).toBe("5.40.0");
  expect(materialIconVersion).toBe("5.40.0");

  const dataDigest = crypto
    .createHash("sha256")
    .update(JSON.stringify(materialIconData))
    .update(Object.keys(materialIconUrls).sort().join("\n"))
    .digest("hex");
  expect(materialIconDataHash).toBe(dataDigest);

  const packageRoot = path.join(ROOT, "node_modules/material-icon-theme");
  try {
    await fs.stat(packageRoot);
  } catch {
    // A gate checkout has no `node_modules`: the committed digest still ties
    // the tables to the output `scripts/file-icons.ts` wrote.
    return;
  }
  const packageJson = JSON.parse(await fs.readFile(path.join(packageRoot, "package.json"), "utf8")) as {
    version: string;
  };
  const manifestText = await fs.readFile(path.join(packageRoot, "dist/material-icons.json"), "utf8");
  const manifest = JSON.parse(manifestText) as MaterialIconManifest;
  const expected = trimMaterialIcons(manifest, packageJson.version);
  expect(materialIconVersion).toBe(packageJson.version);
  expect(materialIconManifestHash).toBe(crypto.createHash("sha256").update(manifestText).digest("hex"));
  expect(materialIconData).toEqual(expected.data);
  expect(Object.keys(materialIconUrls).sort()).toEqual([...expected.icons]);
  expect((await fs.readdir(path.join(ROOT, "src/files/icons"))).sort()).toEqual([...expected.icons]);
});

test("10,000 file names resolve within the icon lookup budget", async () => {
  const names: string[] = [];
  const extensions = ["ts", "tsx", "rs", "py", "json", "md", "css", "test.ts", "toml"];
  for (let i = 0; i < 10_000; i++) {
    names.push(`file-${i}.${extensions[i % extensions.length]}`);
  }
  const { ms, result: found } = await bestOf(() => {
    let count = 0;
    for (const name of names) {
      if (materialIconUrls[fileIcon(name)] !== undefined) count++;
    }
    return count;
  }, { within: 100 });
  expect(found).toBe(names.length);
  // A few map reads per row: 10,000 lookups stay well under a frame's worth of work.
  expectWithinBudget(`icon lookup: ${names.length} names`, ms, 100);
});
