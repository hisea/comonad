// One Markdown file's blocks, split as the source changes: the preview and
// the source's editing helpers share them, and a keystroke splits only the
// blocks around the edit (`splitMarkdownIncremental`), so a large note's
// preview follows within a keystroke's budget.

import { splitMarkdownIncremental, type MdBlock, type SplitState } from "./blocks";
import { stripObsidian } from "./obsidian";

/** The blocks of the Markdown text it was last given. */
export class MarkdownSplitter {
  private state: SplitState | null = null;

  /** The blocks of `text` as it is now. */
  blocks(text: string): MdBlock[] {
    const started = performance.now();
    const next = stripObsidian(text);
    this.state = splitMarkdownIncremental(this.state, next);
    if (text.length > 100_000) console.log("splitter ms", (performance.now() - started).toFixed(1));
    return this.state.blocks;
  }
}
