import { expect, open, test } from "nsh/test";

for (const how of ["saved", "draft", "clean"] as const) {
  for (const close of [false, true]) {
    test(`native ${how} close=${close}`, async () => {
      const app = await open("../App.tsx"); await app.waitFor("text:README.md"); await app.wait(3000);
      await app.press("id:toggle-changes >> nth=0");
      await app.press("id:base-toggle");
      await app.press("id:base:last");
      await app.press("id:change:docs/milestones.md");
      await app.waitFor("id:diff-removed-code:4");
      if (how !== "clean") {
        await app.wait(1000);
        await app.press("id:diff-removed-code:4");
        await app.press("id:annotate-comment");
        await app.waitFor("id:annotation-form");
        await app.type("id:annotation-input", "why?");
        if (how === "saved") {
          await app.press("id:annotation-save");
          await app.waitFor("id:annotation-form", { state: "gone" });
        }
      }
      if (close) {
        await app.window("main").pressClose();
        await app.wait(1000);
        console.log("closed", JSON.stringify(app.window("main").state()));
      }
      await app.quitRequest();
      await app.wait(2000);
      console.log("RESULT", how, close, "quit", app.quit(), JSON.stringify(app.dialogs()));
    });
  }
}
