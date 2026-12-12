// A rendered Markdown file from `host.params`, with the highlighting the
// test asks for set before the view is made.

import { host, mount, signal, View } from "nsh";
import { Window } from "nsh/desktop";
import fs from "fs/promises";
import { MarkdownView } from "../../src/markdown/MarkdownView";
import { setThemeId, setHighlighter, type Highlighter } from "../../src/app/settings";

const FILE = String(host.params.file ?? "");
const ROOT = String(host.params.root ?? FILE.slice(0, FILE.lastIndexOf("/")));
setThemeId("comonad");
setHighlighter(String(host.params.engine ?? "nsh") as Highlighter);
const text = signal<string | null>(null);
void fs.readFile(FILE, "utf8").then((t) => text.set(t));

mount(() => (
  <Window id="main" title="Markdown highlighting">
    <View class="flex-1">
      <If when={text()}>{(t) => <MarkdownView file={FILE} root={ROOT} text={t()} changedLines={[]} />}</If>
    </View>
  </Window>
));
