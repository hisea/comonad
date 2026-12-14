// A host for the engine's tests: it holds the text as the editor would,
// applying each edit the engine sends, so a wrong edit shows as a wrong text.

import type { FindQuery } from "../code/find";
import { type LineChange, type Pos, pos } from "./buffer";
import { Vim } from "./engine";
import { type CommentTokens, DEFAULT_OPTIONS, type Selection, type VimHost, type VimStatus } from "./host";
import { parseKeys } from "./keys";
import type { TextRange } from "./objects";
import { Registers } from "./registers";

/** `text` with `change` applied. */
export function applyChange(text: string, change: LineChange): string {
  const offset = (p: Pos) => {
    let at = 0;
    for (let i = 0; i < p.line; i++) {
      const next = text.indexOf("\n", at);
      if (next < 0) throw new Error(`line ${p.line} is past the text`);
      at = next + 1;
    }
    return at + p.column;
  };
  return text.slice(0, offset(change.start)) + change.text + text.slice(offset(change.end));
}

export class TestHost implements VimHost {
  text: string;
  selections_: Selection[] = [];
  state: VimStatus | null = null;
  readOnly = false;
  clipboard = "";
  language: CommentTokens = { line: "//", block: ["/*", "*/"] };
  unit = "  ";
  visible = { top: 0, bottom: 19 };
  calls: string[] = [];
  highlighted: FindQuery | null = null;
  bar: FindQuery | null = null;
  object: TextRange | null = null;
  private past: string[] = [];
  private future: string[] = [];
  private grouping = false;
  private grouped = false;

  constructor(text: string) {
    this.text = text;
  }

  editable = () => !this.readOnly;
  unlock = async () => (this.readOnly ? "This view is read-only" : null);
  indentUnit = () => this.unit;
  tabSize = () => 4;
  comments = () => this.language;
  edit(change: LineChange): void {
    if (this.readOnly) throw new Error("edited a read-only view");
    if (!this.grouping || !this.grouped) this.past.push(this.text);
    this.grouped = this.grouping;
    this.future = [];
    this.text = applyChange(this.text, change);
  }
  select(selections: Selection[]): void {
    this.selections_ = selections;
  }
  status(status: VimStatus): void {
    this.state = status;
  }
  beginGroup(): void {
    this.grouping = true;
    this.grouped = false;
  }
  endGroup(): void {
    this.grouping = false;
  }
  undo(): string | null {
    const before = this.past.pop();
    if (before === undefined) return null;
    this.future.push(this.text);
    return (this.text = before);
  }
  redo(): string | null {
    const after = this.future.pop();
    if (after === undefined) return null;
    this.past.push(this.text);
    return (this.text = after);
  }
  visibleLines = () => this.visible;
  scroll(to: string, line: number): void {
    this.calls.push(`scroll ${to} ${line}`);
  }
  fold(command: string, line: number): void {
    this.calls.push(`fold ${command} ${line}`);
  }
  async save(): Promise<string | null> {
    if (this.readOnly) return "This view is read-only";
    this.calls.push("save");
    return null;
  }
  quit(discard: boolean): string | null {
    this.calls.push(discard ? "quit!" : "quit");
    return null;
  }
  async openFile(path: string): Promise<string | null> {
    this.calls.push(`open ${path}`);
    return null;
  }
  reload(): void {
    this.calls.push("reload");
  }
  history(delta: number): void {
    this.calls.push(`history ${delta}`);
  }
  jumped(from: number, to: number): void {
    this.calls.push(`jump ${from} ${to}`);
  }
  definition(at: Pos): void {
    this.calls.push(`definition ${at.line}:${at.column}`);
  }
  async textObject(kind: string, around: boolean): Promise<TextRange | null> {
    this.calls.push(`object ${kind} ${around}`);
    return this.object;
  }
  highlight(query: FindQuery | null): void {
    this.highlighted = query;
  }
  findQuery = () => this.bar;
  escape(): void {
    this.calls.push("escape");
  }
}

export interface Setup {
  host: TestHost;
  vim: Vim;
}

/** `text` with `|` where the cursor is, as the text and its position. */
export function parseCursor(marked: string): { text: string; at: Pos } {
  const i = marked.indexOf("|");
  if (i < 0) return { text: marked, at: pos(0, 0) };
  const before = marked.slice(0, i);
  const lines = before.split("\n");
  return { text: before + marked.slice(i + 1), at: pos(lines.length - 1, lines[lines.length - 1].length) };
}

export function setup(marked: string, adjust?: (host: TestHost) => void): Setup {
  const { text, at } = parseCursor(marked);
  const host = new TestHost(text);
  adjust?.(host);
  const registers = new Registers(
    {
      read: async () => host.clipboard,
      write: async (value) => void (host.clipboard = value),
    },
    () => true,
  );
  const vim = new Vim(host, registers, text, { ...DEFAULT_OPTIONS });
  vim.cursors = [{ head: at, anchor: at, goal: null }];
  return { host, vim };
}

/** The host's text with `|` at each cursor. */
export function marked({ host, vim }: Setup): string {
  const lines = host.text.split("\n");
  const cursors = [...vim.cursors].map((c) => c.head).sort((a, b) => b.line - a.line || b.column - a.column);
  for (const head of cursors) {
    const line = lines[head.line] ?? "";
    lines[head.line] = line.slice(0, head.column) + "|" + line.slice(head.column);
  }
  return lines.join("\n");
}

export async function type({ vim }: Setup, keys: string): Promise<void> {
  await vim.keys(parseKeys(keys));
}

/** Runs each row (keys, before, after); returns the rows that came out otherwise. */
export async function run(rows: readonly [keys: string, before: string, after: string][]): Promise<string[]> {
  const wrong: string[] = [];
  for (const [keys, before, after] of rows) {
    const state = setup(before);
    await type(state, keys);
    const got = marked(state);
    if (got !== after) wrong.push(`${keys} ${JSON.stringify(before)}: ${JSON.stringify(got)}, not ${JSON.stringify(after)}`);
  }
  return wrong;
}
