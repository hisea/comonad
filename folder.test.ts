import { expect, test } from "nsh/test";
import { folderArgument } from "./folder";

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
