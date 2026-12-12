import { expect, test } from "nsh/test";
import { CommandRegistry, type AppCommand, matchingCommands } from "./commands";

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
