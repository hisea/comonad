import fs from "fs/promises";
import { open, test, WORK } from "../testing/testing";

test("probe", async () => {
  const folder = `${WORK}/probe-${Date.now()}`;
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(`${folder}/a.ts`, 'const v00000 = "s00000";\nconst v00001 = "s00001";\n');
  await fs.writeFile(`${folder}/n.md`, "---\ntitle: a\n---\n\n## h00004 标题\n> h00005 引用：**重要** 内容\n- [link](https://example.com/x) `h00006`\n");
  const app = await open("../App.tsx", { platform: "macos", width: 1100, height: 800, colorScheme: "dark", modules: { "comonad-native": { "Folders.pick": () => null, "Launch.args": () => [folder], "Launch.cwd": () => "/" } } });
  for (const [file, sels] of [["a.ts", ['const v00000 = "s00000";', "const >> nth=1", " v00000 ", '"s00000"', "s00000", "v00001"]], ["n.md", ["## h00004 标题", "h00004 标题", "## ", "> h00005 引用：**重要** 内容", "h00006", "`h00006`", "title"]]] as const) {
    await app.press(`text:${file}`);
    if (file === "n.md") await app.press("id:view-source");
    await app.waitFor("id:code-editor");
    await app.wait(800);
    for (const s of sels) {
      const sel = `id:code-editor >> text:${s}`;
      console.log(s, "=>", app.shows(sel) ? app.spanStyle(sel.includes("nth") ? sel : sel + " >> nth=0").color : "none");
    }
  }
});
