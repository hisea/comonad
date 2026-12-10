import { expect, test } from "nsh/test";
import { agentConfig } from "./connect";
import { chooseDataDir, dataDirArgument, folderArgument, openFolder, setOpenFolder } from "./folder";

const FIXTURE = decodeURIComponent(new URL("./fixtures/sample", import.meta.url).pathname);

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

test("dataDirArgument takes --data-dir's value; the folder is still the last argument", () => {
  const args = ["--data-dir", "data", "repo"];
  expect(dataDirArgument(args, "/home")).toBe("/home/data");
  expect(folderArgument(args, "/home")).toBe("/home/repo");
  expect(dataDirArgument(["--data-dir", "/d/", "/repo"], "/home")).toBe("/d");
  expect(dataDirArgument(["/repo"], "/home")).toBe(null);
  expect(dataDirArgument(["--data-dir"], "/home")).toBe(null);
  expect(dataDirArgument(["--data-dir", "--other"], "/home")).toBe(null);
});

test("a --data-dir is used where the app may write (the tests' root); elsewhere it is reported, never replaced", () => {
  const own = "/Users/me/Library/Application Support/app.comonad";
  expect(chooseDataDir(null, own)).toEqual({ dir: own, given: false });
  expect(chooseDataDir(null, null)).toEqual({ dir: null, given: false });
  expect(chooseDataDir("/tmp/comonad-tests/run-1-data", own)).toEqual({ dir: "/tmp/comonad-tests/run-1-data", given: true });
  for (const given of ["/Users/me/comonad-data", "/tmp/comonad-tests", "/tmp/comonad-tests-other/data"]) {
    const choice = chooseDataDir(given, own);
    expect("unusable" in choice).toBe(true);
    // Not the app's own store instead.
    expect("dir" in choice).toBe(false);
    if ("unusable" in choice) expect(choice.unusable).toContain(`The data directory ${given}, given with --data-dir, cannot be used`);
  }
});

test("the agent's MCP configuration goes in the folder's .mcp.json, with the data directory when one is given", () => {
  expect(agentConfig("/home/me/repo")).toEqual({
    file: "/home/me/repo/.mcp.json",
    snippet: '{\n  "mcpServers": {\n    "comonad": {\n      "command": "comonad-mcp"\n    }\n  }\n}\n',
  });
  const given = JSON.parse(agentConfig("/home/me/repo", "/tmp/data").snippet);
  expect(given).toEqual({ mcpServers: { comonad: { command: "comonad-mcp", args: ["--data-dir", "/tmp/data"] } } });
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
