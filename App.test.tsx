import { expect, open, test } from "nsh/test";

// The fixture folder, as an absolute path: the folder dialog gives absolute paths.
const FIXTURE = decodeURIComponent(new URL("./fixtures/sample", import.meta.url).pathname);

// Headless runs have no system dialog: the dialog and the command line are stood in for.
function native(picked: string | null, args: string[] = []) {
  return {
    "comonad-native": {
      "Folders.pick": () => picked,
      "Launch.args": () => args,
      "Launch.cwd": () => "/",
    },
  };
}

test("shows the empty state with no folder open", async () => {
  const app = await open("./App.tsx", { platform: "macos", modules: native(null) });
  await app.waitFor("text:No folder open");
  await app.waitFor("id:open-folder");
  expect(app.texts()).toContain("Open Folder");
});

test("opens the folder chosen in the dialog and shows its path", async () => {
  const app = await open("./App.tsx", { platform: "macos", modules: native(FIXTURE) });
  await app.press("Open Folder");
  await app.waitFor("id:folder-path");
  expect(app.texts()).toContain(FIXTURE);
  expect(app.texts()).not.toContain("No folder open");
});

test("stays empty when the dialog is cancelled", async () => {
  const app = await open("./App.tsx", { platform: "macos", modules: native(null) });
  await app.press("Open Folder");
  await app.wait(200);
  expect(app.texts()).toContain("No folder open");
  expect(app.texts()).not.toContain(FIXTURE);
});

test("opens the folder given on the command line", async () => {
  const app = await open("./App.tsx", { platform: "macos", modules: native(null, [FIXTURE]) });
  await app.waitFor("id:folder-path");
  expect(app.texts()).toContain(FIXTURE);
});

test("ignores a command-line argument that is not a folder", async () => {
  const app = await open("./App.tsx", {
    platform: "macos",
    modules: native(null, [`${FIXTURE}/README.md`]),
  });
  await app.wait(200);
  expect(app.texts()).toContain("No folder open");
  expect(app.texts()).not.toContain(`${FIXTURE}/README.md`);
});
