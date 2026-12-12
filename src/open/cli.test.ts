import { expect } from "nsh/test";
import { cliDirectories, cliScript, installCli } from "./cli";
import { test } from "../testing/testing";

test("the command-line script hands the target to the app's comonad:// link", () => {
  const script = cliScript();
  expect(script.startsWith("#!/bin/sh\n")).toBe(true);
  expect(script).toContain("comonad://open?target=$encoded");
  expect(script).toContain('open "comonad://open?target=$encoded"');
  expect(script).toContain("od -An -v -tx1");
  expect(script).toContain('target="$PWD/$target"');
  expect(script).toContain("Usage: comonad <path>[:line[:column]]");
});

test("the command goes in the directories on PATH, /usr/local/bin first", () => {
  expect(cliDirectories("/home/me", "/usr/bin:/usr/local/bin")).toEqual([
    { path: "/usr/local/bin", onPath: true },
  ]);
  expect(cliDirectories("/home/me", "/usr/bin:/home/me/.local/bin")).toEqual([
    { path: "/home/me/.local/bin", onPath: true },
  ]);
  expect(cliDirectories("/home/me", "/usr/bin")).toEqual([]);
});

test("installCli writes the script into the first writable directory on PATH", async () => {
  const writes: { file: string; text: string }[] = [];
  const result = await installCli({
    home: "/home/me",
    pathEnv: "/usr/local/bin:/home/me/.local/bin",
    makeDir: async () => {},
    writable: async (dir) => dir === "/home/me/.local/bin",
    exists: async () => false,
    confirm: async () => true,
    write: async (file, text) => {
      writes.push({ file, text });
    },
  });
  expect(result).toEqual({ kind: "installed", file: "/home/me/.local/bin/comonad" });
  expect(writes).toEqual([{ file: "/home/me/.local/bin/comonad", text: cliScript() }]);
});

test("installCli asks before replacing the command, and does nothing when declined", async () => {
  let asked = 0;
  const writes: string[] = [];
  const result = await installCli({
    home: "/home/me",
    pathEnv: "/usr/local/bin",
    makeDir: async () => {},
    writable: async () => true,
    exists: async () => true,
    confirm: async (file) => {
      asked++;
      expect(file).toBe("/usr/local/bin/comonad");
      return false;
    },
    write: async (file) => {
      writes.push(file);
    },
  });
  expect(asked).toBe(1);
  expect(result).toEqual({ kind: "declined", file: "/usr/local/bin/comonad" });
  expect(writes).toEqual([]);
});

test("installCli replaces the command when the user agrees", async () => {
  const writes: string[] = [];
  const result = await installCli({
    home: "/home/me",
    pathEnv: "/usr/local/bin",
    makeDir: async () => {},
    writable: async () => true,
    exists: async () => true,
    confirm: async () => true,
    write: async (file) => {
      writes.push(file);
    },
  });
  expect(result).toEqual({ kind: "installed", file: "/usr/local/bin/comonad" });
  expect(writes).toEqual(["/usr/local/bin/comonad"]);
});

test("installCli says what to do when no directory is writable and on PATH", async () => {
  const result = await installCli({
    home: "/home/me",
    pathEnv: "/usr/bin",
    makeDir: async () => {},
    writable: async () => true,
    exists: async () => false,
  });
  expect(result.kind).toBe("unavailable");
  if (result.kind === "unavailable") expect(result.message).toContain("~/.local/bin");
});

test("installCli falls through to the second directory when the first cannot be written", async () => {
  const writes: string[] = [];
  const result = await installCli({
    home: "/home/me",
    pathEnv: "/usr/local/bin:/home/me/.local/bin",
    makeDir: async () => {},
    writable: async (dir) => dir === "/home/me/.local/bin",
    exists: async () => false,
    write: async (file) => {
      writes.push(file);
    },
  });
  expect(result).toEqual({ kind: "installed", file: "/home/me/.local/bin/comonad" });
  expect(writes).toEqual(["/home/me/.local/bin/comonad"]);
});
