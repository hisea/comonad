import { expect, open, test } from "nsh/test";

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

test("third-party licenses open from Settings and from About", async () => {
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1100,
    height: 800,
    modules: native(),
  });
  await app.waitFor("id:app-root");
  await app.keyboard.press("mod+,");
  await app.waitFor("id:settings-view");

  await app.press("id:settings-licenses");
  await app.waitFor("id:licenses-view");
  await app.waitFor("id:license:giallo:0.6.0");
  expect(app.shows("id:license:giallo:0.6.0")).toBe(true);
  expect(app.texts().includes("EUPL-1.2")).toBe(true);
  expect(app.texts().some((text) => text.includes("EUROPEAN UNION PUBLIC LICENCE"))).toBe(true);
  await app.press("id:licenses-close");
  await app.waitFor("id:licenses-view", { state: "gone" });

  await app.press("id:settings-about");
  await app.waitFor("id:about-view");
  expect(app.texts().some((text) => text.includes("Version 0.1.0"))).toBe(true);
  await app.press("id:about-licenses");
  await app.waitFor("id:licenses-view");
  expect(app.shows("id:license:giallo:0.6.0")).toBe(true);
  app.dispose();
});
