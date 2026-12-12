import { test } from "nsh/test";
import { Vault } from "comonad-native";
import { OBSIDIAN_FIXTURE } from "../testing/testing";

test("debug suggest", async () => {
  const index = await Vault.index(OBSIDIAN_FIXTURE, "");
  for (const kind of ["note", "attachment", "path", "tag"]) {
    const found = await Vault.suggest(index.id, kind, kind === "tag" ? "sa" : kind === "note" ? "Alter" : "pic", 50, []);
    console.log(kind, found.map((f) => `${f.label} -> ${f.insertText}`));
  }
  console.log("anchors", await Vault.anchors(index.id, `${OBSIDIAN_FIXTURE}/Note.md`));
  Vault.close(index.id);
});
