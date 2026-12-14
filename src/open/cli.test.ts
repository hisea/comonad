import { expect } from "nsh/test";
import fs from "fs/promises";
import { cliDirectories, cliScript, installCli, installMessage, type InstallResult } from "./cli";
import { test } from "../testing/testing";

/** The result of installing both commands into `dir`. */
function installed(dir: string): InstallResult {
  return { kind: "installed", file: `${dir}/comonad`, alias: { kind: "installed" } };
}

/** A command someone else put there. */
const FOREIGN = "#!/bin/sh\necho someone else's\n";

test("the command-line script hands the target to the app's comonad:// link", () => {
  const script = cliScript();
  expect(script.startsWith("#!/bin/sh\n")).toBe(true);
  expect(script).toContain("comonad://open?target=$encoded");
  expect(script).toContain('open "comonad://open?target=$encoded"');
  expect(script).toContain("od -An -v -tx1");
  expect(script).toContain('target="$PWD/$target"');
  expect(script).toContain("name=${0##*/}");
  expect(script).toContain("Usage: $name <path>[:line[:column]]");
  expect(script).toContain('echo "$name: give a path to open"');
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

test("installCli writes both commands into the first writable directory on PATH", async () => {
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
  expect(result).toEqual(installed("/home/me/.local/bin"));
  expect(writes).toEqual([
    { file: "/home/me/.local/bin/comonad", text: cliScript() },
    { file: "/home/me/.local/bin/como", text: cliScript() },
  ]);
  expect(installMessage(result)).toBe("Installed comonad and como in /home/me/.local/bin");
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

test("installCli replaces both commands when the user agrees", async () => {
  const asked: string[] = [];
  const writes: string[] = [];
  const result = await installCli({
    home: "/home/me",
    pathEnv: "/usr/local/bin",
    makeDir: async () => {},
    writable: async () => true,
    exists: async () => true,
    read: async () => FOREIGN,
    confirm: async (file) => {
      asked.push(file);
      return true;
    },
    write: async (file) => {
      writes.push(file);
    },
  });
  expect(asked).toEqual(["/usr/local/bin/comonad", "/usr/local/bin/como"]);
  expect(writes).toEqual(["/usr/local/bin/comonad", "/usr/local/bin/como"]);
  expect(result).toEqual(installed("/usr/local/bin"));
});

test("installCli installs comonad when the user keeps a como that is not ours", async () => {
  const asked: string[] = [];
  const writes: string[] = [];
  const result = await installCli({
    home: "/home/me",
    pathEnv: "/usr/local/bin",
    makeDir: async () => {},
    writable: async () => true,
    exists: async (file) => file === "/usr/local/bin/como",
    read: async () => FOREIGN,
    confirm: async (file) => {
      asked.push(file);
      return false;
    },
    write: async (file) => {
      writes.push(file);
    },
  });
  expect(asked).toEqual(["/usr/local/bin/como"]);
  expect(writes).toEqual(["/usr/local/bin/comonad"]);
  expect(result).toEqual({ kind: "installed", file: "/usr/local/bin/comonad", alias: { kind: "skipped" } });
  expect(installMessage(result)).toBe("Installed comonad in /usr/local/bin; skipped como.");
});

test("installCli replaces a como it wrote before without asking", async () => {
  const asked: string[] = [];
  const writes: string[] = [];
  const result = await installCli({
    home: "/home/me",
    pathEnv: "/usr/local/bin",
    makeDir: async () => {},
    writable: async () => true,
    exists: async () => true,
    read: async () => cliScript(),
    confirm: async (file) => {
      asked.push(file);
      return true;
    },
    write: async (file) => {
      writes.push(file);
    },
  });
  expect(asked).toEqual(["/usr/local/bin/comonad"]);
  expect(writes).toEqual(["/usr/local/bin/comonad", "/usr/local/bin/como"]);
  expect(result).toEqual(installed("/usr/local/bin"));
});

/**
 * A bin directory of the test's own, for the installer's real file access.
 * Headless tests can run no `chmod` and nsh makes no symlinks, so those are
 * stood in for.
 */
async function scratchBin() {
  const home = `/tmp/comonad-tests/cli-${crypto.randomUUID()}`;
  const bin = `${home}/.local/bin`;
  await fs.mkdir(bin, { recursive: true });
  return { home, bin };
}

test("installCli installs both commands into an empty directory, and again over its own", async () => {
  const { home, bin } = await scratchBin();
  const modes: string[] = [];
  const asked: string[] = [];
  const install = () =>
    installCli({
      home,
      pathEnv: bin,
      files: { chmod: async (file) => void modes.push(file) },
      confirm: async (file) => {
        asked.push(file);
        return true;
      },
    });
  expect(await install()).toEqual(installed(bin));
  expect(asked).toEqual([]);
  expect(await install()).toEqual(installed(bin));
  expect(asked).toEqual([`${bin}/comonad`]);
  expect(await fs.readFile(`${bin}/como`, "utf8")).toBe(cliScript());
  expect(modes.length).toBe(4);
});

test("installCli asks about a como symlink whose target is missing, and keeps it", async () => {
  const { home, bin } = await scratchBin();
  const asked: string[] = [];
  const removed: string[] = [];
  const result = await installCli({
    home,
    pathEnv: bin,
    files: {
      // The link is there; following it, as reading does, finds nothing.
      lstat: async (file) => (file === `${bin}/como` ? {} : fs.lstat(file)),
      unlink: async (file) => {
        removed.push(file);
        await fs.unlink(file);
      },
      chmod: async () => {},
    },
    confirm: async (file) => {
      asked.push(file);
      return false;
    },
  });
  expect(asked).toEqual([`${bin}/como`]);
  expect(removed).toEqual([`${bin}/comonad`]);
  expect(result).toEqual({ kind: "installed", file: `${bin}/comonad`, alias: { kind: "skipped" } });
});

test("installCli writes nothing through an entry it cannot remove", async () => {
  const written: string[] = [];
  const result = await installCli({
    home: "/home/me",
    pathEnv: "/usr/local/bin",
    makeDir: async () => {},
    writable: async () => true,
    exists: async () => true,
    confirm: async () => true,
    files: {
      unlink: async () => {
        throw Object.assign(new Error("permission denied"), { code: "EACCES" });
      },
      writeFile: async (file) => void written.push(file),
      chmod: async () => {},
    },
  });
  expect(written).toEqual([]);
  expect(result).toEqual({ kind: "failed", message: "permission denied" });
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
  expect(result).toEqual(installed("/home/me/.local/bin"));
  expect(writes).toEqual(["/home/me/.local/bin/comonad", "/home/me/.local/bin/como"]);
});
