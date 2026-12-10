import { expect, test } from "nsh/test";
import { agentConfig } from "../annotations/connect";
import { folderArgument, openFolder, setOpenFolder } from "./folder";

const FIXTURE = decodeURIComponent(new URL("../../fixtures/sample", import.meta.url).pathname);

test("folderArgument takes the last argument", () => {
  expect(folderArgument(["/tmp/repo"], "/home")).toBe("/tmp/repo");
  expect(folderArgument(["/first", "/tmp/repo"], "/home")).toBe("/tmp/repo");
});

test("folderArgument resolves a relative argument against the start directory", () => {
  expect(folderArgument(["repo"], "/home/me")).toBe("/home/me/repo");
  expect(folderArgument(["../repo/"], "/home/me")).toBe("/home/repo");
});

test("folderArgument skips flags and their values", () => {
  expect(folderArgument(["--verbose"], "/home")).toBe(null);
  // The development host's own command line.
  const devHost = [
    "--dev-server", "ws://127.0.0.1:8790/ws", "--name", "Comonad",
    "--app-id", "app.comonad", "-ApplePersistenceIgnoreState", "YES",
  ];
  expect(folderArgument(devHost, "/home")).toBe(null);
});

test("folderArgument gives null without an argument", () => {
  expect(folderArgument([], "/home")).toBe(null);
  expect(folderArgument([""], "/home")).toBe(null);
});

test("the agent's MCP configuration goes in the folder's .mcp.json, and names no data directory", () => {
  expect(agentConfig("/home/me/repo")).toEqual({
    file: "/home/me/repo/.mcp.json",
    snippet: '{\n  "mcpServers": {\n    "comonad": {\n      "command": "comonad-mcp"\n    }\n  }\n}\n',
  });
});

test("a --data-dir on the command line is not an option of the app: only the folder is taken", () => {
  expect(folderArgument(["--data-dir", "/tmp/data", "/tmp/repo"], "/home")).toBe("/tmp/repo");
});

test("setOpenFolder changes the folder only once unsaved changes are saved or discarded", async () => {
  const docs = `${FIXTURE}/docs`;
  let asked = 0;
  const cancel = async () => (asked++, false);
  const proceed = async () => (asked++, true);

  expect(await setOpenFolder(FIXTURE, proceed)).toBe(true);
  expect(openFolder()).toBe(FIXTURE);
  // Cancel: the folder stays.
  expect(await setOpenFolder(docs, cancel)).toBe(false);
  expect(openFolder()).toBe(FIXTURE);
  // Save or Discard: it changes.
  expect(await setOpenFolder(docs, proceed)).toBe(true);
  expect(openFolder()).toBe(docs);
  // The same folder again: nothing to ask.
  asked = 0;
  expect(await setOpenFolder(docs, cancel)).toBe(true);
  expect(asked).toBe(0);
});
