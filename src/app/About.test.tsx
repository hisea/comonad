import { expect } from "nsh/test";
import { open, test } from "../testing/testing";

function native() {
  return {
    "comonad-native": {
      "Folders.pick": () => null,
      "Launch.args": () => [],
      "Launch.cwd": () => "/",
      "Launch.storeDirForTests": () => null,
    },
  };
}

test("the About part shows the app and opens the third-party licenses", async () => {
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1100,
    height: 800,
    modules: native(),
  });
  await app.waitFor("id:app-root");
  await app.keyboard.press("mod+,");
  await app.waitFor("id:settings-view");
  await app.press("id:settings-part:about");
  await app.waitFor("id:settings-app-version");
  expect(app.texts()).toContain("Comonad");
  expect(app.texts().some((text) => text.includes("Version 0.1.3"))).toBe(true);
  expect(app.texts().some((text) => text.includes("Build 4"))).toBe(true);
  expect(app.shows("id:settings-file-path")).toBe(true);
  expect(app.shows("id:settings-reveal-file")).toBe(true);

  await app.press("id:settings-licenses");
  await app.waitFor("id:licenses-view");
  await app.waitFor("id:license:giallo:0.6.0");
  expect(app.shows("id:license:giallo:0.6.0")).toBe(true);
  expect(app.texts().includes("EUPL-1.2")).toBe(true);
  expect(app.texts().some((text) => text.includes("EUROPEAN UNION PUBLIC LICENCE"))).toBe(true);
  await app.press("id:licenses-close");
  await app.waitFor("id:licenses-view", { state: "gone" });
  app.dispose();
});
