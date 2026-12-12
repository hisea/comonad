// A rendered code block with inline annotation content, for the experimental
// highlighter's renderer: the content must survive even though the renderer
// normally draws its own token spans.

import { mount, View } from "nsh";
import { TextView } from "nsh/base";
import { Window } from "nsh/desktop";
import { HighlightedCodeBlock } from "../../src/markdown/HighlightedCodeBlock";
import { setThemeId, setHighlighter } from "../../src/app/settings";

setThemeId("comonad");
setHighlighter("giallo");

const document = {
  blocks: [
    {
      type: "codeBlock" as const,
      language: "rust",
      code: "fn main() {}",
      content: [
        {
          type: "textStyle" as const,
          color: "#ff0000",
          content: [
            {
              type: "strikethrough" as const,
              content: [{ type: "text" as const, text: "fn" }],
            },
          ],
        },
        { type: "text" as const, text: " main() {}" },
      ],
    },
  ],
};

mount(() => (
  <Window id="main" title="Code block highlighting">
    <View class="flex-1">
      <TextView
        document={document}
        renderCodeBlock={(block) => <HighlightedCodeBlock block={block} file="block.rs" />}
      />
    </View>
  </Window>
));
