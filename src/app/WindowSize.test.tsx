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

test("a window opens large enough for the tree, the file and the sidebar", async () => {
  // No width or height: the window takes the size the app gives it.
  const app = await open("../App.tsx", { platform: "macos", modules: native() });
  await app.waitFor("id:app-root");
  const root = app.layout("id:app-root")!;
  expect(root.width).toBe(1200);
  expect(root.height).toBeGreaterThanOrEqual(760);
});
