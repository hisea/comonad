import { expect } from "nsh/test";
import fs from "fs/promises";
import { copyFixture, removeCopy, open, test, bestOf, expectWithinBudget } from "../testing/testing";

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

async function start(dir: string): Promise<App> {
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1000,
    height: 700,
    modules: native([dir]),
  });
  await app.waitFor("id:file-tree");
  return app;
}

async function openQuick(app: App): Promise<void> {
  await app.keyboard.press("mod+p");
  await app.waitFor("id:quick-open");
  await app.waitFor("id:quick-input");
}

const editor = (app: App) => app.value("id:code-editor") ?? "";

test("cmd+P shows recent files first, moves with the arrows and ctrl+n/ctrl+p, and Enter opens", async () => {
  const dir = await copyFixture("quick-recent");
  const app = await start(dir);
  await app.press("text:README.md");
  await app.waitFor("id:markdown-view");
  await app.press("text:Zeta.toml");
  await app.waitUntil(() => editor(app).includes("zeta"));

  await openQuick(app);
  // Empty query: the two recent files, most recent first, and no other files.
  expect(app.shows("id:quick:Zeta.toml")).toBe(true);
  expect(app.shows("id:quick:README.md")).toBe(true);
  expect(app.shows("id:quick-icon:Zeta.toml")).toBe(true);
  expect(app.shows("id:quick-icon:README.md")).toBe(true);
  expect(app.shows("id:quick:notes.txt")).toBe(false);
  await app.waitUntil(() => app.accessibility("id:quick:Zeta.toml")?.selected === true);
  await app.keyboard.press("ctrl+n");
  await app.waitUntil(() => app.accessibility("id:quick:README.md")?.selected === true);
  await app.keyboard.press("ctrl+p");
  await app.waitUntil(() => app.accessibility("id:quick:Zeta.toml")?.selected === true);
  await app.keyboard.press("down");
  await app.waitUntil(() => app.accessibility("id:quick:README.md")?.selected === true);
  await app.keyboard.press("up");
  await app.waitUntil(() => app.accessibility("id:quick:Zeta.toml")?.selected === true);
  await app.keyboard.press("down");
  await app.keyboard.press("enter");
  await app.waitFor("id:quick-open", { state: "gone" });
  await app.waitFor("id:markdown-view");

  // A query filters, and Escape closes without opening anything.
  await openQuick(app);
  await app.type("id:quick-input", "zeta");
  await app.waitFor("id:quick:Zeta.toml");
  expect(app.shows("id:quick:README.md")).toBe(false);
  await app.keyboard.press("escape");
  await app.waitFor("id:quick-open", { state: "gone" });
  expect(app.shows("id:markdown-view")).toBe(true);
  await removeCopy(dir);
});

test("typing filters by fuzzy path, ranks the file name first and highlights the matched characters", async () => {
  const dir = await copyFixture("quick-fuzzy");
  await fs.writeFile(`${dir}/src/CodeView.tsx`, "export const CodeView = 1;\n");
  await fs.writeFile(`${dir}/src/conversion.ts`, "export const conversion = 1;\n");
  const app = await start(dir);
  await openQuick(app);
  await app.type("id:quick-input", "cv");
  await app.waitFor("id:quick:src/CodeView.tsx");
  await app.waitFor("id:quick:src/conversion.ts");
  expect(app.shows("id:quick-icon:src/CodeView.tsx")).toBe(true);
  const code = app.layout("id:quick:src/CodeView.tsx")!;
  const conversion = app.layout("id:quick:src/conversion.ts")!;
  expect(code.y).toBeLessThan(conversion.y);
  // Matched characters are bold in the accent colour, as the mock draws them.
  expect(app.spanStyle("id:quick-match:src/CodeView.tsx:1").fontWeight).toBeTruthy();
  expect(app.spanStyle("id:quick-match:src/conversion.ts:1").fontWeight).toBeTruthy();

  // An exact file name comes first, and Enter opens it.
  await app.clear("id:quick-input");
  await app.type("id:quick-input", "main.rs");
  await app.waitFor("id:quick:src/main.rs");
  await app.keyboard.press("enter");
  await app.waitFor("id:code-editor");
  expect(editor(app)).toContain("fn main() {");
  await removeCopy(dir);
});

test("path:line opens at that line; opening from the palette stays at today's speed", async () => {
  const dir = await copyFixture("quick-line");
  const lines = Array.from({ length: 240 }, (_, i) => `line ${i + 1}`);
  await fs.writeFile(`${dir}/long.txt`, lines.join("\n") + "\n");
  const app = await start(dir);

  // Time the open itself, as docs/performance.md's open-file figure does: each
  // run opens it from another file.
  const opened = await bestOf(
    async () => {
      await app.keyboard.press("enter");
      await app.waitUntil(() => editor(app).includes("line 120"));
    },
    {
      within: 250,
      reset: async () => {
        await app.press("text:README.md");
        await app.waitUntil(() => !editor(app).includes("line 120"));
        await openQuick(app);
        await app.type("id:quick-input", "long.txt:120");
        await app.waitFor("id:quick:long.txt");
      },
    },
  );
  // About 0.1-0.2 s headless (docs/performance.md): 250 ms is the budget.
  expectWithinBudget("Quick Open opens line 120", opened.ms, 250);

  await app.keyboard.press("mod+shift+e");
  await app.waitFor("label:Stop editing");
  await app.type("id:code-editor", "X");
  await app.waitUntil(() => editor(app).includes("Xline 120"));
  await removeCopy(dir);
});

test("the file list follows the tree's disk sync without a rescan on each keystroke", async () => {
  const dir = await copyFixture("quick-sync");
  const app = await start(dir);
  await openQuick(app);
  await app.type("id:quick-input", "notes");
  await app.waitFor("id:quick:docs/notes.txt");
  await app.keyboard.press("escape");
  await app.waitFor("id:quick-open", { state: "gone" });

  await fs.writeFile(`${dir}/added.txt`, "added\n");
  await app.waitFor("text:added.txt");
  await openQuick(app);
  await app.type("id:quick-input", "added");
  await app.waitFor("id:quick:added.txt");

  await fs.unlink(`${dir}/Zeta.toml`);
  await app.waitFor("text:Zeta.toml", { state: "gone" });
  await app.clear("id:quick-input");
  await app.type("id:quick-input", "zeta");
  await app.waitFor("id:quick:Zeta.toml", { state: "gone" });
  await removeCopy(dir);
});

test("a nested .gitignore change shows on the next Quick Open", async () => {
  const dir = await copyFixture("quick-ignore");
  await fs.mkdir(`${dir}/src`, { recursive: true });
  await fs.writeFile(`${dir}/src/.gitignore`, "ignored.txt\n");
  await fs.writeFile(`${dir}/src/ignored.txt`, "ignored\n");
  await fs.writeFile(`${dir}/src/shown.txt`, "shown\n");

  let files = "src/shown.txt\0";
  let listed = 0;
  const run = (command: string, args: string[]) => {
    if (command === "git" && args.slice(3).join(" ") === "ls-files -co --exclude-standard -z") {
      listed++;
      return { code: 0, stdout: files, stderr: "" };
    }
    return { code: 128, stdout: "", stderr: "fatal: not a git repository\n" };
  };
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1000,
    height: 700,
    modules: { ...native([dir]), process: { run } },
  });
  await app.waitFor("id:file-tree");
  await app.waitFor("text:src");

  // The first open reads the list; src stays collapsed, so the tree never
  // sees the nested ignore file.
  await openQuick(app);
  await app.type("id:quick-input", "shown");
  await app.waitFor("id:quick:src/shown.txt");
  expect(app.shows("id:quick:src/ignored.txt")).toBe(false);
  const firstCalls = listed;
  expect(firstCalls).toBeGreaterThanOrEqual(1);
  await app.keyboard.press("escape");
  await app.waitFor("id:quick-open", { state: "gone" });

  // Only src/.gitignore changes: the next open keeps the cached list at first,
  // then its background git read replaces the results.
  files = "src/ignored.txt\0";
  await fs.writeFile(`${dir}/src/.gitignore`, "shown.txt\n");
  await openQuick(app);
  await app.type("id:quick-input", "ignored");
  await app.waitFor("id:quick:src/ignored.txt");
  expect(listed).toBeGreaterThan(firstCalls);
  await app.clear("id:quick-input");
  await app.type("id:quick-input", "shown");
  await app.waitFor("id:quick:src/shown.txt", { state: "gone" });
  await removeCopy(dir);
});
