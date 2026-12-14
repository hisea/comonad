import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { copyFixture, removeCopy, open, test } from "../testing/testing";

// Annotations made in the diff view. As in Diff.test.tsx, git's answers are
// stood in for (the headless engine cannot start processes), and the files are
// a copy of the fixture folder. A press on a line of the diff selects it.

type Answer = { code?: number; stdout?: string; stderr?: string };

const STATUS = "status --porcelain=v2 -z --untracked-files=all -- .";
const H = "78981922613b2afb6025042ff6bd878ac1994e85";
const modified = (p: string) => `1 .M N... 100644 100644 100644 ${H} ${H} ${p}\x00`;

/** main.rs at HEAD: its first line and the reader's name differ from the fixture's. */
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

function blob(file: string, id: string, text: string): Record<string, Answer> {
  return {
    [`rev-parse --verify --quiet HEAD:./${file}`]: { stdout: `${id}\n` },
    [`cat-file -s ${id}`]: { stdout: `${new TextEncoder().encode(text).length}\n` },
    [`cat-file blob ${id}`]: { stdout: text },
  };
}

type App = Awaited<ReturnType<typeof open>>;

/** The fixture copied, its files changed against HEAD as `status` says, opened. */
async function openRepo(
  name: string,
  status: string,
  answers: Record<string, Answer>,
  prepare?: (dir: string) => Promise<void>,
): Promise<{ app: App; dir: string }> {
  const dir = await copyFixture(name);
  await prepare?.(dir);
  const all: Record<string, Answer> = { "rev-parse --show-prefix": { stdout: "\n" }, [STATUS]: { stdout: status }, ...answers };
  const run = (command: string, args: string[]) => {
    if (command !== "git" || args[0] !== "--no-optional-locks" || args[1] !== "-C" || args[2] !== dir) {
      throw Object.assign(new Error(`unexpected ${command} ${args.join(" ")}`), { code: "ERR_ACCESS_DENIED" });
    }
    const a = all[args.slice(3).join(" ")] ?? { code: 1, stderr: "fatal: no answer" };
    return { code: a.code ?? 0, stdout: a.stdout ?? "", stderr: a.stderr ?? "" };
  };
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1400,
    height: 900,
    modules: {
      "comonad-native": { "Folders.pick": () => null, "Launch.args": () => [dir], "Launch.cwd": () => "/" },
      process: { run },
    },
  });
  await app.waitFor("id:file-tree");
  return { app, dir };
}

/** Writes `text` in the open form and saves it. */
async function write(app: App, text: string): Promise<void> {
  await app.waitFor("id:annotation-form");
  await app.type("id:annotation-input", text);
  await app.press("id:annotation-save");
  await app.waitFor("id:annotation-form", { state: "gone" });
}

function top(app: App, selector: string): number {
  const layout = app.layout(selector);
  if (!layout) throw new Error(`not laid out: ${selector}`);
  return layout.y;
}

test("annotations made in the diff go to the store: the code view, the panel and the export have them, and the file never changes", async () => {
  const { app, dir } = await openRepo("diff-annotate", modified("src/main.rs"), blob("src/main.rs", "aaa1", MAIN_BASE));
  const file = path.join(dir, "src", "main.rs");
  const bytes = await fs.readFile(file);
  const { mtimeMs } = await fs.stat(file);

  await app.press("id:toggle-changes");
  await app.press("id:change:src/main.rs");
  await app.waitUntil(() => app.texts().includes("+2 −2"));
  expect(app.shows("id:selection-actions")).toBe(false);

  // An added line: the three actions.
  await app.press('text:    let name = "reader";');
  await app.waitFor("id:selection-actions");
  expect(app.shows("id:annotate-deletion")).toBe(true);
  await app.press("id:annotate-comment");
  await write(app, "Why reader?");
  await app.waitFor("text:Why reader?");
  // Under its line, in the diff.
  expect(top(app, "text:Why reader?")).toBeGreaterThan(top(app, 'text:    let name = "reader";'));

  // A removed line: only a comment, on the removed code.
  await app.press('text:    let name = "world";');
  await app.waitFor("id:selection-actions");
  expect(app.shows("id:annotate-deletion")).toBe(false);
  expect(app.shows("id:annotate-insertion")).toBe(false);
  await app.press("id:annotate-comment");
  await app.waitFor("text:Comment on removed code");
  await write(app, "Keep world as the default.");
  await app.waitFor("text:Keep world as the default.");
  expect(top(app, "text:Keep world as the default.")).toBeGreaterThan(top(app, 'text:    let name = "world";'));

  // A context line, by its keys: an insertion after it.
  await app.press('text:    println!("{}", greet("agent"));');
  await app.waitFor("id:selection-actions");
  await app.keyboard.press("mod+alt+i");
  await write(app, "    done();");
  await app.waitFor("text:    done();");
  await app.press("id:toggle-annotations");
  await app.waitFor("text:3 pending");
  await app.press("id:toggle-annotations");

  // The code view has them where they belong in the file: the removed code with its quote, before line 8
  // (the comment on line 8 is listed first).
  await app.press("id:toggle-annotations");
  await app.waitFor("id:annotations-panel");
  expect(app.texts()).toContain("Comment on removed code");
  await app.press("id:panel:src/main.rs:8 >> nth=0");
  await app.waitFor("id:code-editor");
  await app.waitFor("id:annotation:8");
  await app.waitFor("id:annotation:7");
  await app.waitFor("id:annotation:10");
  expect(app.texts()).toContain('    let name = "world";');
  expect(app.shows("id:removed:7")).toBe(true);
  expect(app.shows("id:stale-bar")).toBe(false);

  // The export says what was reviewed, and that the comment is on removed code.
  await app.keyboard.press("mod+shift+c");
  await app.waitFor("text:Copied 3 annotations for the agent");
  const copied = app.clipboard() ?? "";
  expect(copied).toContain("Base: the changes against `HEAD`.");
  expect(copied).toContain("### 1. Comment on line 8");
  expect(copied).toContain("### 2. Comment on removed code, after line 7");
  expect(copied).toContain('Removed by the change against `HEAD`:\n\n```rust\n    let name = "world";\n```\n\nKeep world as the default.');
  expect(copied).toContain("Insert after line 10");

  await app.wait(600); // a few polls of the file
  expect(await fs.readFile(file)).toEqual(bytes);
  expect((await fs.stat(file)).mtimeMs).toBe(mtimeMs);
  await removeCopy(dir);
});

test("an annotation above the first line moves the diff gutter with it", async () => {
  const { app, dir } = await openRepo("diff-origin-annotation", modified("src/main.rs"), blob("src/main.rs", "aaa1", MAIN_BASE));
  await app.press("id:toggle-changes");
  await app.press("id:change:src/main.rs");
  await app.waitUntil(() => app.texts().includes("+2 −2"));

  // The first line was replaced: a comment on the removed line grows the block above the new line 0.
  await app.press("id:diff-removed-code:0");
  await app.waitFor("id:selection-actions");
  await app.press("id:annotate-comment");
  await write(app, "First line note");
  await app.waitFor("text:First line note");

  const number = app.layout("id:diff-number:new:0");
  const code = app.layout("text:/^[/][/] A small Rust file for Comonad's tests\\.$/");
  expect(number && code).toBeTruthy();
  expect(Math.abs(number!.y - code!.y)).toBeLessThanOrEqual(1);
  await removeCopy(dir);
});

test("an annotation on unchanged lines collapsed in the diff shows: its lines are expanded", async () => {
  // A change near the end of a long file; the annotation is near its top, far from the change.
  const base = Array.from({ length: 400 }, (_, i) => `line ${i}`);
  const changed = base.map((l, i) => (i === 395 ? `${l} changed` : l));
  const { app, dir } = await openRepo("diff-collapsed", modified("long.txt"), blob("long.txt", "eee1", base.join("\n") + "\n"), (d) =>
    fs.writeFile(path.join(d, "long.txt"), changed.join("\n") + "\n"),
  );
  const file = path.join(dir, "long.txt");
  const bytes = await fs.readFile(file);
  const { mtimeMs } = await fs.stat(file);

  // Made in the code view on line 4.
  await app.press("text:long.txt");
  await app.waitFor("text:line 0");
  await app.press("text:line 0");
  await app.keyboard.press("mod+up");
  for (let i = 0; i < 3; i++) await app.keyboard.press("down");
  await app.keyboard.press("home");
  await app.keyboard.press("shift+end");
  await app.waitFor("id:selection-actions");
  await app.press("id:annotate-comment");
  await write(app, "Far from the change");
  await app.waitFor("id:annotation:4");

  await app.press("id:toggle-changes");
  await app.press("id:change:long.txt");
  await app.waitUntil(() => app.texts().includes("+1 −1"));
  await app.waitFor("text:Far from the change");
  expect(top(app, "text:Far from the change")).toBeGreaterThan(top(app, "text:line 3"));
  expect(top(app, "text:Far from the change")).toBeLessThan(top(app, "text:line 4"));

  expect(await fs.readFile(file)).toEqual(bytes);
  expect((await fs.stat(file)).mtimeMs).toBe(mtimeMs);
  await removeCopy(dir);
});

test("the + beside a hovered line starts a comment on it", async () => {
  const { app, dir } = await openRepo("diff-add", modified("src/main.rs"), blob("src/main.rs", "aaa1", MAIN_BASE));
  await app.press("id:toggle-changes");
  await app.press("id:change:src/main.rs");
  await app.waitUntil(() => app.texts().includes("+2 −2"));
  await app.hover("text:fn greet(name: &str) -> String {");
  await app.waitFor("id:diff-add");
  const button = app.layout("id:diff-add")!;
  const mark = app.layout("id:diff-add:icon")!;
  expect(button.width).toBe(button.height);
  expect(Math.abs(button.x + button.width / 2 - (mark.x + mark.width / 2))).toBeLessThanOrEqual(0.5);
  expect(Math.abs(button.y + button.height / 2 - (mark.y + mark.height / 2))).toBeLessThanOrEqual(0.5);
  await app.press("id:diff-add");
  await write(app, "A borrowed name would do.");
  await app.waitFor("text:A borrowed name would do.");
  expect(top(app, "text:A borrowed name would do.")).toBeGreaterThan(top(app, "text:fn greet(name: &str) -> String {"));
  expect(top(app, "text:A borrowed name would do.")).toBeLessThan(top(app, 'text:    format!("Hello, {name}!")'));
  await app.press("id:toggle-annotations");
  await app.waitFor("text:1 pending");
  await app.press("id:toggle-annotations");
  await removeCopy(dir);
});

test("a comment on removed code keeps the kind chosen for it", async () => {
  const { app, dir } = await openRepo("diff-removed-intent", modified("src/main.rs"), blob("src/main.rs", "aaa1", MAIN_BASE));
  await app.press("id:toggle-changes");
  await app.press("id:change:src/main.rs");
  await app.waitUntil(() => app.texts().includes("+2 −2"));
  await app.press('text:    let name = "world";');
  await app.press("id:annotate-comment");
  await app.waitFor("id:annotation-form");
  await app.press("id:annotation-intent:question");
  await write(app, "Why not world?");
  await app.waitFor("text:Question on removed code");
  await app.keyboard.press("mod+shift+c");
  await app.waitFor("text:Copied 1 annotation for the agent");
  expect(app.clipboard() ?? "").toContain("### 1. Question on removed code, after line 7");
  await removeCopy(dir);
});
