import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import notices from "./licenses.json";
import { test } from "../testing/testing";

const ROOT = decodeURIComponent(new URL("../../", import.meta.url).pathname);

interface CargoPackage {
  name: string;
  version: string;
}

/** The third-party packages in the native crate's lock file. */
async function locked(): Promise<CargoPackage[]> {
  const text = await fs.readFile(path.join(ROOT, "ext/comonad-native/Cargo.lock"), "utf8");
  const out: CargoPackage[] = [];
  for (const block of text.split("[[package]]").slice(1)) {
    const name = /name = "([^"]+)"/.exec(block)?.[1];
    const version = /version = "([^"]+)"/.exec(block)?.[1];
    // A block with no source is a crate of this repository's own.
    if (name && version && /^source = /m.test(block)) out.push({ name, version });
  }
  return out;
}

test("every crate the app builds has a third-party notices entry", async () => {
  const entries = new Set(
    notices.components
      .filter((component) => component.kind === "crate")
      .map((component) => `${component.name} ${component.version}`),
  );
  const missing = (await locked())
    .filter((pkg) => !entries.has(`${pkg.name} ${pkg.version}`))
    .map((pkg) => `${pkg.name} ${pkg.version}`);
  expect(missing).toEqual([]);
});

test("every bundled theme, grammar and asset is listed", () => {
  const names = new Set(notices.components.map((component) => component.name));
  for (const name of [
    "giallo",
    "VS Code Dark+ and Light+ themes",
    "textmate-grammars-themes",
    "mermaid",
    "material-icon-theme",
    "Lucide",
  ]) {
    expect([name, names.has(name)]).toEqual([name, true]);
  }
});

test("material-icon-theme is listed at the version the app pins", async () => {
  const pkg = JSON.parse(await fs.readFile(path.join(ROOT, "package.json"), "utf8")) as {
    devDependencies?: Record<string, string>;
  };
  const icons = notices.components.find((component) => component.name === "material-icon-theme");
  expect(icons).toBeTruthy();
  expect(icons!.version).toBe(pkg.devDependencies?.["material-icon-theme"]);
  expect(icons!.kind).toBe("asset");
  expect(icons!.license).toBe("MIT");
});

test("Lucide is listed at the version the app pins, under ISC", async () => {
  const pkg = JSON.parse(await fs.readFile(path.join(ROOT, "package.json"), "utf8")) as {
    devDependencies?: Record<string, string>;
  };
  const lucide = notices.components.find((component) => component.name === "Lucide");
  expect(lucide).toBeTruthy();
  expect(lucide!.version).toBe(pkg.devDependencies?.["lucide-static"]);
  expect(lucide!.kind).toBe("asset");
  expect(lucide!.license).toBe("ISC");
});

test("giallo is stated as unmodified under EUPL-1.2, with its version and source", async () => {
  const giallo = notices.components.find((component) => component.name === "giallo");
  expect(giallo).toBeTruthy();
  expect(giallo!.version).toBe("0.6.0");
  expect(giallo!.license).toBe("EUPL-1.2");
  expect(giallo!.source).toBe("https://github.com/kermanx/giallo");
  const text = giallo!.texts.map((index) => notices.texts[index]?.text ?? "").join("\n");
  expect(text).toContain("EUROPEAN UNION PUBLIC LICENCE");
  const readme = await fs.readFile(path.join(ROOT, "THIRDPARTYNOTICES.md"), "utf8");
  expect(readme).toContain("giallo is used unmodified under EUPL-1.2");
  expect(readme).toContain("**0.6.0**");
  expect(readme).toContain("https://github.com/kermanx/giallo");
});

test("every component points at a license text", () => {
  for (const component of notices.components) {
    expect(component.texts.length).toBeGreaterThan(0);
    for (const index of component.texts) {
      const text = notices.texts[index]?.text ?? "";
      expect([component.name, index, text.length > 0]).toEqual([component.name, index, true]);
    }
  }
});
