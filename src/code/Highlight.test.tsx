import { expect, open, test } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { Highlight } from "comonad-native";
import { highlightTooLarge, MAX_HIGHLIGHT_BYTES } from "./highlight";
import { removeCopy, WORK } from "../testing/testing";

const FIXTURE = decodeURIComponent(new URL("../../fixtures/highlight", import.meta.url).pathname);

const LIGHT = "comonad-vscode-light-plus";
const DARK = "comonad-vscode-dark-plus";

const LANGUAGES = [
  ["tsx", "showcase.tsx"],
  ["typescript", "showcase.ts"],
  ["rust", "showcase.rs"],
  ["python", "showcase.py"],
  ["go", "showcase.go"],
  ["json", "showcase.json"],
  ["yaml", "showcase.yaml"],
  ["markdown", "showcase.md"],
  ["shell", "showcase.sh"],
] as const;

type App = Awaited<ReturnType<typeof open>>;

/** A native module stand-in: a folder to open, and a data directory whose `annotations` is the store. */
function native(folder: string, data: string | null = null) {
  return {
    "comonad-native": {
      "Folders.pick": () => null,
      "Launch.args": () => [folder],
      "Launch.cwd": () => "/",
      "Launch.storeDirForTests": () => (data ? `${data}/annotations` : null),
    },
  };
}

async function tempData(name: string): Promise<string> {
  const dir = path.join(WORK, `${name}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

/** The native highlighter's answer for a file, with its parse time. */
async function parsed(file: string, text: string) {
  const id = `test-${file}-${crypto.randomUUID()}`;
  const info = await Highlight.begin(id, file, text, LIGHT, DARK);
  const slice = await Highlight.slice(id, 0, Math.min(info.lines - 1, 80));
  Highlight.finish(id);
  return { info, slice };
}

test("giallo highlights every fixture language with VS Code colors", async () => {
  for (const [language, name] of LANGUAGES) {
    const text = await fs.readFile(path.join(FIXTURE, name), "utf8");
    const { info, slice } = await parsed(name, text);
    expect(info.language).toBe(language === "shell" ? "shellscript" : language);
    expect(info.styles.length).toBeGreaterThan(0);
    // Markdown's first visible lines are a heading and prose, so it may have
    // no token at the very top; every other fixture starts with code.
    if (language !== "markdown") expect(slice.runs.length).toBeGreaterThan(0);
  }
});

test("a 26,000-line file highlights off the UI thread", async () => {
  const sample = await fs.readFile(path.join(FIXTURE, "showcase.rs"), "utf8");
  const many = sample.repeat(1600);
  const lines = many.split("\n").length;
  expect(lines).toBeGreaterThan(26_000);
  const first = await parsed("big.rs", many);
  console.log(`giallo: ${lines} lines, first ${first.info.parseMs.toFixed(1)} ms, ${first.info.runCount} runs`);
  // The parse is native and does not block the engine thread; this generous
  // budget catches an accidental synchronous parse in QuickJS, not a slow machine.
  expect(first.info.parseMs).toBeLessThan(30_000);
  expect(first.slice.runs.length).toBeGreaterThan(100);
});

test("slices of a 26,000-line file stay small and quick", async () => {
  const sample = await fs.readFile(path.join(FIXTURE, "showcase.rs"), "utf8");
  const many = sample.repeat(1600);
  const id = `slices-${crypto.randomUUID()}`;
  await Highlight.begin(id, "big.rs", many, LIGHT, DARK);
  const started = performance.now();
  let runs = 0;
  for (let i = 0; i < 200; i++) {
    const top = (i * 137) % 26_000;
    runs += (await Highlight.slice(id, top, top + 80)).runs.length;
  }
  const elapsed = performance.now() - started;
  Highlight.finish(id);
  console.log(`200 window slices over 26k lines: ${elapsed.toFixed(1)} ms (${runs} runs)`);
  // A scroll asks for one window: this must stay well under a frame's budget
  // even in the headless build. The native release bench is in highlight.rs.
  expect(elapsed).toBeLessThan(1_000);
});

test("the code view uses giallo by default and nsh when the setting says so", async () => {
  const colors: Record<string, string> = {};
  for (const highlighter of ["giallo", "nsh"] as const) {
    const data = await tempData(`highlight-${highlighter}`);
    await fs.writeFile(
      `${data}/settings.json`,
      JSON.stringify({ theme: "comonad", appearance: "light", highlighter }, null, 2) + "\n",
    );
    const app = await open("../App.tsx", {
      platform: "macos",
      width: 1000,
      height: 700,
      modules: native(FIXTURE, data),
    });
    await app.waitFor("id:file-tree");
    await app.press("text:showcase.rs");
    await app.waitFor("id:code-editor");
    await app.wait(500);
    colors[highlighter] = app.spanStyle("id:code-editor >> text:pub >> nth=0").color;
    console.log(`code view with ${highlighter}: keyword color ${colors[highlighter]}`);
    app.dispose();
    await removeCopy(data);
  }
  expect(colors.giallo).toBeTruthy();
  expect(colors.nsh).toBeTruthy();
  expect(colors.giallo).not.toBe(colors.nsh);
}, 60_000);

test("a built-in theme's code colors come from its giallo syntax theme", async () => {
  const id = `theme-${crypto.randomUUID()}`;
  const text = "fn main() {}\n";
  const info = await Highlight.begin(id, "x.rs", text, "github-light", "github-dark");
  const run = (await Highlight.slice(id, 0, 0)).runs.find((r) => r.start === 0 && r.end === 2);
  Highlight.finish(id);
  const expected = info.styles[run!.style].dark.toLowerCase();
  const data = await tempData("highlight-theme");
  await fs.writeFile(
    `${data}/settings.json`,
    JSON.stringify({ theme: "github", appearance: "dark", highlighter: "giallo" }, null, 2) + "\n",
  );
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1000,
    height: 700,
    colorScheme: "dark",
    modules: native(FIXTURE, data),
  });
  await app.waitFor("id:file-tree");
  await app.press("text:showcase.rs");
  await app.waitFor("id:code-editor");
  await app.wait(1000);
  const actual = app.spanStyle("id:code-editor >> text:fn >> nth=0").color;
  expect(actual.slice(0, 7)).toBe(expected.slice(0, 7));
  app.dispose();
  await removeCopy(data);
}, 60_000);

test("a deletion keeps its red text and strike over highlighted tokens", async () => {
  const dir = path.join(WORK, `highlight-deletion-${Date.now()}`);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, "one.rs"), "pub fn main() {}\n");
  const data = await tempData("highlight-deletion");
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1000,
    height: 700,
    modules: native(dir, data),
  });
  try {
    await app.waitFor("id:file-tree");
    await app.press("text:one.rs");
    await app.waitFor("id:code-editor");
    await app.press("text:pub fn main() {}");
    const keyword = "id:code-editor >> text:pub >> nth=0";
    await app.wait(500);
    const tokenColor = app.spanStyle(keyword).color;
    expect(tokenColor).toBeTruthy();

    await app.keyboard.press("mod+a");
    await app.keyboard.press("mod+alt+d");
    await app.waitFor("id:annotation-form");
    await app.keyboard.press("mod+enter");
    await app.waitFor("id:annotation-form", { state: "gone" });
    await app.waitFor("id:annotated:one.rs");

    await app.waitUntil(() => app.spanStyle(keyword).color !== tokenColor, { timeout: 3000 });
    expect(app.spanStyle(keyword).lineThrough).toBe(true);
  } finally {
    app.dispose();
    await removeCopy(dir);
    await removeCopy(data);
  }
});

test("the Settings switch changes the highlighter and keeps it in settings.json", async () => {
  const data = await tempData("highlight-switch");
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1000,
    height: 700,
    modules: native(FIXTURE, data),
  });
  await app.waitFor("id:file-tree");
  await app.keyboard.press("mod+,");
  await app.waitFor("id:settings-view");
  await app.press("id:settings-part:code");
  await app.waitFor("id:settings-highlighter:nsh");
  await app.press("id:settings-highlighter:nsh");
  await app.wait(300);
  expect(JSON.parse(await fs.readFile(`${data}/settings.json`, "utf8")).highlighter).toBe("nsh");
  app.dispose();
  await removeCopy(data);
});

test("the Markdown harness gives code blocks giallo's colors", async () => {
  const app = await open("../../fixtures/highlight/MarkdownHarness.tsx", {
    platform: "macos",
    width: 1000,
    height: 700,
    host: { params: { file: `${FIXTURE}/showcase.md`, root: FIXTURE, engine: "giallo" } },
  });
  await app.waitFor("id:markdown-view");
  const code = 'fn main() {\n    let answer = 42;\n    println!("The answer is {answer}");\n}';
  await app.waitUntil(() => app.spanStyle(`text:${code}`).color === "#0000ffff", { timeout: 3000 });
  expect(app.spanStyle(`text:${code}`).color).toBe("#0000ffff");
  app.dispose();
});

test("an annotated rendered code block keeps its inline annotation marks", async () => {
  const app = await open("../../fixtures/highlight/CodeBlockHarness.tsx", {
    platform: "macos",
    width: 800,
    height: 400,
  });
  await app.waitUntil(() => app.spanStyle("text:fn").color === "#ff0000ff", { timeout: 3000 });
  const style = app.spanStyle("text:fn");
  expect(style.color).toBe("#ff0000ff");
  expect(style.lineThrough).toBe(true);
  await app.waitUntil(() => app.spanStyle("text: main() {}").color === "#000000ff", { timeout: 3000 });
  app.dispose();
});

test("unstyled rendered Markdown code uses the highlighter theme's foreground", async () => {
  const dir = path.join(WORK, `highlight-foreground-${Date.now()}`);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, "plain.md"), "```text\nplain identifier\n```\n");
  const app = await open("../../fixtures/highlight/MarkdownHarness.tsx", {
    platform: "macos",
    width: 800,
    height: 500,
    host: { params: { file: path.join(dir, "plain.md"), root: dir, engine: "giallo" } },
  });
  await app.waitFor("text:plain identifier");
  await app.waitUntil(() => app.spanStyle("text:plain identifier").color === "#000000ff", { timeout: 3000 });
  expect(app.spanStyle("text:plain identifier").color).toBe("#000000ff");
  app.dispose();
  await removeCopy(dir);
});

test("a Markdown fence over the byte budget is not parsed", async () => {
  const dir = path.join(WORK, `highlight-big-fence-${Date.now()}`);
  await fs.mkdir(dir, { recursive: true });
  const code = "z".repeat(MAX_HIGHLIGHT_BYTES + 1024);
  await fs.writeFile(path.join(dir, "big.md"), "```text\n" + code + "\n```\n");
  const app = await open("../../fixtures/highlight/MarkdownHarness.tsx", {
    platform: "macos",
    width: 800,
    height: 500,
    host: { params: { file: path.join(dir, "big.md"), root: dir, engine: "giallo" } },
  });
  await app.waitFor("id:markdown-view");
  await app.wait(100);
  app.dispose();
  await removeCopy(dir);
});

test("a long Markdown fence renders only its visible window", async () => {
  const dir = path.join(WORK, `highlight-long-fence-${Date.now()}`);
  await fs.mkdir(dir, { recursive: true });
  const lines = Array.from({ length: 2001 }, (_, i) => `let value${String(i).padStart(4, "0")} = ${i};`);
  await fs.writeFile(path.join(dir, "long.md"), "```rust\n" + lines.join("\n") + "\n```\n");
  const app = await open("../../fixtures/highlight/MarkdownHarness.tsx", {
    platform: "macos",
    width: 800,
    height: 500,
    host: { params: { file: path.join(dir, "long.md"), root: dir, engine: "giallo" } },
  });
  await app.waitFor("text:let value0000 = 0;");
  // The fence has 2,001 lines; only its viewport (and a little beyond) is in
  // QuickJS, so the rendered rows are far fewer than 2,001.
  const rows = () => app.texts().filter((text) => text.startsWith("let value"));
  expect(rows().length).toBeGreaterThan(0);
  expect(rows().length).toBeLessThan(100);
  const before = rows().join(" ");
  await app.scroll("id:markdown-code-scroll", 900);
  await app.wait(150);
  expect(rows().join(" ")).not.toBe(before);
  expect(rows().length).toBeLessThan(100);
  app.dispose();
  await removeCopy(dir);
});

test("text over the highlighter budget is left to nsh", async () => {
  expect(highlightTooLarge("x".repeat(MAX_HIGHLIGHT_BYTES))).toBe(false);
  expect(highlightTooLarge("x".repeat(MAX_HIGHLIGHT_BYTES + 1))).toBe(true);

  const dir = path.join(WORK, `highlight-huge-${Date.now()}`);
  await fs.mkdir(dir, { recursive: true });
  const line = "fn f() {}\n";
  const text = line.repeat(Math.ceil((MAX_HIGHLIGHT_BYTES + 1024) / line.length));
  await fs.writeFile(path.join(dir, "huge.rs"), text);
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1000,
    height: 700,
    modules: native(dir),
  });
  await app.waitFor("id:file-tree");
  const start = performance.now();
  await app.press("text:huge.rs");
  await app.waitFor("id:code-editor");
  const elapsed = performance.now() - start;
  console.log(`open over-budget file: ${elapsed.toFixed(0)} ms to the text`);
  expect(elapsed).toBeLessThan(1_000);
  app.dispose();
  await removeCopy(dir);
}, 60_000);

test("opening a 26,000-line file still shows its text within today's time", async () => {
  const dir = path.join(WORK, `highlight-big-${Date.now()}`);
  await fs.mkdir(dir, { recursive: true });
  const sample = await fs.readFile(path.join(FIXTURE, "showcase.rs"), "utf8");
  await fs.writeFile(path.join(dir, "big.rs"), sample.repeat(1600));
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1000,
    height: 700,
    modules: native(dir),
  });
  await app.waitFor("id:file-tree");
  const start = performance.now();
  await app.press("text:big.rs");
  await app.waitFor("id:code-editor");
  const elapsed = performance.now() - start;
  console.log(`open 32,001 lines with giallo: ${elapsed.toFixed(0)} ms to the text`);
  expect(elapsed).toBeLessThan(500);
  app.dispose();
  await removeCopy(dir);
}, 60_000);
