// The Links view of a code file: the outline's letters, the references to the
// definition at the caret, and the notes that name it.

import { expect } from "nsh/test";
import fs from "fs/promises";
import path from "path";
import { WORK, open, removeCopy, test } from "../testing/testing";

const FILES: Record<string, string> = {
  "src/rank.ts": "export function rankPaths(query: string) {\n  return query;\n}\n",
  "src/quick.ts": 'import { rankPaths } from "./rank";\n',
  "src/panel.ts": "rankPaths(q).slice(0, 50);\n",
  "docs/decisions.md": "# Decisions\n\n## Quick Open ranking\n\n`rankPaths` is pure.\n",
};

test("Links lists a code file's references and the notes that name it, and goes to them", async () => {
  const dir = path.join(WORK, `code-links-${Date.now()}`);
  for (const [name, text] of Object.entries(FILES)) {
    await fs.mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await fs.writeFile(path.join(dir, name), text);
  }
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1200,
    height: 800,
    modules: {
      "comonad-native": {
        "Folders.pick": () => null,
        "Launch.args": () => [dir],
        "Launch.cwd": () => "/",
      },
    },
    host: {},
  });
  try {
    await app.waitFor("id:file-tree");
    await app.press("id:file-tree >> text:src");
    await app.press("id:file-tree >> text:rank.ts");
    await app.waitFor("id:code-editor");
    await app.press("id:toggle-backlinks");
    await app.waitFor("id:reference:src/panel.ts");
    expect(app.texts()).toContain("References to rankPaths");
    expect(app.texts()).toContain("rankPaths(q).slice(0, 50);");
    expect(app.texts()).toContain("fn");
    expect(app.shows("id:reference:src/rank.ts")).toBe(false);
    await app.waitFor("id:note-mentions");
    expect(app.texts().join("")).toContain("docs/decisions.md · Quick Open ranking");
    await app.press("id:reference:src/panel.ts");
    await app.waitUntil(() => app.value("id:code-editor") === FILES["src/panel.ts"]);
  } finally {
    app.dispose();
    await removeCopy(dir);
  }
});
