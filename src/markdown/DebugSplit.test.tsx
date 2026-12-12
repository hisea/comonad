import { test } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { open } from "nsh/test";
import { copyFixture, MARKDOWN_FIXTURE, removeCopy, WORK } from "../testing/testing";

test("debug split", async () => {
  const folder = await copyFixture("debug-split", MARKDOWN_FIXTURE);
  const data = path.join(WORK, `debug-split-${Date.now()}`);
  await fs.mkdir(data, { recursive: true });
  await fs.writeFile(`${data}/settings.json`, JSON.stringify({ autoClose: false }));
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1200,
    height: 900,
    colorScheme: "light",
    modules: {
      "comonad-native": {
        "Folders.pick": () => null,
        "Launch.args": () => [folder],
        "Launch.cwd": () => "/",
        "Launch.storeDirForTests": () => `${data}/annotations`,
      },
    },
  });
  await app.waitFor("id:file-tree");
  await app.press("id:file-tree >> text:guide.md");
  await app.waitFor("id:markdown-view");
  console.log("rendered layout", app.layout("id:markdown-view"), app.shows("id:code-editor"));
  await app.press("id:view-split");
  await app.wait(800);
  console.log("split layout md", app.layout("id:markdown-view"));
  console.log("split layout editor", app.layout("id:code-editor"));
  console.log("pressed split", app.accessibility("id:view-split")?.pressed, "source", app.accessibility("id:view-source")?.pressed);
  console.log("texts", app.texts().slice(0, 30));
  await app.keyboard.press("mod+shift+e");
  await app.wait(400);
  await app.keyboard.press("mod+down");
  await app.wait(300);
  await app.type("id:code-editor", "Z");
  await app.wait(800);
  console.log("after typing editor value tail", JSON.stringify(app.value("id:code-editor")?.slice(-40)));
  console.log("preview texts tail", app.texts().slice(-8));
  console.log("has combined", app.shows("id:markdown-view >> text:A quote, with a reference link.Z"));
  console.log("list tree", JSON.stringify(app.accessibility("id:markdown-list")).slice(0, 800));
  console.log("list shows Z", app.shows("id:markdown-list >> text:Z"), "view shows Z", app.shows("text:Z"));
  console.log("md tree", JSON.stringify(app.accessibility("id:markdown-view")).slice(0, 400));
  console.log("block 2", app.shows("id:md-block:2 >> text:A line to change.Z"), JSON.stringify(app.accessibility("id:md-block:2")).slice(0, 300));
  console.log("shows block", app.shows("id:md-block:2"), app.shows("id:md-block:0"), "count Z", app.count("text:Z"), "list", app.shows("id:markdown-list"));
  console.log("list layout", app.layout("id:markdown-list"), "md layout", app.layout("id:markdown-view"));
  await app.press("id:view-source");
  await app.wait(800);
  console.log("source layout md", app.layout("id:markdown-view"), "editor", app.layout("id:code-editor"));
  console.log("pressed split", app.accessibility("id:view-split")?.pressed, "source", app.accessibility("id:view-source")?.pressed);
  app.dispose();
  await removeCopy(folder);
  await removeCopy(data);
});
