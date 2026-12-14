// What the vim engine asks of the app around it: the editor's text and view,
// the file's commands and the find bar. The engine is otherwise free of UI,
// so its tests run it against a host of their own.

import type { FindQuery } from "../code/find";
import type { LineChange, Pos } from "./buffer";
import type { TextRange } from "./objects";

/** A selection as the editor draws it: from `anchor` to the caret at `head`. */
export interface Selection {
  anchor: Pos;
  head: Pos;
}

export type Mode = "normal" | "insert" | "replace" | "visual" | "vline" | "vblock";

/** What the status line shows. */
export interface VimStatus {
  /** The mode, or `operator` while one waits for its motion and `command` while a line is typed. */
  mode: Mode | "operator" | "command";
  /** The keys of a command not complete yet. */
  pending: string;
  /** The command or search line being typed, with its `:`, `/` or `?`. */
  line: string | null;
  message: string;
  error: boolean;
  /** The cells the block cursor covers: the cursor's character in each selection. */
  cursors: readonly Pos[];
  options: VimOptions;
}

export interface VimOptions {
  number: boolean;
  relativenumber: boolean;
  ignorecase: boolean;
  smartcase: boolean;
  /** `null` until set: the file's own way (Markdown wraps, code does not). */
  wrap: boolean | null;
}

export const DEFAULT_OPTIONS: VimOptions = {
  number: true,
  relativenumber: false,
  ignorecase: true,
  smartcase: true,
  wrap: null,
};

/** How a comment is written in a language. */
export interface CommentTokens {
  line?: string;
  block?: [string, string];
}

export interface VimHost {
  /** The text can be changed now. */
  editable(): boolean;
  /**
   * Turns editing on, as the Edit key does, if it is off; why the text may not
   * be changed, when it may not (editing on or off).
   */
  unlock(): Promise<string | null>;
  /** The indentation of one level. */
  indentUnit(): string;
  tabSize(): number;
  comments(): CommentTokens;
  /** Replaces part of the editor's text, as one edit. */
  edit(change: LineChange): void;
  select(selections: Selection[]): void;
  status(status: VimStatus): void;
  /** Changes until `endGroup` are one step of undo. */
  beginGroup(): void;
  endGroup(): void;
  /** Takes one step back or does it again; the text after, or `null` when there is none. */
  undo(): string | null;
  redo(): string | null;
  /** The lines in view. */
  visibleLines(): { top: number; bottom: number };
  /** Scrolls so `line` is at the top, middle or bottom, or by `rows`. */
  scroll(to: "top" | "center" | "bottom", line: number): void;
  fold(command: "fold" | "unfold" | "toggle" | "foldAll" | "unfoldAll", line: number): void;
  /** Writes the file; why it did not. */
  save(): Promise<string | null>;
  /** Closes the file; with `discard`, its unsaved edits go. The reason when it did not. */
  quit(discard: boolean): string | null;
  /** Opens a file by its path, from the folder or the file's own; the reason when it did not. */
  openFile(path: string): Promise<string | null>;
  /** Shows the disk's text again, dropping unsaved edits. */
  reload(): void;
  /** Goes back or forward in the app's history of places. */
  history(delta: 1 | -1): void;
  /** A jump within the file, for the app's history. */
  jumped(from: number, to: number): void;
  definition(at: Pos): void;
  /** A tree-sitter text object around `at`: `function`, `class` or `argument`. */
  textObject(kind: "function" | "class" | "argument", around: boolean, at: Pos): Promise<TextRange | null>;
  /** Highlights a search as the find bar does; `null` takes the highlight away. */
  highlight(query: FindQuery | null): void;
  /** What the find bar looks for now, when it is open. */
  findQuery(): FindQuery | null;
  /** Escape with nothing of vim's to cancel. */
  escape(): void;
}
