import { expect } from "nsh/test";
import { agentConfig } from "../annotations/connect";
import { openFolder, setOpenFolder } from "./folder";
import { test } from "../testing/testing";

const FIXTURE = decodeURIComponent(new URL("../../fixtures/sample", import.meta.url).pathname);

test("the agent's MCP configuration goes in the folder's .mcp.json, and names no data directory", () => {
  expect(agentConfig("/home/me/repo")).toEqual({
    file: "/home/me/repo/.mcp.json",
    snippet: '{\n  "mcpServers": {\n    "comonad": {\n      "command": "comonad-mcp"\n    }\n  }\n}\n',
  });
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
