// The MCP server (`comonad-mcp`, ext/comonad-native/src/mcp) against a store
// the app wrote. The test engine cannot start processes, so these call the
// server's message handler through `Mcp.handle`; the server's own stdio test
// is `cargo test` in ext/comonad-native (tests/protocol.rs).

import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { GitRepo, Mcp } from "comonad-native";
import { exportPending } from "./export";
import { folderAnnotations } from "./folder";
import { type Annotation, createAnnotation } from "./model";
import { folderScope, resolveScope, type Scope } from "./scope";
import { loadAnnotations, saveAnnotations, scopeFileName } from "./store";
import { readRepository } from "../git/repository";
import { test, waitFor, expectStays } from "../testing/testing";

const MAIN = "fn main() {\n    let config = load();\n    println!(\"{config:?}\");\n    run(config);\n}\n";

/** A folder with `src/main.rs` and a data directory whose store the app wrote. */
async function setUp(): Promise<{ folder: string; data: string; dir: string; scope: Scope; annotations: Annotation[] }> {
  const root = `/tmp/comonad-tests/mcp-${crypto.randomUUID()}`;
  const folder = `${root}/project`;
  await fs.mkdir(`${folder}/src`, { recursive: true });
  await fs.writeFile(`${folder}/src/main.rs`, MAIN);
  const make = (id: string, line: number, from: number, to: number, content: Parameters<typeof createAnnotation>[0]["content"]) =>
    createAnnotation({
      path: "src/main.rs",
      text: MAIN,
      range: { start: { line, column: from }, end: { line, column: to } },
      content,
      id,
      now: new Date(0),
    });
  const annotations = [
    make("c1", 1, 8, 14, { kind: "comment", text: "Name it `settings`." }),
    make("d1", 2, 0, 27, { kind: "deletion", note: "Debug output." }),
    { ...make("i1", 3, 4, 4, { kind: "insertion", text: "// go\n    " }), status: "resolved" as const },
  ];
  const data = `${root}/data`;
  const dir = `${data}/annotations`;
  const scope = folderScope(folder);
  await saveAnnotations(dir, scope, annotations);
  return { folder, data, dir, scope, annotations };
}

let nextId = 0;
/** Calls `tool` as an agent does: its structured result, or its error text. */
async function call(data: string, tool: string, args: object): Promise<{ ok: boolean; value: any }> {
  const id = ++nextId;
  const message = JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name: tool, arguments: args } });
  const answer = JSON.parse(await Mcp.handle(data, message));
  expect(answer.id).toBe(id);
  const result = answer.result;
  return result.isError ? { ok: false, value: result.content[0].text } : { ok: true, value: result.structuredContent };
}

test("the server lists the tools an agent needs, with descriptions", async () => {
  const { data } = await setUp();
  const init = JSON.parse(
    await Mcp.handle(data, JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } })),
  );
  expect(init.result.serverInfo.name).toBe("comonad");
  expect(await Mcp.handle(data, JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }))).toBe("");
  const list = JSON.parse(await Mcp.handle(data, JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" })));
  const tools = list.result.tools as { name: string; description: string; inputSchema: { type: string } }[];
  expect(tools.map((t) => t.name)).toEqual(["list_folders", "list_annotations", "get_annotation", "mark_handled", "reopen"]);
  for (const t of tools) {
    expect(t.description.length > 40).toBe(true);
    expect(t.inputSchema.type).toBe("object");
  }
});

test("list_folders and list_annotations read the app's store; the text is the app's export", async () => {
  const { folder, data, dir, scope, annotations } = await setUp();
  const folders = await call(data, "list_folders", {});
  expect(folders.value).toEqual({ folders: [{ folder, branch: null, commit: "", pending: 2, handled: 1 }] });

  const listed = await call(data, "list_annotations", { folder });
  expect(listed.ok).toBe(true);
  expect(listed.value.annotations.map((a: { id: string }) => a.id)).toEqual(["c1", "d1"]);
  const [c1, d1] = listed.value.annotations;
  expect(c1).toEqual({
    id: "c1",
    number: 1,
    kind: "comment",
    file: "src/main.rs",
    lines: { start: 2, end: 2 },
    stale: false,
    status: "pending",
    quote: "config",
    body: "Name it `settings`.",
    createdAt: "1970-01-01T00:00:00.000Z",
  });
  expect(d1.suggestion).toEqual({ action: "delete" });
  expect(d1.body).toBe("Debug output.");
  // The same text "Copy for agent" gives for these.
  expect(listed.value.text).toBe(exportPending(annotations, new Set(), scope)!.text);

  // Listed: sent to the agent, as a copy marks them.
  const stored = (await loadAnnotations(dir, scope)).annotations;
  expect(stored.map((a) => a.status)).toEqual(["sent", "sent", "resolved"]);

  const handled = await call(data, "list_annotations", { folder, status: "handled" });
  expect(handled.value.annotations.map((a: { id: string }) => a.id)).toEqual(["i1"]);
  expect(handled.value.annotations[0].suggestion).toEqual({ action: "insert", text: "// go\n    " });
});

test("an annotation whose quote is gone is stale, with no lines", async () => {
  const { folder, data } = await setUp();
  await fs.writeFile(`${folder}/src/main.rs`, "// new\nfn main() {\n    let config = load();\n    run(config);\n}\n");
  const listed = await call(data, "list_annotations", { folder, file: "src/main.rs" });
  const [c1, d1] = listed.value.annotations;
  expect([c1.lines, c1.stale]).toEqual([{ start: 3, end: 3 }, false]);
  expect([d1.lines, d1.stale]).toEqual([null, true]);
  expect(listed.value.text).toContain("## Notes on code that has changed");
});

test("mark_handled and reopen change the store; the open folder sees it", async () => {
  const { folder, data, dir, scope } = await setUp();
  const notes = folderAnnotations(folder, { dir, pollMs: 0 });
  try {
    await waitFor(() => notes.loaded(), { what: "the annotations loading" });
    const done = await call(data, "mark_handled", { folder, id: "c1", reply: "Renamed it to settings." });
    expect(done.value.status).toBe("handled");
    expect(done.value.reply).toBe("Renamed it to settings.");
    await notes.refresh();
    const c1 = notes.all().find((a) => a.id === "c1")!;
    expect([c1.status, c1.reply]).toEqual(["resolved", "Renamed it to settings."]);

    const got = await call(data, "get_annotation", { folder, id: "c1" });
    expect(got.value.text).toContain("### 1. Comment on line 2");

    await call(data, "reopen", { folder, id: "c1" });
    await notes.refresh();
    expect(notes.all().find((a) => a.id === "c1")!.status).toBe("pending");
    expect("reply" in notes.all().find((a) => a.id === "c1")!).toBe(false);
    // The annotated file was only read.
    expect(await fs.readFile(`${folder}/src/main.rs`, "utf8")).toBe(MAIN);
  } finally {
    notes.dispose();
  }
});

test("paths are relative to the folder, and ids of another folder are refused", async () => {
  const { folder, data } = await setUp();
  expect((await call(data, "list_annotations", { folder, file: `${folder}/src/main.rs` })).value).toContain("relative");
  expect((await call(data, "list_annotations", { folder, file: "../x" })).value).toContain("inside the folder");
  expect((await call(data, "list_annotations", { folder: "project" })).value).toContain("absolute");
  for (const tool of ["get_annotation", "mark_handled", "reopen"]) {
    const refused = await call(data, tool, { folder: path.dirname(folder), id: "c1", reply: "x" });
    expect(refused.ok).toBe(false);
    expect(refused.value).toContain("belongs to another folder");
  }
});

test("the server waits for the app's lock on the store", async () => {
  const { folder, data, dir, scope } = await setUp();
  const lock = `${dir}/${scopeFileName(scope)}.lock`;
  await fs.mkdir(lock);
  let done = false;
  const marking = call(data, "mark_handled", { folder, id: "d1", reply: "Removed." }).then((r) => {
    done = true;
    return r;
  });
  await expectStays(() => !done, { ms: 100, what: "the server waiting" });
  await fs.rmdir(lock);
  expect((await marking).ok).toBe(true);
  expect((await loadAnnotations(dir, scope)).annotations.find((a) => a.id === "d1")?.status).toBe("resolved");
});

test("an agent sees only the annotations of the branch checked out in the folder", async () => {
  const base = `/tmp/comonad-tests/mcp-branches-${crypto.randomUUID()}`;
  await fs.mkdir(base, { recursive: true });
  const root = await GitRepo.fixture(base);
  try {
    const overview = (await readRepository(root)).overview!;
    const agent = overview.worktrees.find((w) => w.branch === "agent")!.path;
    await fs.writeFile(path.join(root, "readme.txt"), "main\n");
    const data = `${base}/data`;
    const dir = `${data}/annotations`;
    const mainScope = await resolveScope(root);
    const main = createAnnotation({
      id: "only-main",
      path: "readme.txt",
      text: "main\n",
      range: { start: { line: 0, column: 0 }, end: { line: 0, column: 1 } },
      content: { kind: "comment", text: "On main only." },
    });
    await saveAnnotations(dir, mainScope, [main]);

    // The main worktree sees its branch's set.
    const onMain = await call(data, "list_annotations", { folder: root });
    expect(onMain.value.annotations.map((a: { id: string }) => a.id)).toEqual(["only-main"]);
    expect(onMain.value.branch).toBe("main");
    expect(onMain.value.text).toContain("Branch `main`, commit");

    // The agent worktree is on another branch: nothing of main's set.
    const onAgent = await call(data, "list_annotations", { folder: agent });
    expect(onAgent.value.annotations).toEqual([]);
    expect(onAgent.value.branch).toBe("agent");
    expect((await call(data, "mark_handled", { folder: agent, id: "only-main", reply: "x" })).ok).toBe(false);

    // list_folders names the branch each set belongs to.
    const folders = (await call(data, "list_folders", {})).value.folders;
    expect(folders).toEqual([{ folder: root, branch: "main", commit: mainScope.short, pending: 1, handled: 0 }]);
  } finally {
    await GitRepo.fixtureCleanup(base);
  }
});
