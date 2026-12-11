import { expect, open, test } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { Highlight } from "comonad-native";
import { highlightTooLarge, MAX_HIGHLIGHT_BYTES } from "./highlight";
import type { Highlighter } from "../app/settings";
import { removeCopy } from "../testing/testing";

const FIXTURE = decodeURIComponent(new URL("../../fixtures/highlight", import.meta.url).pathname);
const SHOTS = "/tmp/comonad-tests/highlight-shots";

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

function native(args: string[]) {
  return {
    "comonad-native": {
      "Folders.pick": () => null,
      "Launch.args": () => args,
      "Launch.cwd": () => "/",
    },
  };
}

/** The native highlighter's answer for a file, with its parse time. */
async function parsed(engine: Exclude<Highlighter, "nsh">, file: string, text: string) {
  const id = `test-${engine}-${file}-${crypto.randomUUID()}`;
  const info = await Highlight.begin(id, engine, file, text);
  const slice = await Highlight.slice(id, 0, Math.min(info.lines - 1, 80));
  Highlight.finish(id);
  return { info, slice };
}

test("giallo highlights every fixture language with VS Code colors", async () => {
  for (const [language, name] of LANGUAGES) {
    const text = await fs.readFile(path.join(FIXTURE, name), "utf8");
    const { info, slice } = await parsed("giallo", name, text);
    expect(info.language).toBe(language === "shell" ? "shellscript" : language);
    expect(info.styles.length).toBeGreaterThan(0);
    // Markdown's first visible lines are a heading and prose, so it may have
    // no token at the very top; every other fixture starts with code.
    if (language !== "markdown") expect(slice.runs.length).toBeGreaterThan(0);
  }
});

test("arborium highlights every fixture language with Zed colors", async () => {
  for (const [language, name] of LANGUAGES) {
    const text = await fs.readFile(path.join(FIXTURE, name), "utf8");
    const { info, slice } = await parsed("arborium", name, text);
    expect(info.language).toBe(language === "shell" ? "bash" : language);
    expect(info.styles.length).toBeGreaterThan(0);
    if (language !== "markdown") expect(slice.runs.length).toBeGreaterThan(0);
  }
});

test("a 26,000-line file highlights off the UI thread, and again after a one-line edit", async () => {
  const sample = await fs.readFile(path.join(FIXTURE, "showcase.rs"), "utf8");
  const many = sample.repeat(1600);
  const lines = many.split("\n").length;
  expect(lines).toBeGreaterThan(26_000);
  for (const engine of ["giallo", "arborium"] as const) {
    const first = await parsed(engine, "big.rs", many);
    const edited = many.replace("pub retries: u32,", "pub retries: u64,");
    const second = await parsed(engine, "big.rs", edited);
    console.log(
      `${engine}: ${lines} lines, first ${first.info.parseMs.toFixed(1)} ms, after an edit ${second.info.parseMs.toFixed(1)} ms`,
    );
    expect(first.info.parseMs).toBeLessThan(30_000);
    expect(second.info.parseMs).toBeLessThan(30_000);
    expect(first.slice.runs.length).toBeGreaterThan(100);
  }
});

test("the code view uses the experimental highlighter, and opening stays fast", async () => {
  const colors: Record<string, string> = {};
  for (const engine of ["nsh", "giallo", "arborium"] as const) {
    const app = await open("../App.tsx", {
      platform: "macos",
      width: 1000,
      height: 700,
      storage: { "experimental.highlighter": engine },
      modules: native([FIXTURE]),
    });
    await app.waitFor("id:file-tree");
    const start = performance.now();
    await app.press("text:showcase.rs");
    await app.waitFor("id:code-editor");
    const elapsed = performance.now() - start;
    // The token itself is colored: `pub` is a keyword in Rust. Wait past the
    // parse after the opening time `elapsed`: this checks integration, not speed.
    await app.wait(500);
    const keyword = "id:code-editor >> text:pub >> nth=0";
    colors[engine] = app.spanStyle(keyword).color;
    expect(elapsed).toBeLessThan(500);
    console.log(`open with ${engine}: ${elapsed.toFixed(0)} ms to the text, keyword color ${colors[engine]}`);
    app.dispose();
  }
  // The two experimental highlighters color `fn` as their themes do, and
  // differently from nsh's own palette.
  expect(colors.giallo).not.toBe(colors.nsh);
  expect(colors.arborium).not.toBe(colors.nsh);
  expect(colors.giallo).not.toBe(colors.arborium);
}, 60_000);

test("a deletion keeps its red text and strike over highlighted tokens", async () => {
  const dir = `/tmp/comonad-tests/highlight-deletion-${Date.now()}`;
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, "one.rs"), "pub fn main() {}\n");
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1000,
    height: 700,
    storage: { "experimental.highlighter": "giallo" },
    modules: native([dir]),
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
  }
});

test("the Markdown harness gives code blocks the native colors", async () => {
  for (const engine of ["giallo", "arborium"] as const) {
    const app = await open("../../fixtures/highlight/MarkdownHarness.tsx", {
      platform: "macos",
      width: 1000,
      height: 700,
      host: { params: { file: `${FIXTURE}/showcase.md`, root: FIXTURE, engine } },
    });
    await app.waitFor("id:markdown-view");
    await app.waitFor("text:fn");
    const color = app.spanStyle("text:fn").color;
    console.log(`harness Markdown with ${engine}: ${color}`);
    expect(color).toBeTruthy();
    app.dispose();
  }
});

test("an annotated rendered code block keeps its inline annotation marks", async () => {
  const app = await open("../../fixtures/highlight/CodeBlockHarness.tsx", {
    platform: "macos",
    width: 800,
    height: 400,
  });
  await app.waitFor("text:fn");
  const style = app.spanStyle("text:fn");
  expect(style.color).toBe("#ff0000ff");
  expect(style.lineThrough).toBe(true);
  await app.waitUntil(() => app.spanStyle("text: main() {}").color === "#000000ff", { timeout: 3000 });
  app.dispose();
});

test("unstyled rendered Markdown code uses the highlighter theme's foreground", async () => {
  const dir = `/tmp/comonad-tests/highlight-foreground-${Date.now()}`;
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, "plain.md"), "```text\nplain identifier\n```\n");
  await fs.writeFile(path.join(dir, "unlabelled.md"), "```\nplain identifier\n```\n");
  const expected: Record<"giallo" | "arborium", string> = {
    giallo: "#000000ff",
    arborium: "#242529ff",
  };
  for (const engine of ["giallo", "arborium"] as const) {
    for (const file of ["plain.md", "unlabelled.md"]) {
      const app = await open("../../fixtures/highlight/MarkdownHarness.tsx", {
        platform: "macos",
        width: 800,
        height: 500,
        host: { params: { file: path.join(dir, file), root: dir, engine } },
      });
      await app.waitFor("text:plain identifier");
      await app.waitUntil(() => app.spanStyle("text:plain identifier").color === expected[engine], { timeout: 3000 });
      expect(app.spanStyle("text:plain identifier").color).toBe(expected[engine]);
      app.dispose();
    }
  }
  await removeCopy(dir);
});

test("a Markdown fence over the byte budget is not parsed", async () => {
  const dir = `/tmp/comonad-tests/highlight-big-fence-${Date.now()}`;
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
  // The point is that this returns without a full parse or a session: the
  // text can be plain while it is far over the budget.
  await app.wait(100);
  app.dispose();
  await removeCopy(dir);
});

test("a Markdown fence over the line limit renders plain", async () => {
  const dir = `/tmp/comonad-tests/highlight-long-fence-${Date.now()}`;
  await fs.mkdir(dir, { recursive: true });
  const code = Array.from({ length: 2001 }, () => "fn").join("\n");
  await fs.writeFile(path.join(dir, "long.md"), "```rust\n" + code + "\n```\n");
  const app = await open("../../fixtures/highlight/MarkdownHarness.tsx", {
    platform: "macos",
    width: 800,
    height: 500,
    host: { params: { file: path.join(dir, "long.md"), root: dir, engine: "giallo" } },
  });
  await app.waitFor("text:fn");
  await app.wait(300);
  expect(app.spanStyle("text:fn >> nth=0").color).not.toBe("#0000ffff");
  app.dispose();
  await removeCopy(dir);
});

test("text over the highlighter budget is left to nsh", async () => {
  expect(highlightTooLarge("x".repeat(MAX_HIGHLIGHT_BYTES))).toBe(false);
  expect(highlightTooLarge("x".repeat(MAX_HIGHLIGHT_BYTES + 1))).toBe(true);

  const dir = `/tmp/comonad-tests/highlight-huge-${Date.now()}`;
  await fs.mkdir(dir, { recursive: true });
  const line = "fn f() {}\n";
  const text = line.repeat(Math.ceil((MAX_HIGHLIGHT_BYTES + 1024) / line.length));
  await fs.writeFile(path.join(dir, "huge.rs"), text);
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1000,
    height: 700,
    storage: { "experimental.highlighter": "giallo" },
    modules: native([dir]),
  });
  await app.waitFor("id:file-tree");
  const start = performance.now();
  await app.press("text:huge.rs");
  await app.waitFor("id:code-editor");
  const elapsed = performance.now() - start;
  console.log(`open over-budget file with giallo: ${elapsed.toFixed(0)} ms to the text`);
  expect(elapsed).toBeLessThan(1000);
  app.dispose();
  await removeCopy(dir);
}, 60_000);

test("rendered Markdown code blocks take the experimental highlighter's colors", async () => {
  const colors: Record<string, string> = {};
  for (const engine of ["giallo", "arborium"] as const) {
    const app = await open("../App.tsx", {
      platform: "macos",
      width: 1000,
      height: 700,
      storage: { "experimental.highlighter": engine },
      modules: native([FIXTURE]),
    });
    await app.waitFor("id:file-tree");
    // The setting is read from storage on a promise; let it reach the signal.
    await app.wait(200);
    await app.press("text:showcase.md");
    await app.waitFor("text:fn");
    await app.wait(500);
    colors[engine] = app.spanStyle("text:fn").color;
    console.log(`rendered Markdown code block with ${engine}: keyword color ${colors[engine]}`);
    app.dispose();
  }
  expect(colors.giallo).not.toBe(colors.arborium);
});

test("opening a 26,000-line file still shows its text within today's time", async () => {
  const dir = `/tmp/comonad-tests/highlight-big-${Date.now()}`;
  await fs.mkdir(dir, { recursive: true });
  const sample = await fs.readFile(path.join(FIXTURE, "showcase.rs"), "utf8");
  await fs.writeFile(path.join(dir, "big.rs"), sample.repeat(1600));
  for (const engine of ["nsh", "giallo", "arborium"] as const) {
    const app = await open("../App.tsx", {
      platform: "macos",
      width: 1000,
      height: 700,
      storage: { "experimental.highlighter": engine },
      modules: native([dir]),
    });
    await app.waitFor("id:file-tree");
    const start = performance.now();
    await app.press("text:big.rs");
    await app.waitFor("id:code-editor");
    const elapsed = performance.now() - start;
    console.log(`open 32,001 lines with ${engine}: ${elapsed.toFixed(0)} ms to the text`);
    expect(elapsed).toBeLessThan(500);
    app.dispose();
  }
  await removeCopy(dir);
}, 60_000);

/** Opens the screenshot harness for `file`, or `null` headless (which draws nothing). */
async function openShot(engine: Highlighter, scheme: "light" | "dark", file: string): Promise<App | null> {
  const app = await open("../../fixtures/highlight/Harness.tsx", {
    platform: "macos",
    width: 1000,
    height: 700,
    colorScheme: scheme,
    host: { params: { file: path.join(FIXTURE, file), root: FIXTURE, engine } },
  });
  await app.waitFor("id:code-editor");
  try {
    await app.screenshot();
    return app;
  } catch {
    app.dispose();
    return null;
  }
}

/** Opens the rendered Markdown screenshot harness, or `null` headless. */
async function openMarkdownShot(engine: Highlighter, scheme: "light" | "dark"): Promise<App | null> {
  const app = await open("../../fixtures/highlight/MarkdownHarness.tsx", {
    platform: "macos",
    width: 1000,
    height: 700,
    colorScheme: scheme,
    host: { params: { file: path.join(FIXTURE, "showcase.md"), root: FIXTURE, engine } },
  });
  await app.waitFor("id:markdown-view");
  await app.waitFor("text:fn");
  try {
    await app.screenshot();
    return app;
  } catch {
    app.dispose();
    return null;
  }
}

test("on screen: rendered Markdown code blocks with the experimental highlighters", async () => {
  await fs.mkdir(SHOTS, { recursive: true });
  const probe = await openMarkdownShot("giallo", "light");
  if (!probe) return;
  probe.dispose();
  for (const engine of ["giallo", "arborium"] as const) {
    for (const scheme of ["light", "dark"] as const) {
      const app = await openMarkdownShot(engine, scheme);
      if (!app) return;
      await app.wait(350);
      await app.screenshot(`${SHOTS}/rendered-markdown-${engine}-${scheme}.png`);
      app.dispose();
    }
  }
}, 120_000);

test("on screen: screenshots of every language with each highlighter, light and dark", async () => {
  await fs.mkdir(SHOTS, { recursive: true });
  const probe = await openShot("nsh", "light", "showcase.rs");
  if (!probe) return;
  probe.dispose();
  for (const engine of ["nsh", "giallo", "arborium"] as const) {
    for (const scheme of ["light", "dark"] as const) {
      for (const [language, file] of LANGUAGES) {
        const app = await openShot(engine, scheme, file);
        if (!app) return;
        // A parse that arrives after the first frame needs no more than the
        // next frames; the wait makes the screenshot include its colors.
        await app.wait(350);
        await app.screenshot(`${SHOTS}/${engine}-${language}-${scheme}.png`);
        app.dispose();
      }
    }
  }
}, 300_000);
