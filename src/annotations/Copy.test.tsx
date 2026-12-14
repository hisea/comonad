import { expect } from "nsh/test";
import fs from "fs/promises";
import { copyFixture, removeCopy, open, test } from "../testing/testing";

// "Copy for agent" and the statuses of annotations, through the UI. As in
// Annotate.test.tsx, selections are made with the keyboard, each test works on
// a copy of the fixture of its own, and the annotations are kept in memory.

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

async function openMain(dir: string): Promise<App> {
  const app = await open("../App.tsx", { platform: "macos", width: 1200, height: 800, modules: native([dir]) });
  await app.waitFor("id:file-tree");
  await app.press("text:src");
  await app.press("text:main.rs");
  await app.waitFor("text:fn main() {");
  return app;
}

/** Selects `line` (0-based) from its first character that is not a space to its end. */
async function selectLine(app: App, line: number): Promise<void> {
  await app.press("text:fn main() {");
  await app.keyboard.press("mod+up");
  for (let i = 0; i < line; i++) await app.keyboard.press("down");
  await app.keyboard.press("home");
  await app.keyboard.press("shift+end");
}

/** Makes an annotation of `kind` ("m": comment, "d": deletion) on `line` (0-based) saying `text`. */
async function annotate(app: App, line: number, key: "m" | "d", text: string): Promise<void> {
  await selectLine(app, line);
  await app.keyboard.press(`mod+alt+${key}`);
  await app.waitFor("id:annotation-form");
  if (text) await app.type("id:annotation-input", text);
  await app.keyboard.press("mod+enter");
  await app.waitFor("id:annotation-form", { state: "gone" });
}

async function openPanel(app: App): Promise<void> {
  await app.press("id:toggle-annotations");
  await app.waitFor("id:annotations-panel");
}

const COPIED = `# Review notes

2 notes on 1 file. Line numbers are 1-based and refer to the files as they were when the notes were made.

## \`src/main.rs\`

### 1. Comment on line 3

\`\`\`rust
fn greet(name: &str) -> String {
\`\`\`

Why a String?

## Notes on code that has changed

The text these notes quote is no longer in their files, so they have no line numbers. Find where they apply now, if anywhere.

### 2. Suggested deletion in \`src/main.rs\`

\`\`\`rust
println!("{}", greet("agent"));
\`\`\`

Delete this text.

Note: agent is gone
`;

test("with nothing pending, Copy for agent is disabled and says why", async () => {
  const dir = await copyFixture("copy-disabled");
  const app = await openMain(dir);
  await openPanel(app);
  expect(app.enabled("id:copy-for-agent")).toBe(false);
  // The button says why in its tooltip, not as a row of squeezed text.
  await app.hover("id:copy-for-agent");
  await app.wait(400);
  expect(app.texts()).toContain("No pending annotations to copy");

  // The shortcut copies nothing, and says so.
  await app.keyboard.press("mod+shift+c");
  await app.waitFor("id:copy-notice");
  expect(app.texts()).toContain("Nothing to copy: no annotation is pending");
  expect(app.clipboard()).toBe(null);

  // One pending annotation enables it.
  await annotate(app, 2, "m", "Why a String?");
  await app.waitUntil(() => app.enabled("id:copy-for-agent"));
  await removeCopy(dir);
});

test("Copy for agent copies the pending annotations, stale ones apart, and marks them sent", async () => {
  const dir = await copyFixture("copy-copy");
  const file = `${dir}/src/main.rs`;
  const app = await openMain(dir);
  await annotate(app, 2, "m", "Why a String?");
  await annotate(app, 9, "d", "agent is gone");
  // The deleted line changes on disk: its quote is gone.
  const text = await fs.readFile(file, "utf8");
  await fs.writeFile(file, text.replace('greet("agent")', 'greet("user")'));
  await app.waitFor("id:stale-bar");

  await openPanel(app);
  expect(app.texts()).toContain("2 pending");
  await app.press("id:copy-for-agent");
  await app.waitFor("id:copy-notice");
  expect(app.texts()).toContain("Copied 2 annotations for the agent");
  expect(app.clipboard()).toBe(COPIED);

  // Sent: still drawn, left out of the next copy.
  expect(app.shows("id:pending-count")).toBe(false);
  expect(app.enabled("id:copy-for-agent")).toBe(false);
  // The panel folds what was sent to its count until asked for.
  expect(app.shows("id:sent-section")).toBe(true);
  expect(app.shows("id:sent:src/main.rs:3")).toBe(false);
  await app.press("id:sent-section");
  await app.waitFor("id:sent:src/main.rs:3");
  expect(app.shows("id:annotation:3")).toBe(true);
  expect(app.texts()).toContain(" · line 3 · sent");

  // The notice goes away.
  await app.wait(3200);
  expect(app.shows("id:copy-notice")).toBe(false);

  // A new one is the only one copied next, with the shortcut.
  await annotate(app, 7, "m", "Say who reads.");
  await app.waitFor("text:1 pending");
  await app.keyboard.press("mod+shift+c");
  await app.waitFor("text:Copied 1 annotation for the agent");
  const next = app.clipboard() ?? "";
  expect(next).toContain("1 note on 1 file.");
  expect(next).toContain("Say who reads.");
  expect(next).not.toContain("Why a String?");
  expect(next).not.toContain("agent is gone");
  await removeCopy(dir);
});

test("a sent annotation goes back to pending, or is marked handled: muted, and filtered", async () => {
  const dir = await copyFixture("copy-status");
  const app = await openMain(dir);
  await annotate(app, 2, "m", "Why a String?");
  await openPanel(app);
  await app.press("id:copy-for-agent");
  await app.waitFor("id:pending-count", { state: "gone" });

  // Changed after it was sent: pending again, as the agent has not seen it.
  await app.press("id:edit:3");
  await app.waitFor("id:annotation-form");
  await app.type("id:annotation-input", " Really?");
  await app.keyboard.press("mod+enter");
  await app.waitFor("text:1 pending");
  await app.press("id:copy-for-agent");
  await app.waitFor("id:pending-count", { state: "gone" });
  expect(app.clipboard()).toContain("Why a String? Really?");

  // Back to pending.
  await app.press("id:sent-section");
  await app.press("id:unsend:src/main.rs:3");
  await app.waitFor("text:1 pending");
  expect(app.shows("id:sent:src/main.rs:3")).toBe(false);
  expect(app.enabled("id:copy-for-agent")).toBe(true);

  // Sent again, then marked handled by hand: still drawn, muted, and reopened rather than edited.
  await app.press("id:copy-for-agent");
  await app.waitFor("id:pending-count", { state: "gone" });
  await app.press("id:resolve:src/main.rs:3");
  await app.waitFor("id:handled:3");
  expect(app.texts()).toContain(" · line 3 · handled");
  expect(app.shows("id:edit:3")).toBe(false);
  expect(app.shows("id:reopen:3")).toBe(true);
  expect(app.shows("id:handled:src/main.rs:3")).toBe(true);
  expect(app.texts()).toContain("Done · 1");
  // No reply: the agent did not handle it.
  expect(app.shows("id:reply:3")).toBe(false);

  // Handled ones are not copied either.
  expect(app.enabled("id:copy-for-agent")).toBe(false);

  // "Pending" hides it from the panel, the text and the tree.
  await app.press("id:filter:pending");
  await app.waitFor("id:annotation:3", { state: "gone" });
  expect(app.shows("id:panel:src/main.rs:3")).toBe(false);
  expect(app.texts()).toContain("No pending annotations");
  await app.waitFor("id:annotated:main.rs", { state: "gone" });
  expect(app.texts()).not.toContain("Why a String? Really?");

  // Deleted from "Done".
  await app.press("id:filter:handled");
  await app.waitFor("id:panel:src/main.rs:3");
  await app.waitFor("id:annotation:3");
  await app.press("id:panel-delete:src/main.rs:3");
  await app.waitFor("id:panel:src/main.rs:3", { state: "gone" });
  await app.waitFor("id:annotation:3", { state: "gone" });
  expect(app.texts()).toContain("No handled annotations");
  await removeCopy(dir);
});
