import { expect } from "nsh/test";
import fs from "fs/promises";
import { splitMarkdown } from "../markdown/blocks";
import { SELECT_EVENT } from "../markdown/MarkdownView";
import {
  copyFixture,
  FIXTURE,
  MARKDOWN_FIXTURE,
  removeCopy,
  open,
  test,
  bestOf,
  timed,
  median,
  expectWithinBudget,
  expectStays,
} from "../testing/testing";

// Find in the open file (cmd+F): one bar for the code view and the rendered
// Markdown (the diff's is tested in Diff.test.tsx). Selections in the editor
// are made with the keyboard, in the rendered view sent as the platform
// reports them (see MarkdownAnnotate.test.tsx).

function native(args: string[]) {
  return {
    "comonad-native": {
      "Folders.pick": () => null,
      "Launch.args": () => args,
      "Launch.cwd": () => "/",
    },
  };
}

type App = Awaited<ReturnType<typeof open>>;

async function openFolder(dir: string): Promise<App> {
  const app = await open("../App.tsx", { platform: "macos", width: 1200, height: 800, modules: native([dir]), host: {} });
  await app.waitFor("id:file-tree");
  return app;
}

async function openMain(dir = FIXTURE): Promise<App> {
  const app = await openFolder(dir);
  await app.press("text:src");
  await app.press("text:main.rs");
  await app.waitFor("text:fn main() {");
  return app;
}

async function openMarkdown(name: string, dir = MARKDOWN_FIXTURE): Promise<App> {
  const app = await openFolder(dir);
  await app.press(`text:${name}`);
  await app.waitFor("id:markdown-view");
  return app;
}

/** The find bar's count, "" when it shows none. */
function count(app: App): string {
  return app.texts().find((t) => /^(No matches|Invalid regex|[\d,+]+ matches|\d+ of [\d,+]+)$/.test(t)) ?? "";
}

/** The code editor's text. */
function editor(app: App): string {
  return app.value("id:code-editor") ?? "";
}

async function countIs(app: App, want: string | RegExp): Promise<void> {
  await app.waitUntil(() => (typeof want === "string" ? count(app) === want : want.test(count(app))));
}

async function find(app: App, text: string): Promise<void> {
  await app.keyboard.press("mod+f");
  await app.waitFor("id:find-input");
  await app.clear("id:find-input");
  await app.type("id:find-input", text);
}

test("code view: next and previous by Enter, shift+Enter, cmd+G and cmd+shift+G, around the ends", async () => {
  const app = await openMain();
  await find(app, "greet");
  // As one types, the first match is gone to.
  await countIs(app, "1 of 3");
  await app.submit("id:find-input");
  await countIs(app, "2 of 3");
  await app.keyboard.press("mod+g");
  await countIs(app, "3 of 3");
  await app.keyboard.press("mod+g");
  await countIs(app, "1 of 3");
  await app.keyboard.press("mod+shift+g");
  await countIs(app, "3 of 3");
  await app.keyboard.press("shift+enter");
  await countIs(app, "2 of 3");
  await app.press("id:find-previous");
  await countIs(app, "1 of 3");
  // cmd+shift+G is find's while the bar is open: the Changes panel stayed closed.
  expect(app.shows("id:changes-panel")).toBe(false);
});

test("code view: Match case, Whole word and Regex, by their buttons and keys; an invalid regex is a quiet note", async () => {
  const app = await openMain();
  await find(app, "Greet");
  await countIs(app, /of 3$/);
  await app.press("id:find-case");
  await countIs(app, "No matches");
  expect(String(app.accessibility("id:find-case")?.pressed)).toBe("true");
  await app.keyboard.press("mod+alt+c");
  await countIs(app, /of 3$/);

  await app.clear("id:find-input");
  await app.type("id:find-input", "gree");
  await countIs(app, /of 3$/);
  await app.keyboard.press("mod+alt+w");
  await countIs(app, "No matches");
  await app.press("id:find-word");

  await app.clear("id:find-input");
  await app.type("id:find-input", "gr.et\\(");
  await countIs(app, "No matches");
  await app.press("id:find-regex");
  await countIs(app, /of 3$/);
  // Half a regex: a note, the bar still there.
  await app.type("id:find-input", "[");
  await countIs(app, "Invalid regex");
  expect(app.shows("id:find-bar")).toBe(true);
  await app.keyboard.press("backspace");
  await countIs(app, /of 3$/);
});

test("code view: cmd+F with a selection looks for it, selected; Escape gives the focus back to the editor", async () => {
  const app = await openMain();
  // Line 2, "fn greet(name: &str) -> String {": its first 8 characters selected.
  await app.press("text:fn main() {");
  await app.keyboard.press("mod+up");
  await app.keyboard.press("down");
  await app.keyboard.press("down");
  await app.keyboard.press("home");
  for (let i = 0; i < 8; i++) await app.keyboard.press("shift+right");
  await app.keyboard.press("mod+f");
  await app.waitUntil(() => app.value("id:find-input") === "fn greet");
  await countIs(app, "1 of 1");
  // Its text is selected: typing replaces it.
  await app.type("id:find-input", "main");
  await app.waitUntil(() => app.value("id:find-input") === "main");
  await countIs(app, "1 of 1");

  // While editing, Escape closes the bar and typing goes to the editor again, over the match it selected.
  await app.keyboard.press("escape");
  await app.waitFor("id:find-bar", { state: "gone" });
  await app.keyboard.press("mod+shift+e");
  await app.waitFor("label:Stop editing");
  await app.keyboard.press("mod+f");
  await app.waitFor("id:find-bar");
  expect(app.value("id:find-input")).toBe("main");
  await countIs(app, "1 of 1");
  await app.keyboard.press("escape");
  await app.waitFor("id:find-bar", { state: "gone" });
  await app.keyboard.press("x");
  await app.waitUntil(() => (app.value("id:code-editor") ?? "").includes("fn x() {"));
});

test("the query stays with the file while it is open, and the last one is offered in the next file", async () => {
  const app = await openMain();
  await find(app, "greet");
  await countIs(app, "1 of 3");
  await app.keyboard.press("escape");
  await app.waitFor("id:find-bar", { state: "gone" });
  await app.keyboard.press("mod+f");
  await app.waitFor("id:find-bar");
  expect(app.value("id:find-input")).toBe("greet");
  await countIs(app, /of 3$/);

  // Another file: the last query is offered there.
  await app.press("text:Zeta.toml");
  await app.waitUntil(() => app.value("id:code-editor") === 'name = "zeta"\n');
  expect(app.shows("id:find-bar")).toBe(false);
  await app.keyboard.press("mod+f");
  await app.waitFor("id:find-bar");
  expect(app.value("id:find-input")).toBe("greet");
  await countIs(app, "No matches");
  await app.clear("id:find-input");
  await app.type("id:find-input", "zeta");
  await countIs(app, "1 of 1");

  // Back in main.rs: its own query is still there.
  await app.press("text:main.rs");
  await app.waitFor("text:fn main() {");
  await app.keyboard.press("mod+f");
  await app.waitUntil(() => app.value("id:find-input") === "greet");
});

test("rendered Markdown: matches counted block by block, highlighted in their block, the current one stronger", async () => {
  const app = await openMarkdown("guide.md");
  await app.keyboard.press("mod+f");
  await app.press("id:find-regex");
  await app.type("id:find-input", "guide\\.md|5000");
  // Two cells of the table.
  await countIs(app, "1 of 2");
  const first = "id:md-block:26 >> text:guide.md";
  const second = "id:md-block:26 >> text:5000";
  await app.waitUntil(() => !!app.spanStyle(first).backgroundColor);
  const current = app.spanStyle(first).backgroundColor;
  const match = app.spanStyle(second).backgroundColor;
  expect(match).toBeTruthy();
  expect(match).not.toBe(current);
  expect(app.spanStyle("id:md-block:26 >> text:40").backgroundColor ?? null).toBe(null);
  await app.keyboard.press("mod+g");
  await countIs(app, "2 of 2");
  await app.waitUntil(() => app.spanStyle(first).backgroundColor === match);
  expect(app.spanStyle(second).backgroundColor).toBe(current);
  await app.press("id:find-regex");

  // In inline markup and in a code block too.
  await app.clear("id:find-input");
  await app.type("id:find-input", "strong text");
  await countIs(app, "1 of 1");
  await app.waitUntil(() => !!app.spanStyle("id:md-block:7 >> text:strong text").backgroundColor);
  await app.clear("id:find-input");
  await app.type("id:find-input", "greet(name");
  await countIs(app, "1 of 1");
  await app.waitUntil(() => !!app.spanStyle("id:md-block:33 >> text:greet(name").backgroundColor);

  // Escape: the highlights go.
  await app.keyboard.press("escape");
  await app.waitFor("id:find-bar", { state: "gone" });
  await app.waitUntil(() => !app.texts().includes("greet(name"));
});

test("rendered Markdown: a selection is looked for; the query stays as the file switches to its source", async () => {
  const app = await openMarkdown("guide.md");
  const text = "A short guide with emphasis, strong text and inline code.";
  const at = text.indexOf("inline code");
  const source = (await fs.readFile(`${MARKDOWN_FIXTURE}/guide.md`, "utf8")) as string;
  const key = splitMarkdown(source).find((b) => b.startLine === 7)!.key;
  await app.host.send(SELECT_EVENT, { text: "inline code", anchor: { key, offset: at }, focus: { key, offset: at + 11 } });
  await app.keyboard.press("mod+f");
  await app.waitUntil(() => app.value("id:find-input") === "inline code");
  await countIs(app, "1 of 1");

  // The source: the same bar and query, found by the editor.
  await app.keyboard.press("mod+shift+v");
  await app.waitFor("id:code-editor");
  expect(app.value("id:find-input")).toBe("inline code");
  await countIs(app, "1 of 1");
  await app.clear("id:find-input");
  await app.type("id:find-input", "markdown");
  await countIs(app, /of 2$/);
  // And back: rendered, still that query.
  await app.keyboard.press("mod+shift+v");
  await app.waitFor("id:markdown-view");
  await countIs(app, /of 2$/);
});

test("rendered Markdown: a match far down is scrolled into view", async () => {
  const app = await openMarkdown("big.md");
  await app.waitFor("text:A long plan");
  expect(app.shows("text:Section 60: the parser work")).toBe(false);
  await find(app, "Section 60:");
  await countIs(app, "1 of 1");
  await app.waitFor("text:Section 60: the parser work");
  // And back to the top with the next match of another query.
  await app.clear("id:find-input");
  await app.type("id:find-input", "A long plan");
  await countIs(app, "1 of 1");
  await app.waitFor("text:A long plan");
});

test("rendered Markdown: a match in a Mermaid diagram's source reveals its card", async () => {
  const app = await openMarkdown("guide.md");
  await find(app, "A --> B");
  await countIs(app, "1 of 1");
  await app.waitFor("id:diagram:39-found");
  expect(app.accessibility("id:diagram:39")?.selected).toBe(true);
  await app.clear("id:find-input");
  await app.type("id:find-input", "graph");
  await countIs(app, "1 of 1");
  await app.clear("id:find-input");
  await app.type("id:find-input", "nothing like it");
  await countIs(app, "No matches");
  await app.waitFor("id:diagram:39-found", { state: "gone" });
});

test("the find card floats at the top right and the matched line is scrolled clear of it", async () => {
  const dir = await copyFixture("find-card");
  try {
    const lines = Array.from({ length: 120 }, (_, i) => `filler ${i}`);
    lines[0] = "needle first";
    lines[80] = "needle far";
    await fs.writeFile(`${dir}/notes.txt`, lines.join("\n") + "\n");
    const app = await openFolder(dir);
    await app.press("text:notes.txt");
    await app.waitFor("id:code-editor");
    await find(app, "needle");
    await countIs(app, "1 of 2");

    const code = app.layout("id:code-editor")!;
    const card = app.layout("id:find-bar")!;
    // Floating: at the right, not across the view.
    expect(card.width).toBeLessThan(code.width - 100);
    expect(code.x + code.width - (card.x + card.width)).toBeLessThan(20);
    // The match on the first line comes out from under it.
    const below = () => app.layout("id:find-bar")!.y + app.layout("id:find-bar")!.height;
    await app.waitUntil(() => app.layout("text:needle first")!.y >= below());
    expect(app.texts()).not.toContain("Suggest deletion");
    await app.keyboard.press("mod+g");
    await countIs(app, "2 of 2");
    await app.waitUntil(() => app.layout("text:needle far")!.y >= below());
    await app.keyboard.press("mod+g");
    await countIs(app, "1 of 2");
    await app.waitUntil(() => app.layout("text:needle first")!.y >= below());

    // Closed, the room made above the first line goes again.
    await app.keyboard.press("escape");
    await app.waitFor("id:find-bar", { state: "gone" });
    await app.waitUntil(() => app.layout("text:needle first")!.y - code.y < 30);
  } finally {
    await removeCopy(dir);
  }
});

test("the replace row folds away again with its toggle", async () => {
  const dir = await copyFixture("find-fold");
  try {
    await fs.writeFile(`${dir}/notes.txt`, "needle\n");
    const app = await openFolder(dir);
    await app.press("text:notes.txt");
    await app.waitFor("id:code-editor");
    await app.keyboard.press("mod+shift+e");
    await app.waitFor("label:Stop editing");
    await find(app, "needle");
    await app.press("id:find-replace-toggle");
    await app.waitFor("id:find-replace-row");
    expect(app.accessibility("id:find-replace-toggle")?.pressed).toBe("true");
    await app.press("id:find-replace-toggle");
    await app.waitFor("id:find-replace-row", { state: "gone" });
    expect(app.shows("id:find-bar")).toBe(true);
  } finally {
    await removeCopy(dir);
  }
});

test("rendered: a later match stays below the card as it is gone to and as the zoom changes", async () => {
  const dir = await copyFixture("find-rendered-card");
  try {
    const filler = (from: number) => Array.from({ length: 30 }, (_, i) => `filler ${from + i}`).join("\n\n");
    const code = Array.from({ length: 80 }, (_, i) => (i === 40 ? "needle in code" : `line ${i}`));
    const text = [filler(0), "needle deep", filler(30), "```", ...code, "```", filler(60)].join("\n\n");
    // The code's lines are one apart, not two.
    await fs.writeFile(`${dir}/long.md`, text.replace(code.join("\n\n"), code.join("\n")) + "\n");
    const app = await openFolder(dir);
    await app.press("text:long.md");
    await app.waitFor("id:markdown-view");
    await find(app, "needle");
    await countIs(app, "1 of 2");

    const below = () => app.layout("id:find-bar")!.y + app.layout("id:find-bar")!.height;
    const clear = (line: string) => () => {
      const at = app.layout(`text:${line}`);
      return at !== null && at.y >= below();
    };
    const paragraph = clear("needle deep");
    const inCode = clear("needle in code");
    const zoom = async (key: string) => {
      for (let i = 0; i < 6; i++) await app.keyboard.press(key);
    };
    await app.waitUntil(paragraph);
    await app.keyboard.press("mod+g");
    await countIs(app, "2 of 2");
    await app.waitUntil(inCode);
    await zoom("mod+plus");
    await app.waitUntil(inCode);
    await zoom("mod+minus");
    await app.waitUntil(inCode);
    await app.keyboard.press("mod+g");
    await countIs(app, "1 of 2");
    await app.waitUntil(paragraph);
  } finally {
    await removeCopy(dir);
  }
});

/** A rendered view gone to a match on line `line` of a code block; `check` sees where it is. */
async function deepInCode(name: string, line: number, check: (app: App, shown: () => boolean) => Promise<void>): Promise<void> {
  const dir = await copyFixture(name);
  try {
    const filler = (from: number) => Array.from({ length: 30 }, (_, i) => `filler ${from + i}`).join("\n\n");
    const code = Array.from({ length: line + 10 }, (_, i) => (i === line ? "needle in code" : `line ${i}`)).join("\n");
    await fs.writeFile(`${dir}/long.md`, [filler(0), "```", code, "```", filler(30)].join("\n\n") + "\n");
    const app = await openFolder(dir);
    await app.press("text:long.md");
    await app.waitFor("id:markdown-view");
    await find(app, "needle");
    await countIs(app, "1 of 1");
    // In view: under the card's foot and above the view's.
    const shown = () => {
      const at = app.layout("text:needle in code");
      const card = app.layout("id:find-bar");
      const view = app.layout("id:markdown-list");
      if (!at || !card || !view) return false;
      return at.y >= card.y + card.height && at.y + at.height <= view.y + view.height;
    };
    await app.waitUntil(shown);
    await check(app, shown);
  } finally {
    await removeCopy(dir);
  }
}

test("rendered: zooming brings the match back into view, unless the reader scrolled away from it", async () => {
  await deepInCode("find-zoom", 70, async (app, shown) => {
    const zoom = async (key: string) => {
      for (let i = 0; i < 6; i++) await app.keyboard.press(key);
    };
    for (const key of ["mod+minus", "mod+plus", "mod+minus"]) {
      await zoom(key);
      await app.waitUntil(shown);
    }
    await expectStays(shown, { app, what: "the match in view" });

    // Read on past the match: a zoom leaves the reader there.
    await app.scroll("id:markdown-list", 2000);
    await app.waitUntil(() => !shown());
    await expectStays(() => !shown(), { app, what: "the reader's place" });
    await zoom("mod+plus");
    await expectStays(() => !shown(), { app, what: "the reader's place" });
  });
});

test("rendered: a smaller code font does not take the match behind the card", async () => {
  // So far down the block that one point of line height takes the match out of the view.
  await deepInCode("find-code-font", 190, async (app, shown) => {
    await app.keyboard.press("mod+,");
    await app.waitFor("id:settings-view");
    await app.press("id:settings-part:fonts");
    await app.waitFor("id:settings-code-size:down");
    for (let i = 0; i < 4; i++) {
      await app.press("id:settings-code-size:down");
      await app.press("id:settings-code-line-height:down");
    }
    await app.keyboard.press("escape");
    await app.waitFor("id:settings-view", { state: "gone" });
    await app.waitFor("id:find-bar");
    await app.waitUntil(shown);
    await expectStays(shown, { app, what: "the match in view" });
  });
});

test("a 5,000-line file stays responsive while a query is typed, and opens as fast as before", async () => {
  const dir = await copyFixture("find-big");
  try {
    const lines = Array.from({ length: 5000 }, (_, i) => `    let value_${i} = compute(${i}, "a fairly long line of text to search through");`);
    await fs.writeFile(`${dir}/big.rs`, `fn main() {\n${lines.join("\n")}\n}\n`);
    let app!: Awaited<ReturnType<typeof openFolder>>;
    let launched = false;
    const opened = await bestOf(
      async () => {
        await app.press("text:big.rs");
        await app.waitUntil(() => (app.value("id:code-editor") ?? "").length > 0);
      },
      {
        within: 500,
        reset: async () => {
          if (launched) app.dispose();
          app = await openFolder(dir);
          launched = true;
        },
      },
    );
    // About 0.1-0.2 s headless (docs/performance.md); 500 ms still catches a regression.
    expectWithinBudget("big.rs (5,002 lines): editor shown after the press", opened.ms, 500);

    await app.keyboard.press("mod+f");
    await app.waitFor("id:find-input");
    const times: number[] = [];
    for (const ch of "value_4999") {
      const keystroke = await timed(async () => {
        await app.type("id:find-input", ch);
        await app.waitUntil(() => count(app) !== "");
      });
      times.push(keystroke.ms);
    }
    await countIs(app, "1 of 1");
    expectWithinBudget("big.rs: keystroke in the find field (median)", median(times), 500);
  } finally {
    await removeCopy(dir);
  }
});

test("replace: the row opens with mod+alt+F, replaces one and all, and all is one undo step", async () => {
  const dir = await copyFixture("find-replace");
  try {
    const file = `${dir}/notes.txt`;
    await fs.writeFile(file, "alpha beta\nALPHA beta\n");
    const app = await openFolder(dir);
    await app.press("text:notes.txt");
    await app.waitFor("id:code-editor");
    await app.keyboard.press("mod+shift+e");
    await app.waitFor("label:Stop editing");

    await app.keyboard.press("mod+f");
    await app.waitFor("id:find-input");
    await app.type("id:find-input", "alpha");
    await app.keyboard.press("mod+alt+f");
    await app.waitFor("id:replace-input");
    // The row's field has the focus: type its text without pressing it.
    for (const c of "one") await app.keyboard.press(c);
    await app.press("id:replace-preserve-case");
    await app.press("id:replace-all");
    await app.waitUntil(() => editor(app) === "one beta\nONE beta\n");
    expect(await fs.readFile(file, "utf8")).toBe("alpha beta\nALPHA beta\n");

    // The whole replacement is one undo step.
    await app.keyboard.press("escape");
    await app.waitFor("id:find-bar", { state: "gone" });
    await app.keyboard.press("mod+z");
    await app.waitUntil(() => editor(app) === "alpha beta\nALPHA beta\n");

    // Replace one: the match the caret is on (the first).
    await app.keyboard.press("mod+f");
    await app.waitFor("id:find-input");
    await app.keyboard.press("mod+alt+f");
    await app.waitFor("id:replace-input");
    await app.keyboard.press("mod+a");
    for (const c of "two") await app.keyboard.press(c);
    await app.press("id:replace-one");
    await app.waitUntil(() => editor(app) === "two beta\nALPHA beta\n");
  } finally {
    await removeCopy(dir);
  }
});

test("replace: regex groups, whole word and find in selection in the open file", async () => {
  const dir = await copyFixture("find-replace-regex");
  try {
    await fs.writeFile(`${dir}/notes.txt`, "name: ada\nname: grace\nother: ada\n");
    const app = await openFolder(dir);
    await app.press("text:notes.txt");
    await app.waitFor("id:code-editor");
    await app.keyboard.press("mod+shift+e");
    await app.waitFor("label:Stop editing");

    await app.keyboard.press("mod+alt+f");
    await app.waitFor("id:replace-input");
    await app.press("id:find-regex");
    await app.type("id:find-input", "name: (\\w+)");
    await app.type("id:replace-input", "name=$1");
    await app.press("id:replace-all");
    await app.waitUntil(() => editor(app) === "name=ada\nname=grace\nother: ada\n");

    // Find in selection: only the selected line is replaced.
    await app.keyboard.press("escape");
    await app.waitFor("id:find-bar", { state: "gone" });
    await app.keyboard.press("mod+z");
    await app.waitUntil(() => editor(app) === "name: ada\nname: grace\nother: ada\n");
    await app.keyboard.press("mod+down");
    await app.keyboard.press("mod+up");
    await app.keyboard.press("down");
    await app.keyboard.press("shift+home");
    await app.keyboard.press("mod+f");
    await app.waitFor("id:find-input");
    await app.keyboard.press("mod+alt+f");
    await app.waitFor("id:replace-input");
    await app.press("id:replace-in-selection");
    await app.press("id:replace-all");
    await app.waitUntil(() => editor(app) !== "name: ada\nname: grace\nother: ada\n");
    expect(editor(app)).toBe("name: ada\nname=grace\nother: ada\n");
  } finally {
    await removeCopy(dir);
  }
});
test("replace: find in selection keeps a partial selection's columns", async () => {
  const dir = await copyFixture("find-replace-scope");
  try {
    await fs.writeFile(`${dir}/notes.txt`, "one two one\nzero\n");
    const app = await openFolder(dir);
    await app.press("text:notes.txt");
    await app.waitFor("id:code-editor");
    await app.keyboard.press("mod+shift+e");
    await app.waitFor("label:Stop editing");

    // Select only "two" on the first line.
    await app.keyboard.press("home");
    for (let i = 0; i < 4; i++) await app.keyboard.press("right");
    for (let i = 0; i < 3; i++) await app.keyboard.press("shift+right");
    await app.keyboard.press("mod+f");
    await app.waitFor("id:find-input");
    await app.keyboard.press("mod+alt+f");
    await app.waitFor("id:replace-input");
    await app.press("id:replace-in-selection");
    await app.type("id:find-input", "o");
    await app.type("id:replace-input", "0");
    expect(app.value("id:replace-input")).toBe("0");
    await app.press("id:replace-all");
    await app.waitUntil(() => editor(app) === "one tw0 one\nzero\n");
  } finally {
    await removeCopy(dir);
  }
});

test("replace: a caret scopes its whole line for find in selection", async () => {
  const dir = await copyFixture("find-replace-caret");
  try {
    await fs.writeFile(`${dir}/notes.txt`, "one two one\nzero\n");
    const app = await openFolder(dir);
    await app.press("text:notes.txt");
    await app.waitFor("id:code-editor");
    await app.keyboard.press("mod+shift+e");
    await app.waitFor("label:Stop editing");

    // A caret on the first line: find in selection covers that line.
    await app.keyboard.press("home");
    await app.keyboard.press("right");
    await app.keyboard.press("mod+f");
    await app.waitFor("id:find-input");
    await app.keyboard.press("mod+alt+f");
    await app.waitFor("id:replace-input");
    await app.press("id:replace-in-selection");
    await app.type("id:find-input", "o");
    await app.type("id:replace-input", "0");
    await app.press("id:replace-all");
    await app.waitUntil(() => editor(app) === "0ne tw0 0ne\nzero\n");
  } finally {
    await removeCopy(dir);
  }
});

test("replace: find in selection keeps the selection Find opened with, not the hit Find moved to", async () => {
  const dir = await copyFixture("find-replace-opened-scope");
  try {
    const lines = Array.from({ length: 9 }, (_, i) => `needle ${i + 1}`);
    await fs.writeFile(`${dir}/notes.txt`, lines.join("\n") + "\n");
    const app = await openFolder(dir);
    await app.press("text:notes.txt");
    await app.waitFor("id:code-editor");
    await app.keyboard.press("mod+shift+e");
    await app.waitFor("label:Stop editing");

    // An existing query, closed, before the selection is made.
    await app.keyboard.press("mod+f");
    await app.waitFor("id:find-input");
    await app.type("id:find-input", "needle");
    await app.keyboard.press("escape");
    await app.waitFor("id:find-bar", { state: "gone" });

    // Select lines 3 to 8, then open Find: it keeps this range.
    await app.keyboard.press("home");
    await app.keyboard.press("down");
    await app.keyboard.press("down");
    for (let i = 0; i < 5; i++) await app.keyboard.press("shift+down");
    await app.keyboard.press("shift+end");
    await app.keyboard.press("mod+f");
    await app.waitFor("id:find-input");
    expect(app.value("id:find-input")).toBe("needle");
    await app.keyboard.press("mod+alt+f");
    await app.waitFor("id:replace-input");
    expect(String(app.accessibility("id:replace-in-selection")?.pressed)).toBe("true");
    await app.type("id:replace-input", "thread");
    await app.press("id:replace-all");

    const want = [
      "needle 1",
      "needle 2",
      "thread 3",
      "thread 4",
      "thread 5",
      "thread 6",
      "thread 7",
      "thread 8",
      "needle 9",
    ].join("\n") + "\n";
    await app.waitUntil(() => editor(app) === want);
  } finally {
    await removeCopy(dir);
  }
});
test("replace: refocusing Find or opening the replace row keeps the scope Find captured", async () => {
  const dir = await copyFixture("find-replace-replace-row-scope");
  try {
    const lines = [
      "needle 1",
      "needle 2",
      "needle 3",
      "needle 4",
      "needle 5",
      "plain 6",
      "needle 7",
      "needle 8",
      "needle 9",
    ];
    await fs.writeFile(`${dir}/notes.txt`, lines.join("\n") + "\n");
    const app = await openFolder(dir);
    await app.press("text:notes.txt");
    await app.waitFor("id:code-editor");
    await app.keyboard.press("mod+shift+e");
    await app.waitFor("label:Stop editing");

    // An existing query, closed.
    await app.keyboard.press("mod+f");
    await app.waitFor("id:find-input");
    await app.type("id:find-input", "needle");
    await app.keyboard.press("escape");
    await app.waitFor("id:find-bar", { state: "gone" });

    // The caret is on a line without a match. Cmd+F moves it to line 7; a
    // second Cmd+F only refocuses the field. Neither makes that moved match
    // the scope, and opening the replace row keeps the caret line's scope.
    await app.keyboard.press("home");
    for (let i = 0; i < 5; i++) await app.keyboard.press("down");
    await app.keyboard.press("mod+f");
    await app.waitFor("id:find-input");
    await app.keyboard.press("mod+f");
    await app.waitFor("id:find-input");
    await app.keyboard.press("mod+alt+f");
    await app.waitFor("id:replace-input");
    await app.press("id:replace-in-selection");
    expect(String(app.accessibility("id:replace-in-selection")?.pressed)).toBe("true");
    await app.type("id:replace-input", "thread");
    await app.press("id:replace-all");
    await app.wait(200);
    // The scope is line 6, which has no match: nothing is replaced.
    expect(editor(app)).toBe(lines.join("\n") + "\n");
  } finally {
    await removeCopy(dir);
  }
});
test("replace: a regex can span lines in the open file", async () => {
  const dir = await copyFixture("find-replace-lines");
  try {
    await fs.writeFile(`${dir}/notes.txt`, "foo\nbar\nfoo bar\n");
    const app = await openFolder(dir);
    await app.press("text:notes.txt");
    await app.waitFor("id:code-editor");
    await app.keyboard.press("mod+shift+e");
    await app.waitFor("label:Stop editing");

    await app.keyboard.press("mod+f");
    await app.waitFor("id:find-input");
    await app.type("id:find-input", "foo\\nbar");
    await app.press("id:find-regex");
    await app.keyboard.press("mod+alt+f");
    await app.waitFor("id:replace-input");
    await app.type("id:replace-input", "baz");
    await app.press("id:replace-all");
    await app.waitUntil(() => editor(app) === "baz\nfoo bar\n");
  } finally {
    await removeCopy(dir);
  }
});

test("a read-only view has no replace row, by key or in the bar", async () => {
  const app = await openMain();
  await app.keyboard.press("mod+f");
  await app.waitFor("id:find-input");
  expect(app.shows("id:find-replace-toggle")).toBe(false);
  await app.keyboard.press("mod+alt+f");
  await app.waitFor("id:find-bar");
  expect(app.shows("id:find-replace-row")).toBe(false);
  expect(app.shows("id:replace-preserve-case")).toBe(false);
});

test("rendered: the 5,000-line Markdown file stays responsive while a query is typed", async () => {
  const app = await openMarkdown("big.md");
  await app.waitFor("text:A long plan");
  await app.keyboard.press("mod+f");
  await app.waitFor("id:find-input");
  const times: number[] = [];
  for (const ch of "Section 160") {
    const typed = await timed(async () => {
      await app.type("id:find-input", ch);
      await app.waitUntil(() => count(app) !== "");
    });
    times.push(typed.ms);
  }
  await countIs(app, "1 of 1");
  await app.waitFor("text:Section 160: the parser work");
  // The first keystroke reads every block's text once; the next ones only search.
  console.log(`big.md: keystrokes in the find field ${times.map((t) => t.toFixed(0)).join(", ")} ms`);
  expectWithinBudget("big.md: first keystroke in the find field", times[0], 1500);
  expectWithinBudget("big.md: later keystrokes (median)", median(times.slice(1)), 500);
});
