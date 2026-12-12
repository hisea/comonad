// A tree row's marks sit on the name's line: the change letter, the
// annotation pencil, the unsaved dot and the conflict mark are centered with
// the file name at every interface size.

import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { copyFixture, removeCopy, WORK, open, test } from "../testing/testing";

type App = Awaited<ReturnType<typeof open>>;

const ZERO = "0000000000000000000000000000000000000000";
const H = "78981922613b2afb6025042ff6bd878ac1994e85";
const STATUS =
  `1 .M N... 100644 100644 100644 ${H} ${H} README.md\x00` +
  `1 .M N... 100644 100644 100644 ${H} ${H} Zeta.toml\x00` +
  `? src/main.rs\x00`;

/** git's answers for the changes; the rest is quiet. */
function run(command: string, args: string[]) {
  if (command !== "git") return { code: 1, stdout: "", stderr: "" };
  const at = args.indexOf("-C");
  const rest = args.slice(at + 2).join(" ");
  if (rest === "rev-parse --show-prefix") return { code: 0, stdout: "\n", stderr: "" };
  if (rest.startsWith("status --porcelain=v2")) return { code: 0, stdout: STATUS, stderr: "" };
  return { code: 0, stdout: "", stderr: "" };
}

async function tempData(name: string): Promise<string> {
  const dir = path.join(WORK, `${name}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

/** Removes a data folder made by `tempData`. */
async function removeData(dir: string): Promise<void> {
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) await removeData(p);
    else await fs.unlink(p);
  }
  await fs.rmdir(dir);
}

/** The app on `folder` with the interface at `uiSize` points. */
async function openAt(folder: string, data: string, uiSize: number): Promise<App> {
  await fs.writeFile(
    path.join(data, "settings.json"),
    JSON.stringify({
      fonts: {
        code: { family: "", size: 13, lineHeight: 20, ligatures: true },
        reading: { family: "System", size: 16, lineHeight: 27, width: "medium" },
        uiSize,
      },
    }),
  );
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1200,
    height: 800,
    modules: {
      "comonad-native": {
        "Folders.pick": () => null,
        "Launch.args": () => [folder],
        "Launch.cwd": () => "/",
        "Launch.storeDirForTests": () => `${data}/annotations`,
      },
      process: { run },
    },
  });
  await app.waitFor("id:file-tree");
  return app;
}

/** Edits the open file, so its row gets the unsaved mark. */
async function edit(app: App, text: string): Promise<void> {
  if (app.shows("id:toggle-edit")) await app.press("id:toggle-edit");
  await app.waitFor("label:Stop editing");
  await app.keyboard.press("mod+down");
  await app.type("id:code-editor", text);
}

/** A mark's vertical center, and the name's, from their frames. */
function center(app: App, selector: string): number {
  const frame = app.layout(selector);
  if (!frame) throw new Error(`not laid out: ${selector}`);
  return frame.y + frame.height / 2;
}

function centered(app: App, mark: string, name: string): void {
  const off = Math.abs(center(app, mark) - center(app, name));
  expect([mark, off <= 1]).toEqual([mark, true]);
}

test("the change letter, the unsaved dot and the conflict mark center on the name at 12, 14 and 18", async () => {
  for (const size of [12, 14, 18]) {
    const dir = await copyFixture(`tree-marks-${size}`);
    const data = await tempData(`tree-marks-data-${size}`);
    const app = await openAt(dir, data, size);
    try {
      await app.waitFor("id:changed:README.md");
      centered(app, "id:changed:README.md", "id:name:README.md");

      // An unsaved file's dot.
      await app.press("text:docs");
      await app.press("text:notes.txt");
      await app.waitFor("id:code-editor");
      await edit(app, "mine");
      await app.waitFor("id:unsaved:notes.txt");
      centered(app, "id:unsaved:notes.txt", "id:name:notes.txt");

      // A conflict: edit the file, then another program writes it.
      await app.press("text:Zeta.toml");
      await app.waitFor("id:code-editor");
      await edit(app, "mine");
      await fs.writeFile(path.join(dir, "Zeta.toml"), 'name = "theirs"\n');
      await app.waitFor("id:conflict:Zeta.toml", { timeout: 1500 });
      centered(app, "id:conflict:Zeta.toml", "id:name:Zeta.toml");
      centered(app, "id:changed:Zeta.toml", "id:name:Zeta.toml");
    } finally {
      await removeCopy(dir);
      await removeData(data);
    }
  }
});
