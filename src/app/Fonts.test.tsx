import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import {
  copyFixture,
  MARKDOWN_FIXTURE,
  removeCopy,
  WORK,
  open,
  test,
  bestOf,
  expectWithinBudget,
} from "../testing/testing";

// The fonts are stood in for, so the tests do not depend on this machine's.
const INSTALLED = {
  families: ["Georgia", "Menlo", "New York", "SF Mono"],
  monospace: ["Menlo", "SF Mono"],
};

type App = Awaited<ReturnType<typeof open>>;

async function tempData(name: string): Promise<string> {
  const dir = path.join(WORK, `${name}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

function native(folder: string, data: string) {
  return {
    "comonad-native": {
      "Folders.pick": () => null,
      "Launch.args": () => [folder],
      "Launch.cwd": () => "/",
      "Launch.storeDirForTests": () => `${data}/annotations`,
      "Fonts.list": () => INSTALLED,
    },
  };
}

async function start(
  folder: string,
  data: string,
  settings?: Record<string, unknown>,
  modules: Record<string, unknown> = native(folder, data),
): Promise<App> {
  if (settings) await fs.writeFile(`${data}/settings.json`, JSON.stringify(settings, null, 2) + "\n");
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1000,
    height: 800,
    colorScheme: "light",
    modules,
  });
  await app.waitFor("id:file-tree");
  return app;
}

function closeTo(actual: number, expected: number): void {
  expect(Math.abs(actual - expected)).toBeLessThan(0.2);
}

async function savedFonts(data: string): Promise<Record<string, unknown> | null> {
  try {
    return JSON.parse(await fs.readFile(`${data}/settings.json`, "utf8")).fonts ?? null;
  } catch {
    return null;
  }
}

test("the code font reaches the code view and the find bar", async () => {
  const folder = await copyFixture("fonts-code");
  const data = await tempData("fonts-code-data");
  const app = await start(folder, data, {
    fonts: {
      code: { family: "Menlo", size: 15, lineHeight: 24, ligatures: false },
      reading: { family: "System", size: 16, lineHeight: 27, width: "medium" },
      uiSize: 14,
    },
  });
  try {
    await app.press("text:Zeta.toml");
    await app.waitFor("id:code-editor");
    const text = 'text:name = "zeta"';
    await app.waitUntil(() => app.spanStyle(text).fontFamily === "Menlo");
    closeTo(app.spanStyle(text).fontSize, 15);
    closeTo(app.spanStyle(text).lineHeight ?? 0, 24);

    await app.keyboard.press("mod+f");
    await app.waitFor("id:find-bar");
    await app.type("id:find-input", "name");
    await app.waitUntil(() => app.spanStyle("text:Aa").fontFamily === "Menlo");
    closeTo(app.spanStyle("text:Aa").fontSize, 15);
  } finally {
    app.dispose();
    await removeCopy(folder);
  }
});

const STATUS = "status --porcelain=v2 -z --untracked-files=all -- .";
const H = "78981922613b2afb6025042ff6bd878ac1994e85";

const MAIN_BASE = `// A small Rust file.

fn greet(name: &str) -> String {
    format!("Hello, {name}!")
}

fn main() {
    let name = "world";
    println!("{}", greet(name));
    println!("{}", greet("agent"));
}
`;

function diffModules(folder: string, data: string) {
  const answers: Record<string, { code?: number; stdout?: string }> = {
    "rev-parse --show-prefix": { stdout: "\n" },
    [STATUS]: { stdout: `1 .M N... 100644 100644 100644 ${H} ${H} src/main.rs\x00` },
    "rev-parse --verify --quiet HEAD:./src/main.rs": { stdout: "aaa1\n" },
    "cat-file -s aaa1": { stdout: `${new TextEncoder().encode(MAIN_BASE).length}\n` },
    "cat-file blob aaa1": { stdout: MAIN_BASE },
  };
  const run = (command: string, args: string[]) => {
    if (command !== "git" || args[0] !== "--no-optional-locks" || args[1] !== "-C" || args[2] !== folder) {
      throw Object.assign(new Error(`unexpected ${command} ${args.join(" ")}`), { code: "ERR_ACCESS_DENIED" });
    }
    const a = answers[args.slice(3).join(" ")] ?? { code: 1, stdout: "" };
    return { code: a.code ?? 0, stdout: a.stdout ?? "", stderr: "" };
  };
  return {
    "comonad-native": {
      ...(native(folder, data)["comonad-native"] as object),
    },
    process: { run },
  };
}

test("the code font reaches the diff view", async () => {
  const folder = await copyFixture("fonts-diff");
  const data = await tempData("fonts-diff-data");
  const app = await start(
    folder,
    data,
    {
      fonts: {
        code: { family: "Menlo", size: 15, lineHeight: 24, ligatures: false },
        reading: { family: "System", size: 16, lineHeight: 27, width: "medium" },
        uiSize: 14,
      },
    },
    diffModules(folder, data),
  );
  try {
    await app.press("id:toggle-changes");
    await app.waitFor("id:change:src/main.rs");
    await app.press("id:change:src/main.rs");
    await app.waitFor("id:diff-view");
    const line = 'text:    let name = "reader";';
    await app.waitUntil(() => app.spanStyle(line).fontFamily === "Menlo");
    closeTo(app.spanStyle(line).fontSize, 15);
    closeTo(app.spanStyle(line).lineHeight ?? 0, 24);
  } finally {
    app.dispose();
    await removeCopy(folder);
  }
});

test("the reading font reaches rendered Markdown, its code and its column width", async () => {
  const folder = await copyFixture("fonts-reading", MARKDOWN_FIXTURE);
  const data = await tempData("fonts-reading-data");
  const app = await start(folder, data, {
    fonts: {
      code: { family: "Menlo", size: 15, lineHeight: 24, ligatures: false },
      reading: { family: "Georgia", size: 18, lineHeight: 32, width: "narrow" },
      uiSize: 14,
    },
  });
  try {
    await app.press("text:guide.md");
    await app.waitFor("id:markdown-view");
    const prose = "text:A quote, with a reference link.";
    await app.waitUntil(() => app.spanStyle(prose).fontFamily === "Georgia");
    closeTo(app.spanStyle(prose).fontSize, 18);
    closeTo(app.spanStyle(prose).lineHeight ?? 0, 32);

    const code = "text:export function greet(name: string): string {";
    await app.waitUntil(() => app.spanStyle(code).fontFamily === "Menlo");
    closeTo(app.spanStyle(code).fontSize, 15);
    closeTo(app.spanStyle(code).lineHeight ?? 0, 24);

    const column = app.layout("id:markdown-column >> nth=0")!;
    closeTo(column.width, 620);
  } finally {
    app.dispose();
    await removeCopy(folder);
  }
});

test("the UI font size reaches the tree and the palette", async () => {
  const folder = await copyFixture("fonts-ui");
  const data = await tempData("fonts-ui-data");
  const app = await start(folder, data, {
    fonts: {
      code: { family: "", size: 13, lineHeight: 20, ligatures: true },
      reading: { family: "System", size: 16, lineHeight: 27, width: "medium" },
      uiSize: 18,
    },
  });
  try {
    await app.waitUntil(() => app.spanStyle("id:folder-path-foreground").fontSize === 18);
    await app.keyboard.press("mod+shift+p");
    await app.waitFor("id:command-palette");
    await app.type("id:quick-input", "code font");
    await app.waitFor("id:command:font.codeSize");
    closeTo(app.spanStyle("text:Code font size").fontSize, 18);
  } finally {
    app.dispose();
    await removeCopy(folder);
  }
});

test("Settings changes the fonts live and keeps them in settings.json", async () => {
  const folder = await copyFixture("fonts-settings");
  const data = await tempData("fonts-settings-data");
  const app = await start(folder, data);
  try {
    await app.press("text:Zeta.toml");
    await app.waitFor("id:code-editor");
    await app.keyboard.press("mod+,");
    await app.waitFor("id:settings-view");
    await app.press("id:settings-part:fonts");
    await app.waitFor("id:settings-code-font:open");

    await app.press("id:settings-code-font:open");
    await app.waitFor("id:settings-font-picker");
    await app.type("id:settings-font-picker:search", "Menlo");
    await app.waitFor("id:settings-font-picker:choose:Menlo");
    await app.press("id:settings-font-picker:choose:Menlo");
    await app.press("id:settings-code-size:up");
    await app.press("id:settings-code-size:up");
    await app.press("id:settings-code-line-height:up");
    await app.press("id:settings-code-line-height:up");
    await app.press("id:settings-code-ligatures");
    await app.press("id:settings-reading-font:open");
    await app.waitFor("id:settings-font-picker");
    await app.type("id:settings-font-picker:search", "Georgia");
    await app.waitFor("id:settings-font-picker:choose:Georgia");
    await app.press("id:settings-font-picker:choose:Georgia");
    await app.press("id:settings-reading-size:up");
    await app.press("id:settings-reading-size:up");
    await app.press("id:settings-reading-line-height:up");
    await app.press("id:settings-reading-line-height:up");
    await app.press("id:settings-reading-width:narrow");
    await app.press("id:settings-ui-size:up");
    await app.press("id:settings-ui-size:up");

    await app.keyboard.press("escape");
    await app.waitFor("id:settings-view", { state: "gone" });

    const text = 'text:name = "zeta"';
    await app.waitUntil(() => app.spanStyle(text).fontFamily === "Menlo");
    closeTo(app.spanStyle(text).fontSize, 15);
    closeTo(app.spanStyle(text).lineHeight ?? 0, 22);
    await app.waitUntil(() => app.spanStyle("id:folder-path-foreground").fontSize === 16);

    await app.waitUntil(async () => {
      const fonts = await savedFonts(data);
      return (
        (fonts?.code as { family?: string } | undefined)?.family === "Menlo" &&
        (fonts?.reading as { family?: string } | undefined)?.family === "Georgia" &&
        (fonts?.reading as { width?: string } | undefined)?.width === "narrow" &&
        fonts?.uiSize === 16
      );
    });
    const fonts = (await savedFonts(data))!;
    expect(fonts.code).toEqual({ family: "Menlo", size: 15, lineHeight: 22, ligatures: false });
    expect(fonts.reading).toEqual({ family: "Georgia", size: 18, lineHeight: 29, width: "narrow" });
    expect(fonts.uiSize).toBe(16);
  } finally {
    app.dispose();
    await removeCopy(folder);
  }
});

test("rapid font edits end with the newest settings.json", async () => {
  const folder = await copyFixture("fonts-rapid");
  const data = await tempData("fonts-rapid-data");
  const app = await start(folder, data);
  try {
    await app.keyboard.press("mod+,");
    await app.waitFor("id:settings-view");
    await app.press("id:settings-part:fonts");
    await app.waitFor("id:settings-code-font:open");
    // Each step changes the settings at once: the writes overlap, and only
    // the newest may be the one left in the file.
    await app.press("id:settings-code-font:open");
    await app.type("id:settings-font-picker:search", "JetBrains Mono");
    await app.waitFor("id:settings-font-picker:custom");
    await app.press("id:settings-font-picker:custom");
    for (let i = 0; i < 10; i++) await app.press("id:settings-code-size:up");

    await app.waitUntil(async () => {
      const fonts = await savedFonts(data);
      const code = fonts?.code as { family?: string; size?: number } | undefined;
      // A family with a space is quoted in the CSS list the setting holds.
      return code?.family === '"JetBrains Mono"' && code.size === 23;
    });
    const fonts = (await savedFonts(data))!;
    expect(fonts.code).toMatchObject({ family: '"JetBrains Mono"', size: 23 });
    // No temporary file is left beside the settings.
    expect((await fs.readdir(data)).filter((name) => name.includes(".tmp"))).toEqual([]);
  } finally {
    app.dispose();
    await removeCopy(folder);
  }
});

test("a missing font falls back to the platform's and says so quietly", async () => {
  const folder = await copyFixture("fonts-missing");
  const data = await tempData("fonts-missing-data");
  const app = await start(folder, data, {
    fonts: {
      code: { family: "Comonad Missing Mono", size: 15, lineHeight: 24, ligatures: false },
      reading: { family: "Comonad Missing Serif", size: 18, lineHeight: 32, width: "medium" },
      uiSize: 14,
    },
  });
  try {
    await app.press("text:Zeta.toml");
    await app.waitFor("id:code-editor");
    await app.keyboard.press("mod+,");
    await app.waitFor("id:settings-view");
    await app.press("id:settings-part:fonts");
    await app.waitFor("id:settings-code-font-missing");
    await app.waitFor("id:settings-reading-font-missing");
    expect(app.texts().join("\n")).toContain("Comonad Missing Mono is not installed");
    expect(app.texts().join("\n")).toContain("Comonad Missing Serif is not installed");

    // The views themselves name no family: the platform's own faces are used.
    const code = 'text:name = "zeta"';
    await app.waitUntil(() => app.spanStyle(code).fontFamily !== "Comonad Missing Mono");
    await app.keyboard.press("escape");
    await app.waitFor("id:settings-view", { state: "gone" });
    await app.press("text:README.md");
    await app.waitFor("id:markdown-view");
    const prose = "text:A fixture folder for the tests.";
    await app.waitUntil(() => app.spanStyle(prose).fontFamily !== "Comonad Missing Serif");
  } finally {
    app.dispose();
    await removeCopy(folder);
  }
});

test("free-text fallback lists and quoted families are not treated as missing", async () => {
  const folder = await copyFixture("fonts-fallbacks");
  const data = await tempData("fonts-fallbacks-data");
  const codeFamily = "'Comonad Missing Mono', Menlo";
  const readingFamily = '"Comonad Missing Serif", Georgia';
  const app = await start(folder, data, {
    fonts: {
      code: { family: codeFamily, size: 15, lineHeight: 24, ligatures: false },
      reading: { family: readingFamily, size: 18, lineHeight: 32, width: "medium" },
      uiSize: 14,
    },
  });
  try {
    await app.press("text:Zeta.toml");
    await app.waitFor("id:code-editor");
    const code = 'text:name = "zeta"';
    await app.waitUntil(() => app.spanStyle(code).fontFamily === codeFamily);
    await app.keyboard.press("mod+,");
    await app.waitFor("id:settings-view");
    await app.press("id:settings-part:fonts");
    expect(app.shows("id:settings-code-font-missing")).toBe(false);
    expect(app.shows("id:settings-reading-font-missing")).toBe(false);
    await app.keyboard.press("escape");
    await app.press("text:README.md");
    await app.waitFor("id:markdown-view");
    const prose = "text:A fixture folder for the tests.";
    await app.waitUntil(() => app.spanStyle(prose).fontFamily === readingFamily);
  } finally {
    app.dispose();
    await removeCopy(folder);
  }
});

test("a font change keeps the editor's top line in place", async () => {
  const dir = await copyFixture("fonts-top");
  const data = await tempData("fonts-top-data");
  try {
    const lines = Array.from({ length: 400 }, (_, i) => `line ${i}`);
    await fs.writeFile(`${dir}/long.txt`, lines.join("\n") + "\n");
    const app = await start(dir, data);
    try {
      await app.press("text:long.txt");
      await app.waitFor("id:code-editor");
      await app.scroll("id:code-editor", 2000);
      await app.waitFor("text:line 100");
      await app.wait(100);
      const editor = app.layout("id:code-editor")!;

      await app.keyboard.press("mod+,");
      await app.waitFor("id:settings-view");
      await app.press("id:settings-part:fonts");
      await app.waitFor("id:settings-code-line-height:up");
      await app.press("id:settings-code-line-height:up");
      await app.press("id:settings-code-line-height:up");
      await app.keyboard.press("escape");
      await app.waitFor("id:settings-view", { state: "gone" });
      await app.wait(100);
      expect(app.shows("text:line 100")).toBe(true);
      expect(app.layout("text:line 100")!.y).toBeLessThan(editor.y + 50);
    } finally {
      app.dispose();
    }
  } finally {
    await removeCopy(dir);
  }
});

test("the palette lists the font commands, and they open Settings", async () => {
  const folder = await copyFixture("fonts-palette");
  const data = await tempData("fonts-palette-data");
  const app = await start(folder, data);
  try {
    await app.keyboard.press("mod+shift+p");
    await app.waitFor("id:command-palette");
    expect(app.texts()).toContain("Code font size");
    expect(app.texts()).toContain("Reading font");
    await app.type("id:quick-input", "code font size");
    await app.waitFor("id:command:font.codeSize");
    await app.keyboard.press("enter");
    await app.waitFor("id:settings-view");
  } finally {
    app.dispose();
    await removeCopy(folder);
  }
});

test("a 26,000-line file opens with custom fonts within the budget", async () => {
  const dir = await copyFixture("fonts-speed");
  const data = await tempData("fonts-speed-data");
  try {
    const lines = Array.from(
      { length: 26_000 },
      (_, i) => `    let value_${i} = compute(${i}, "a fairly long line of text to search through");`,
    );
    await fs.writeFile(`${dir}/big.rs`, `fn main() {\n${lines.join("\n")}\n}\n`);
    const launch = () =>
      start(dir, data, {
        fonts: {
          code: { family: "Menlo", size: 15, lineHeight: 24, ligatures: false },
          reading: { family: "Georgia", size: 18, lineHeight: 32, width: "wide" },
          uiSize: 15,
        },
      });
    let app: Awaited<ReturnType<typeof launch>> | undefined;
    try {
      const opened = await bestOf(
        async () => {
          await app!.press("text:big.rs");
          await app!.waitUntil(() => (app!.value("id:code-editor") ?? "").length > 0);
        },
        {
          within: 300,
          reset: async () => {
            app?.dispose();
            app = await launch();
          },
        },
      );
      // The same bound as the zoom test: opening takes 0.1-0.2 s, and three
      // times the upper bound fails.
      expectWithinBudget("big.rs with custom fonts: editor shown after the press", opened.ms, 300);
    } finally {
      app?.dispose();
    }
  } finally {
    await removeCopy(dir);
  }
});
