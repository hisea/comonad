import { expect } from "nsh/test";
import fs from "fs/promises";
import {
  copyFixture,
  MARKDOWN_FIXTURE,
  removeCopy,
  open,
  test,
  bestOf,
  expectWithinBudget,
} from "../testing/testing";

const FIXTURE = decodeURIComponent(new URL("../../fixtures/sample", import.meta.url).pathname);
const ZETA_LINE = 'text:name = "zeta"';

type App = Awaited<ReturnType<typeof open>>;

function native(args: string[]) {
  return {
    "comonad-native": {
      "Folders.pick": () => null,
      "Launch.args": () => args,
      "Launch.cwd": () => "/",
    },
  };
}

async function openApp(
  folder: string,
  storage?: Record<string, string>,
  platform: "macos" | "windows" = "macos",
  width = 1000,
): Promise<App> {
  const app = await open("../App.tsx", {
    platform,
    width,
    height: 700,
    storage,
    modules: native([folder]),
  });
  await app.waitFor("id:file-tree");
  return app;
}

async function openZeta(app: App): Promise<void> {
  await app.press("text:Zeta.toml");
  await app.waitFor("id:code-editor");
  await app.waitUntil(() => app.spanStyle(ZETA_LINE).fontSize > 0);
}

function closeTo(actual: number, expected: number): void {
  expect(Math.abs(actual - expected)).toBeLessThan(0.2);
}

test("the editor's font follows the steps, the level is shown, and reset returns to 100%", async () => {
  const app = await openApp(FIXTURE);
  await openZeta(app);
  closeTo(app.spanStyle(ZETA_LINE).fontSize, 13);
  closeTo(app.spanStyle(ZETA_LINE).lineHeight ?? 0, 20);

  await app.keyboard.press("mod+plus");
  await app.waitFor("text:110%");
  await app.waitUntil(() => app.spanStyle(ZETA_LINE).fontSize > 13);
  closeTo(app.spanStyle(ZETA_LINE).fontSize, 14.3);
  closeTo(app.spanStyle(ZETA_LINE).lineHeight ?? 0, 22);
  await app.waitUntil(() => app.storage().zoom === "1.1");

  // Command++ is the same key with Shift.
  await app.keyboard.press("mod+shift+plus");
  await app.waitUntil(() => app.spanStyle(ZETA_LINE).fontSize > 14.3);
  closeTo(app.spanStyle(ZETA_LINE).fontSize, 16.3);

  await app.keyboard.press("mod+minus");
  await app.waitUntil(() => app.spanStyle(ZETA_LINE).fontSize < 16.3);
  closeTo(app.spanStyle(ZETA_LINE).fontSize, 14.3);

  await app.keyboard.press("mod+0");
  await app.waitFor("text:100%");
  await app.waitUntil(() => app.spanStyle(ZETA_LINE).fontSize === 13);
  await app.waitUntil(() => app.storage().zoom === "1");

  // The notice goes by itself.
  await app.waitFor("id:zoom-notice", { state: "gone" });
});

test("a reset at 100% is saved too", async () => {
  const app = await openApp(FIXTURE);
  await app.keyboard.press("mod+0");
  // An explicit reset is kept even when the level was already 100%, so a late saved level cannot win.
  await app.waitUntil(() => app.storage().zoom === "1");
});

test("the saved level opens in another folder and at a larger size", async () => {
  const first = await openApp(FIXTURE);
  await openZeta(first);
  await first.keyboard.press("mod+plus");
  await first.keyboard.press("mod+plus");
  await first.waitUntil(() => first.storage().zoom === "1.25");

  const second = await openApp(MARKDOWN_FIXTURE, first.storage());
  await second.press("text:guide.md");
  await second.waitFor("id:markdown-view");
  await second.press("id:view-source");
  await second.waitFor("id:code-editor");
  await second.waitUntil(() => second.spanStyle("text:# Guide").fontSize > 0);
  closeTo(second.spanStyle("text:# Guide").fontSize, 16.3);
  closeTo(second.spanStyle("text:# Guide").lineHeight ?? 0, 25);
});

test("rendered Markdown follows the level, its prose and its line heights too", async () => {
  const app = await openApp(MARKDOWN_FIXTURE);
  await app.press("text:guide.md");
  await app.waitFor("id:markdown-view");
  const prose = "text:A quote, with a reference link.";
  await app.waitUntil(() => app.spanStyle(prose).fontSize > 0);
  closeTo(app.spanStyle(prose).fontSize, 16);
  closeTo(app.spanStyle(prose).lineHeight ?? 0, 27);

  await app.keyboard.press("mod+plus");
  await app.waitFor("text:110%");
  await app.waitUntil(() => app.spanStyle(prose).fontSize > 16);
  closeTo(app.spanStyle(prose).fontSize, 17.6);
  closeTo(app.spanStyle(prose).lineHeight ?? 0, 29.7);
});

test("the reading column width follows the level", async () => {
  // Wide enough that the column's own measure, not the window, sets its width.
  const app = await openApp(MARKDOWN_FIXTURE, undefined, "macos", 1600);
  await app.press("text:guide.md");
  await app.waitFor("id:markdown-view");
  await app.waitUntil(() => app.spanStyle("text:A quote, with a reference link.").fontSize > 0);
  closeTo(app.layout("id:markdown-column >> nth=0")!.width, 760);

  await app.keyboard.press("mod+plus");
  await app.waitFor("text:110%");
  await app.waitUntil(() => app.spanStyle("text:A quote, with a reference link.").fontSize > 16);
  closeTo(app.layout("id:markdown-column >> nth=0")!.width, 836);
});

test("the command palette lists the zoom commands and runs the chosen one", async () => {
  const app = await openApp(FIXTURE);
  await openZeta(app);
  await app.keyboard.press("mod+k");
  await app.waitFor("id:command-palette");
  expect(app.texts()).toContain("Zoom in");
  expect(app.texts()).toContain("Zoom out");
  expect(app.texts()).toContain("Reset zoom");

  await app.type("id:command-palette", "zoom out");
  await app.keyboard.press("enter");
  await app.waitFor("id:command-palette", { state: "gone" });
  await app.waitFor("text:90%");
  await app.waitUntil(() => app.spanStyle(ZETA_LINE).fontSize < 13);
});

test("the editor keeps the same line at the top when zooming", async () => {
  const dir = await copyFixture("zoom-top");
  try {
    const lines = Array.from({ length: 400 }, (_, i) => `line ${i}`);
    await fs.writeFile(`${dir}/long.txt`, lines.join("\n") + "\n");
    const app = await openApp(dir);
    await app.press("text:long.txt");
    await app.waitFor("id:code-editor");
    await app.scroll("id:code-editor", 2000);
    // About line 100 is at the top at 20 points a row.
    await app.waitFor("text:line 100");
    await app.wait(100);
    const editor = app.layout("id:code-editor")!;

    await app.keyboard.press("mod+plus");
    await app.waitFor("text:110%");
    await app.waitUntil(() => app.spanStyle("text:line 100").fontSize > 13);
    await app.wait(100);
    expect(app.shows("text:line 100")).toBe(true);
    expect(app.layout("text:line 100")!.y).toBeLessThan(editor.y + 50);
  } finally {
    await removeCopy(dir);
  }
});

test("opening a large file at 200% stays as fast as before", async () => {
  const dir = await copyFixture("zoom-speed");
  try {
    const lines = Array.from({ length: 5000 }, (_, i) => `    let value_${i} = compute(${i}, "a fairly long line of text to search through");`);
    await fs.writeFile(`${dir}/big.rs`, `fn main() {\n${lines.join("\n")}\n}\n`);
    let app: Awaited<ReturnType<typeof openApp>> | undefined;
    const opened = await bestOf(
      async () => {
        await app!.press("text:big.rs");
        await app!.waitUntil(() => (app!.value("id:code-editor") ?? "").length > 0);
      },
      {
        within: 300,
        reset: async () => {
          app?.dispose();
          app = await openApp(dir, { zoom: "2" });
        },
      },
    );
    // Opening used to take 0.1-0.2 s; slower than three times the upper bound fails.
    expectWithinBudget("big.rs at 200%: editor shown after the press", opened.ms, 300);
  } finally {
    await removeCopy(dir);
  }
});
