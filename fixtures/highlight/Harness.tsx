// The highlighting spike in a window of its own, for its screenshots: on a
// real platform (`nsh test --target macos Highlight.test.tsx`) the app's
// folder cannot be given through a stand-in native module as a headless run
// can. This shows the real `CodeView` for one file from `host.params`.

import { host, mount, View } from "nsh";
import { Window } from "nsh/desktop";
import { CodeView } from "../../src/code/CodeView";
import { fileSession } from "../../src/files/session";
import { setHighlighter, type Highlighter } from "../../src/app/settings";

const FILE = String(host.params.file ?? "");
const ROOT = String(host.params.root ?? FILE.slice(0, FILE.lastIndexOf("/")));
const ENGINE = String(host.params.engine ?? "nsh") as Highlighter;
setHighlighter(ENGINE);

const session = fileSession(FILE);
// Markdown's rendered view is not the code view: its source is.
if (/\.(md|markdown)$/i.test(FILE)) session.setMode("source");

mount(() => (
  <Window id="main" title="Highlighting">
    <View class="flex-1 bg-background">
      <CodeView session={session} root={ROOT} />
    </View>
  </Window>
));
