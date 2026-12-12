import { expect } from "nsh/test";
import { CommandRegistry, type AppCommand, matchingCommands } from "./commands";
import { test } from "../testing/testing";

const command = (id: string, title: string, run: () => void = () => {}): AppCommand => ({
  id,
  title,
  category: "Test",
  run,
});

test("commands register, report the ones that apply, run and unregister", () => {
  const registry = new CommandRegistry();
  const ran: string[] = [];
  let applies = true;
  const unregister = registry.register([
    { ...command("a", "Alpha", () => ran.push("a")), when: () => applies },
    command("b", "Beta", () => ran.push("b")),
  ]);

  expect(registry.all().map((c) => c.id)).toEqual(["a", "b"]);
  expect(registry.visible().map((c) => c.id)).toEqual(["a", "b"]);
  expect(registry.run("a")).toBe(true);
  expect(ran).toEqual(["a"]);
  expect(registry.recentIds()).toEqual(["a"]);

  applies = false;
  expect(registry.visible().map((c) => c.id)).toEqual(["b"]);
  // A command that does not apply now does not run, even by id.
  expect(registry.run("a")).toBe(false);
  expect(ran).toEqual(["a"]);

  expect(registry.run("b")).toBe(true);
  expect(registry.recentIds()).toEqual(["b", "a"]);
  unregister();
  expect(registry.all()).toEqual([]);
  expect(registry.run("b")).toBe(false);
});

test("a window-scoped command runs the registration of the window that asks", () => {
  const registry = new CommandRegistry();
  const ran: string[] = [];
  registry.register([
    { ...command("focus", "Toggle Focus Mode", () => ran.push("main")), windowId: "main" },
    { ...command("focus", "Toggle Focus Mode", () => ran.push("folder-1")), windowId: "folder-1" },
    command("global", "Global", () => ran.push("global")),
  ]);

  // The palette in a window lists its own registration, not the other window's.
  expect(registry.visible("folder-1").map((c) => c.id)).toEqual(["focus", "global"]);
  expect(registry.visible("main").map((c) => c.id)).toEqual(["focus", "global"]);
  // Choosing it there runs that window's command, even though main's registered first.
  expect(registry.run("focus", "folder-1")).toBe(true);
  expect(ran).toEqual(["folder-1"]);
  expect(registry.run("focus", "main")).toBe(true);
  expect(ran).toEqual(["folder-1", "main"]);
});

test("a command runs with the window that asked for it", () => {
  const registry = new CommandRegistry();
  const asked: string[] = [];
  registry.register([
    {
      ...command("palette", "Show All Commands"),
      run: (windowId) => {
        asked.push(windowId);
      },
    },
  ], null);

  expect(registry.run("palette", "folder-1")).toBe(true);
  expect(registry.run("palette", "main")).toBe(true);
  expect(registry.run("palette")).toBe(true);
  expect(asked).toEqual(["folder-1", "main", "main"]);
});

test("an empty query puts recently run commands first, then the rest by title", () => {
  const list = [command("c", "Charlie"), command("a", "Alpha"), command("b", "Bravo")];
  expect(matchingCommands("", list).map((c) => c.title)).toEqual(["Alpha", "Bravo", "Charlie"]);
  expect(matchingCommands("", list, ["c", "a"]).map((c) => c.title)).toEqual(["Charlie", "Alpha", "Bravo"]);
  // A recently run command that no longer applies is not shown.
  expect(matchingCommands("", list.slice(1), ["c", "a"]).map((c) => c.title)).toEqual(["Alpha", "Bravo"]);
});

test("commands are fuzzy matched by the same matcher as files, with their keywords", () => {
  const list = [
    command("alpha-beta", "Alpha Beta"),
    command("alpha-gamma", "Alpha Gamma"),
    command("zeta", "Zeta"),
  ];
  expect(matchingCommands("ab", list).map((c) => c.id)).toEqual(["alpha-beta"]);
  expect(matchingCommands("ag", list).map((c) => c.id)).toEqual(["alpha-gamma"]);
  expect(matchingCommands("xyz", list)).toEqual([]);
  expect(matchingCommands("AB", list)[0].positions.map((p) => "Alpha Beta"[p])).toEqual(["A", "B"]);

  const keyword = { ...command("edit", "Toggle Edit"), keywords: ["write"] };
  expect(matchingCommands("write", [keyword]).map((c) => c.id)).toEqual(["edit"]);
});

test("every command id is unique where the UI and the keys see the commands", () => {
  const registry = new CommandRegistry();
  registry.register([command("a", "Alpha"), command("b", "Beta")]);
  registry.register([command("a", "Alpha Again")]);
  // The list keeps both registrations (views in different windows each need
  // theirs), while the palette, the keys and Settings see each id once, the
  // newest registration.
  expect(registry.all().length).toBe(3);
  const unique = registry.unique();
  const ids = unique.map((c) => c.id);
  expect(new Set(ids).size).toBe(ids.length);
  expect(unique.find((c) => c.id === "a")?.title).toBe("Alpha Again");
});

test("each window sees its own commands, and every window sees the app's", () => {
  const registry = new CommandRegistry();
  registry.register([command("shared", "Shared")], null);
  registry.register([command("file.save", "Save Main")], "main");
  registry.register([command("file.save", "Save Extra")], "extra");
  // The global command is in both windows, and one window's commands never
  // replace the other's.
  expect(registry.unique("main").map((c) => `${c.id}:${c.title}`)).toEqual([
    "shared:Shared",
    "file.save:Save Main",
  ]);
  expect(registry.unique("extra").map((c) => `${c.id}:${c.title}`)).toEqual([
    "shared:Shared",
    "file.save:Save Extra",
  ]);
  // Settings lists each id once across the windows.
  expect(registry.every().map((c) => c.title)).toEqual(["Shared", "Save Extra"]);
});
