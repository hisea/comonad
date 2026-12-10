// The Mermaid fixture in a Markdown view of its own, for the tests that need
// a real window (`Mermaid.test.tsx` with `--target macos`): there, the app's
// folder cannot be given as in a headless run.

import { host, mount, signal, View } from "nsh";
import { Window } from "nsh/desktop";
import fs from "fs/promises";
import { DiagramEngineView } from "../../src/markdown/Diagram";
import { MarkdownView } from "../../src/markdown/MarkdownView";

// The file the test wrote for it, named by the launch parameter `file`.
const FILE = String(host.params.file ?? "");
const DIR = FILE.slice(0, FILE.lastIndexOf("/"));
const text = signal<string | null>(null);
void fs.readFile(FILE, "utf8").then((t) => text.set(t));

mount(() => (
  <Window id="main" title="Diagrams">
    <View class="flex-1">
      <DiagramEngineView />
      <If when={text()}>
        {(t) => <MarkdownView file={FILE} root={DIR} text={t()} changedLines={[]} />}
      </If>
    </View>
  </Window>
));
