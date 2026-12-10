import { expect, open, test } from "nsh/test";
import fs from "fs/promises";
import { Mcp } from "comonad-native";
import { loadAnnotations } from "./annotations/store";
import { copyFixture, removeCopy } from "./testing";

// Agent replies: an agent marks annotations handled over MCP while the app is
// open, and the app shows it. Headless runs have no data directory, so the app
// is started with `--data-dir`, under the tests' write root, and the store is
// a real file there. The agent's side is comonad-mcp's own message handler
// (`Mcp.handle`), on the same data directory. Selections are made with the
// keyboard, as in Annotate.test.tsx.

type App = Awaited<ReturnType<typeof open>>;

async function openMain(folder: string, data: string): Promise<App> {
  const app = await open("./App.tsx", {
    platform: "macos",
    width: 1200,
    height: 800,
    modules: {
      "comonad-native": {
        "Folders.pick": () => null,
        "Launch.args": () => ["--data-dir", data, folder],
        "Launch.cwd": () => "/",
      },
    },
  });
  await app.waitFor("id:file-tree");
  await app.press("text:src");
  await app.press("text:main.rs");
  await app.waitFor("text:fn main() {");
  return app;
}

/** Makes an annotation of `kind` ("m": comment, "d": deletion) on `line` (0-based) saying `text`. */
async function annotate(app: App, line: number, key: "m" | "d", text: string): Promise<void> {
  await app.press("text:fn main() {");
  await app.keyboard.press("mod+up");
  for (let i = 0; i < line; i++) await app.keyboard.press("down");
  await app.keyboard.press("home");
  await app.keyboard.press("shift+end");
  await app.keyboard.press(`mod+alt+${key}`);
  await app.waitFor("id:annotation-form");
  if (text) await app.type("id:annotation-input", text);
  await app.keyboard.press("mod+enter");
  await app.waitFor("id:annotation-form", { state: "gone" });
}

/** Waits until `check`, run every 50 ms, says yes; fails after 3 s. */
async function eventually(app: App, check: () => Promise<boolean>): Promise<void> {
  for (let i = 0; i < 60; i++) {
    if (await check()) return;
    await app.wait(50);
  }
  expect(await check()).toBe(true);
}

/** The store's annotations once it holds `count` of them, as the app wrote them. */
async function stored(app: App, data: string, folder: string, count: number) {
  let list: Awaited<ReturnType<typeof loadAnnotations>>["annotations"] = [];
  await eventually(app, async () => {
    list = (await loadAnnotations(`${data}/annotations`, folder)).annotations;
    return list.length === count;
  });
  return list;
}

let nextId = 0;
/** Calls the MCP tool `tool` as an agent does; throws its error. */
async function agent(data: string, tool: string, args: object): Promise<void> {
  const message = JSON.stringify({ jsonrpc: "2.0", id: ++nextId, method: "tools/call", params: { name: tool, arguments: args } });
  const result = JSON.parse(await Mcp.handle(data, message)).result;
  if (result.isError) throw new Error(result.content[0].text);
}

async function setUp(name: string): Promise<{ folder: string; data: string }> {
  const folder = await copyFixture(name);
  return { folder, data: `${folder}-data` };
}

async function tearDown(folder: string, data: string): Promise<void> {
  await removeCopy(folder);
  // Made by the app's first save, if there was one.
  if (await fs.stat(data).catch(() => null)) await removeCopy(data);
}

test("an agent's reply shows up without a restart: muted, under its annotation, and filtered", async () => {
  const { folder, data } = await setUp("replies-show");
  const app = await openMain(folder, data);
  await annotate(app, 2, "m", "Why a String?");
  await annotate(app, 9, "d", "agent is gone");
  const [comment] = await stored(app, data, folder, 2);
  await app.press("id:toggle-annotations");
  await app.waitFor("text:2 pending");
  expect(app.texts()).toContain("Annotations · 2");

  // The agent, in another process, marks the comment handled.
  await agent(data, "mark_handled", { folder, id: comment.id, reply: "It returns a new string; kept." });
  await app.waitFor("id:reply:3", { timeout: 3000 });
  expect(app.texts()).toContain("It returns a new string; kept.");
  expect(app.texts()).toContain("Comment (handled)");
  expect(app.shows("id:reopen:3")).toBe(true);
  expect(app.shows("id:edit:3")).toBe(false);
  // The pending count leaves it out; the panel says it is handled and shows the reply too.
  expect(app.texts()).toContain("1 pending");
  expect(app.texts()).toContain("Annotations · 1");
  expect(app.shows("id:handled:src/main.rs:3")).toBe(true);
  expect(app.shows("id:panel-reply:src/main.rs:3")).toBe(true);
  expect(app.texts()).toContain("Handled · 1");

  // Pending: the handled one is gone from the panel and the text; the other stays.
  await app.press("id:filter:pending");
  await app.waitFor("id:annotation:3", { state: "gone" });
  expect(app.shows("id:panel:src/main.rs:3")).toBe(false);
  expect(app.shows("id:panel:src/main.rs:10")).toBe(true);
  expect(app.texts()).not.toContain("It returns a new string; kept.");

  // Handled: only the handled one.
  await app.press("id:filter:handled");
  await app.waitFor("id:annotation:3");
  expect(app.shows("id:panel:src/main.rs:3")).toBe(true);
  expect(app.shows("id:panel:src/main.rs:10")).toBe(false);

  // All: both.
  await app.press("id:filter:all");
  await app.waitFor("id:panel:src/main.rs:10");
  expect(app.shows("id:panel:src/main.rs:3")).toBe(true);

  // Copy for agent copies the pending one only.
  await app.press("id:copy-for-agent");
  await app.waitFor("text:Copied 1 annotation for the agent");
  expect(app.clipboard()).toContain("agent is gone");
  expect(app.clipboard()).not.toContain("Why a String?");
  await tearDown(folder, data);
});

test("a handled annotation is reopened or deleted, in the store too", async () => {
  const { folder, data } = await setUp("replies-reopen");
  const app = await openMain(folder, data);
  await annotate(app, 2, "m", "Why a String?");
  await annotate(app, 7, "m", "Say who reads.");
  const [first, second] = await stored(app, data, folder, 2);
  await agent(data, "mark_handled", { folder, id: first.id, reply: "Kept it." });
  await agent(data, "mark_handled", { folder, id: second.id, reply: "Done." });
  await app.waitFor("id:reply:3", { timeout: 3000 });
  await app.waitFor("id:reply:8");

  // Reopened from its block: pending again, without the reply, here and in the store.
  await app.press("id:reopen:3");
  await app.waitFor("id:reply:3", { state: "gone" });
  expect(app.texts()).toContain("Annotations · 1");
  expect(app.shows("id:edit:3")).toBe(true);
  await eventually(app, async () => {
    const a = (await loadAnnotations(`${data}/annotations`, folder)).annotations.find((x) => x.id === first.id);
    return a?.status === "pending" && a.reply === undefined;
  });

  // Deleted from its block: gone from the store too.
  await app.press("id:delete:8");
  await app.waitFor("id:annotation:8", { state: "gone" });
  await stored(app, data, folder, 1);
  await tearDown(folder, data);
});

test("Connect an agent shows the MCP configuration for the open folder and copies it", async () => {
  const { folder, data } = await setUp("replies-connect");
  const app = await openMain(folder, data);
  await app.press("id:toggle-annotations");
  expect(app.shows("id:agent-config")).toBe(false);
  await app.press("id:connect-agent");
  await app.waitFor("id:agent-config");
  expect(app.texts()).toContain(`${folder}/.mcp.json`);
  const snippet = JSON.stringify(
    { mcpServers: { comonad: { command: "comonad-mcp", args: ["--data-dir", data] } } },
    null,
    2,
  );
  expect(app.texts()).toContain(snippet);

  await app.press("id:copy-agent-config");
  await app.waitFor("id:agent-config-copied");
  expect(app.clipboard()).toBe(snippet + "\n");
  // Shown and copied, never written.
  await expect(fs.stat(`${folder}/.mcp.json`)).rejects.toThrow();

  await app.press("id:connect-agent");
  await app.waitFor("id:agent-config", { state: "gone" });
  await tearDown(folder, data);
});

test("a --data-dir the app may not write in is reported, and no other store is used instead", async () => {
  const folder = await copyFixture("replies-ungranted");
  const given = "/Users/nobody/comonad-data";
  const app = await openMain(folder, given);
  // The panel opens by itself to say so.
  await app.waitFor("id:annotations-panel");
  const said = app.texts().join("\n");
  expect(said).toContain(`The data directory ${given}, given with --data-dir, cannot be used`);
  expect(said).toContain("Annotations are kept only until the app quits.");

  // No configuration that would point an agent at a store the app does not use.
  await app.press("id:connect-agent");
  await app.waitFor("id:agent-config-unavailable");
  expect(app.shows("id:agent-config")).toBe(false);
  expect(app.shows("id:copy-agent-config")).toBe(false);

  // Annotations still work, in memory.
  await annotate(app, 2, "m", "Why a String?");
  await app.waitFor("id:annotation:3");
  expect(app.texts()).not.toContain("Cannot save annotations");
  await removeCopy(folder);
});
