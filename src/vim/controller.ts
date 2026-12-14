// One editor under vim: the engine's host over an nsh `Editor`. Keys are taken
// one at a time; before each, the engine catches up with what the reader did
// in the editor (typed text, a click), and after it, a group of undo steps is
// closed once the editor has reported its changes.

import { computed, signal, untracked } from "nsh";
import type { EditorRef } from "nsh/base";
import type { FindQuery } from "../code/find";
import { indentUnit } from "../markdown/editing";
import type { LineChange, Pos } from "./buffer";
import { commentTokens } from "./comments";
import { Vim } from "./engine";
import type { Selection, VimHost, VimOptions, VimStatus } from "./host";
import { matchMapping, type MappingAction, type VimMapping } from "./mappings";
import type { TextRange } from "./objects";
import { commands } from "../app/commands";
import { recall, registers, remember, setVimFocus, vimApp, vimOptions } from "./store";

/** The file behind an editor that can be changed. */
export interface VimFile {
  value(): string;
  unsaved(): boolean;
  save(): Promise<boolean>;
  discard(): void;
  undo(): boolean;
  redo(): boolean;
  beginGroup(): void;
  endGroup(): void;
}

/** The view an editor is in. */
export interface VimSurface {
  scope: string;
  file: string;
  editor(): EditorRef | undefined;
  /** The editor's text, as it last told it. */
  text(): string;
  editable(): boolean;
  /** Turns editing on if it is off; why the text may not be changed here, when it may not. */
  unlock(): Promise<string | null>;
  /** Puts `value` into the editor. */
  show(value: string): void;
  history: VimFile | null;
  /** The lines in view. */
  visibleLines(): { top: number; bottom: number };
  lineHeight(): number;
  highlight(query: FindQuery | null): void;
  findQuery(): FindQuery | null;
  definition(at: Pos): void;
  /** `false` where a jump is no place of the app's history (a diff). */
  tracksJumps?: boolean;
  /** Closes what the view has open over the text (the find bar); whether there was one. */
  dismiss?(): boolean;
  /** Vim is about to move far in this view. */
  jumped?(): void;
  textObject(kind: "function" | "class" | "argument", around: boolean, at: Pos): Promise<TextRange | null>;
}

const TAB_SIZE = 4;

/** How long a chord waits for its next key. */
const CHORD_MS = 1000;

export class VimController implements VimHost {
  readonly vim: Vim;
  /** What the status line shows (reactive). */
  readonly shown = signal<VimStatus | null>(null);
  /** Insert mode: the editor takes the typing (reactive). */
  readonly inserting = computed(() => this.shown()?.mode === "insert");
  private chain: Promise<unknown> = Promise.resolve();
  private stale = false;
  private reloaded = false;
  private echoes = 0;
  private ending = false;
  private unit: string | null = null;
  private disposed = false;

  constructor(readonly surface: VimSurface) {
    this.vim = new Vim(this, registers, surface.text(), { ...untracked(vimOptions) });
    recall(this.vim, surface.file);
    this.shown.set({
      mode: "normal",
      pending: "",
      line: null,
      message: "",
      error: false,
      cursors: [{ line: 0, column: 0 }],
      options: this.vim.options,
    });
  }

  /** The user's mappings, as the key layer read them. */
  mappings: readonly VimMapping[] = [];
  private chord: { stroke: string; key: string | null }[] = [];
  private chordTimer: ReturnType<typeof setTimeout> | undefined;

  /** A keystroke of the key layer: part of a mapping, or vim's `key`. */
  press(stroke: string, key: string | null): void {
    const mode = untracked(this.shown)?.mode ?? "normal";
    const insert = mode === "insert";
    // What is typed on the command line, or as a command's argument, is not mapped.
    const argument = this.chord.length === 0 && (untracked(this.shown)?.pending ?? "") !== "";
    const mapped = mode === "command" || argument || this.mappings.length === 0 ? null : mode;
    let pressed = [...this.chord, { stroke, key }];
    let found = mapped === null ? null : matchMapping(this.mappings, pressed.map((p) => p.stroke), mapped);
    if (!found?.exact && !found?.longer && this.chord.length > 0) {
      this.endChord(insert);
      pressed = [{ stroke, key }];
      found = mapped === null ? null : matchMapping(this.mappings, [stroke], mapped);
    }
    clearTimeout(this.chordTimer);
    if (found?.exact) {
      this.chord = [];
      void this.run(found.exact.action, insert ? pressed.slice(0, -1).map((p) => p.key) : []);
      return;
    }
    if (found?.longer) {
      this.chord = pressed;
      if (insert) this.type(key);
      this.chordTimer = setTimeout(() => this.endChord(insert), CHORD_MS);
      return;
    }
    if (insert) this.type(key);
    else if (key !== null) void this.key(key);
  }

  /** A chord left unfinished: its keys are vim's after all (in insert mode they were typed). */
  private endChord(insert: boolean): void {
    clearTimeout(this.chordTimer);
    const held = this.chord;
    this.chord = [];
    if (insert) return;
    for (const { key } of held) if (key !== null) void this.key(key);
  }

  /** In insert mode, a key vim bound that is not its own still types. */
  private type(key: string | null): void {
    if (key === null) return;
    if (key.length === 1) this.surface.editor()?.insert(key);
    else void this.key(key);
  }

  /** Runs a mapping, first taking back what its earlier keys typed. */
  private async run(action: MappingAction, typed: readonly (string | null)[]): Promise<void> {
    const text = typed.filter((key): key is string => key !== null && key.length === 1).join("");
    if (text) {
      await this.enqueue(() => this.follow());
      const { line, column } = this.vim.head;
      // Something else was typed in between: it was no chord.
      if (!this.vim.buffer.line(line).slice(0, column).endsWith(text)) return;
      for (let i = 0; i < text.length; i++) await this.key("<BS>");
    }
    if ("command" in action) {
      const command = commands.unique(this.surface.scope).find((c) => c.id === action.command);
      if (command) commands.runCommand(command, this.surface.scope);
      return;
    }
    for (const key of action.keys) await this.key(key);
  }

  /** Takes a key, after the ones before it. */
  key(key: string): Promise<void> {
    return this.enqueue(async () => {
      await this.follow();
      await this.vim.key(key);
      await this.closeGroup();
      remember(this.vim, this.surface.file);
    });
  }

  /** Editing was turned off (the pencil, the Edit key): vim is in normal mode again. */
  lock(): Promise<void> {
    // At once: a command still running (a search in Rust) changes nothing more.
    this.vim.cancel();
    return this.enqueue(async () => {
      await this.follow();
      this.vim.stop(this.surface.text());
      await this.closeGroup();
      remember(this.vim, this.surface.file);
    });
  }

  /** The editor reported new text. */
  changed(): void {
    if (this.echoes > 0) this.echoes--;
    else this.stale = true;
  }

  /** The view put another text in the editor: a reload, Take disk version. */
  replaced(): void {
    this.stale = this.reloaded = true;
  }

  /** Whether the text the editor reports next is vim's own edit coming back. */
  get echoing(): boolean {
    return this.echoes > 0;
  }

  /** The selections moved; vim looks once the events at hand are in. */
  selectionChanged(): void {
    void this.enqueue(() => this.follow());
  }

  focus(on: boolean): void {
    setVimFocus(this.surface.scope, this, on);
    if (on) this.selectionChanged();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.focus(false);
    remember(this.vim, this.surface.file);
    this.surface.highlight(null);
    this.surface.history?.endGroup();
    this.vim.dispose();
  }

  private enqueue(run: () => Promise<void>): Promise<void> {
    const next = this.chain.then(() => (this.disposed ? undefined : run()));
    this.chain = next.catch((e) => console.warn("vim", e));
    return this.chain as Promise<void>;
  }

  /** Takes in what changed in the editor since vim last looked. */
  private async follow(): Promise<void> {
    const editor = this.surface.editor();
    if (!editor) return;
    const selections = await editor.selections();
    // Every report of vim's own edits is in by now.
    this.echoes = 0;
    if (this.stale) {
      this.stale = false;
      if (this.reloaded) {
        this.reloaded = false;
        this.unit = null;
        this.vim.reload(this.surface.text());
      } else this.vim.sync(this.surface.text());
    }
    this.vim.options = { ...untracked(vimOptions) };
    this.vim.adopt(selections);
  }

  private async closeGroup(): Promise<void> {
    if (!this.ending) return;
    this.ending = false;
    // The history hears of the last edit before the group closes.
    await this.surface.editor()?.selections();
    this.surface.history?.endGroup();
  }

  // ---- The engine's host.

  editable(): boolean {
    return this.surface.history !== null && this.surface.editable();
  }

  unlock(): Promise<string | null> {
    return this.surface.unlock();
  }

  indentUnit(): string {
    this.unit ??= indentUnit(this.surface.text());
    return this.unit;
  }

  tabSize(): number {
    return TAB_SIZE;
  }

  comments() {
    return commentTokens(this.surface.file);
  }

  edit(change: LineChange): void {
    this.echoes++;
    this.surface.editor()?.edit([{ range: { start: change.start, end: change.end }, text: change.text }]);
  }

  select(selections: Selection[]): void {
    this.surface.editor()?.setSelections(selections);
  }

  status(status: VimStatus): void {
    this.shown.set(status);
    const now = untracked(vimOptions);
    const next = status.options;
    if ((Object.keys(next) as (keyof VimOptions)[]).some((name) => next[name] !== now[name])) vimOptions.set(next);
  }

  beginGroup(): void {
    this.ending = false;
    this.surface.history?.beginGroup();
  }

  endGroup(): void {
    this.ending = true;
  }

  undo(): string | null {
    return this.step((history) => history.undo());
  }

  redo(): string | null {
    return this.step((history) => history.redo());
  }

  private step(move: (history: VimFile) => boolean): string | null {
    const history = this.surface.history;
    if (!history || !move(history)) return null;
    const value = history.value();
    this.surface.show(value);
    this.stale = this.reloaded = false;
    return value;
  }

  visibleLines(): { top: number; bottom: number } {
    return this.surface.visibleLines();
  }

  scroll(to: "top" | "center" | "bottom", line: number): void {
    const { top, bottom } = this.surface.visibleLines();
    const rows = Math.max(2, bottom - top);
    const first = to === "top" ? line : to === "center" ? line - Math.floor(rows / 2) : line - rows + 1;
    // After the caret is placed, which scrolls on its own.
    setTimeout(() => {
      const editor = this.surface.editor();
      if (!editor) return;
      void editor
        .scrollOffset()
        .then((offset) => editor.setScrollOffset({ x: offset.x, y: Math.max(0, first * this.surface.lineHeight()) }))
        .catch(() => {});
    }, 0);
  }

  fold(command: "fold" | "unfold" | "toggle" | "foldAll" | "unfoldAll", line: number): void {
    const editor = this.surface.editor();
    if (!editor) return;
    if (command === "fold") editor.fold(line);
    else if (command === "unfold") editor.unfold(line);
    else if (command === "foldAll") editor.foldLevel(1);
    else if (command === "unfoldAll") editor.setFolds([]);
    else {
      void editor.folds().then((folds) => {
        if (folds.some((f) => f.startLine === line)) editor.unfold(line);
        else editor.fold(line);
      });
    }
  }

  async save(): Promise<string | null> {
    // A diff and a branch have no file to write, and never become editable.
    const history = this.surface.history;
    if (!history) return (await this.surface.unlock()) ?? "This view is read-only";
    // With editing off, edits not yet saved still are, as with the Save key.
    return (await history.save()) ? null : "Not saved";
  }

  quit(discard: boolean): string | null {
    const history = this.surface.history;
    if (history?.unsaved()) {
      if (!discard) return "No write since last change (add ! to override)";
      history.discard();
    }
    vimApp(this.surface.scope)?.close();
    return null;
  }

  openFile(path: string): Promise<string | null> {
    const app = vimApp(this.surface.scope);
    return app ? app.openFile(path, this.surface.file) : Promise.resolve("No file can be opened here");
  }

  reload(): void {
    const history = this.surface.history;
    if (!history) return;
    history.discard();
    const value = history.value();
    this.surface.show(value);
    this.stale = this.reloaded = false;
    this.unit = null;
    this.vim.reload(value);
  }

  history(delta: 1 | -1): void {
    vimApp(this.surface.scope)?.history(delta);
  }

  jumped(from: number, to: number): void {
    if (this.surface.tracksJumps === false) return;
    this.surface.jumped?.();
    vimApp(this.surface.scope)?.jumped(this.surface.file, from, to);
  }

  definition(at: Pos): void {
    this.surface.definition(at);
  }

  textObject(kind: "function" | "class" | "argument", around: boolean, at: Pos): Promise<TextRange | null> {
    return this.surface.textObject(kind, around, at);
  }

  highlight(query: FindQuery | null): void {
    this.surface.highlight(query);
  }

  findQuery(): FindQuery | null {
    return this.surface.findQuery();
  }

  escape(): void {
    if (this.surface.dismiss?.()) return;
    vimApp(this.surface.scope)?.escape();
  }
}
