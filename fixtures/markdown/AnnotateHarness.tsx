// A Markdown file in a rendered view of its own, with annotations kept in
// memory, for the tests that need a real window (`MarkdownAnnotate.test.tsx`
// with `--target macos`): there, the app's folder cannot be given as in a
// headless run. Under the view, the quotes of the annotations made, as stored.

import { host, mount, signal, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import fs from "fs/promises";
import { folderAnnotations } from "../../src/annotations/folder";
import { MarkdownView } from "../../src/markdown/MarkdownView";

// The file the test wrote for it, named by the launch parameter `file`.
const FILE = String(host.params.file ?? "");
const DIR = FILE.slice(0, FILE.lastIndexOf("/"));
const text = signal<string | null>(null);
void fs.readFile(FILE, "utf8").then((t) => text.set(t));
const notes = folderAnnotations(DIR, { dir: null, pollMs: 0 });

mount(() => (
  <Window id="main" title="Annotate">
    <View class="flex-1 bg-background">
      <If when={text()}>
        {(t) => <MarkdownView file={FILE} root={DIR} text={t()} changedLines={[]} path="doc.md" notes={notes} />}
      </If>
      <Text testID="harness-quotes" class="px-3 py-1 font-mono text-xs text-foreground">
        {notes
          .all()
          .map((a) => JSON.stringify(a.quote))
          .join("\n")}
      </Text>
    </View>
  </Window>
));
