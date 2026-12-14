// The vim state machine. Keys go into a queue and an async loop reads them,
// so a command of several keys ("d2f,", "ysiw)") is written as it reads: wait
// for the next key and go on. Each time the queue runs dry the changes made
// are handed to the host as one edit, with the selections and the status.
//
// Macros are out of scope: `q` and `@` do nothing.

import { Vim as Native } from "comonad-native";
import type { FindQuery } from "../code/find";
import { Buffer, compare, maxPos, minPos, pos, type Pos, samePos } from "./buffer";
import { runCommandLine } from "./ex";
import { DEFAULT_OPTIONS, type Mode, type Selection, type VimHost, type VimOptions } from "./host";
import { isSpecial } from "./keys";
import { parseMotion, type Motion, searchFor } from "./motionKeys";
import { columnAt, firstNonBlank, lastColumn, nextColumn, prevColumn, virtualColumn, charClass, wordBackward } from "./motions";
import { runNormal } from "./normal";
import type { Registers } from "./registers";

export interface Cursor {
  head: Pos;
  anchor: Pos;
  /** The screen column `j` and `k` keep to; `Infinity` after `$`. */
  goal: number | null;
}

/** A key, or something to do once the keys before it are done. */
type Item = string | (() => void | Promise<void>);

/** What an insert session typed, for `.` and counts: relative to the cursor it began at. */
export interface InsertRecord {
  back: number;
  forward: number;
  text: string;
}

export interface Change {
  /** The register and keys of the command, without its count. */
  register: string;
  keys: string[];
  count: number;
  insert?: InsertRecord;
  /** A command made in visual mode: the size of the area it was on. */
  visual?: { mode: Mode; lines: number; column: number };
}

interface InsertSession {
  lines: string[];
  start: Pos;
  count: number;
  /** `o` and `O` repeat on new lines. */
  linewise: boolean;
  change: Change | null;
  /** The line was opened or cleared for this insert: left blank, it stays empty. */
  opened: boolean;
}

/** Keys that stand for a character in a command line or after `f`. */
export function charOf(key: string): string | null {
  if (key === "<Tab>") return "\t";
  if (key === "<CR>") return "\n";
  return isSpecial(key) ? null : key;
}

let nextSession = 0;

export class Vim {
  readonly buffer: Buffer;
  cursors: Cursor[] = [{ head: pos(0, 0), anchor: pos(0, 0), goal: null }];
  mode: Mode = "normal";
  options: VimOptions;
  /** The keys of the command being read, shown in the status. */
  typed: string[] = [];
  /** Marks, by their letter. */
  readonly marks = new Map<string, Pos>();
  /** An operator waits for its motion. */
  operatorPending = false;
  commandLine: string | null = null;
  message = "";
  error = false;
  lastFind: { kind: string; char: string } | null = null;
  lastSearch: { pattern: string; forward: boolean; wholeWord?: boolean } | null = null;
  /** The find bar's query as vim last set it, to notice the reader's own. */
  setQuery: FindQuery | null = null;
  lastSubstitute: string | null = null;
  lastChange: Change | null = null;
  lastVisual: { mode: Mode; anchor: Pos; head: Pos } | null = null;
  readonly history: { ":": string[]; "/": string[] } = { ":": [], "/": [] };
  private queue: Item[] = [];
  private wake: (() => void) | null = null;
  private idle: (() => void)[] = [];
  private busy = false;
  private nested = 0;
  private record: string[] = [];
  private insert: InsertSession | null = null;
  /** `ctrl+o` in insert mode: one normal command, then back. */
  private insertOnce = false;
  private replaced: (string | null)[] = [];
  private grouped = false;
  /** The command being run was let change the text. */
  private permitted = false;
  private rendered = "";
  private readonly session = `vim-${Date.now()}-${nextSession++}`;
  private loaded = -1;

  constructor(
    readonly host: VimHost,
    readonly registers: Registers,
    text: string,
    options: VimOptions = { ...DEFAULT_OPTIONS },
  ) {
    this.options = options;
    this.buffer = new Buffer(text);
    this.buffer.onSplice = (line, removed, added) => this.shiftMarks(line, removed, added);
    void this.run();
  }

  // ---- The key queue.

  /** Takes a key; resolves once it, and every key before it, is done. */
  key(key: string): Promise<void> {
    return this.keys([key]);
  }

  keys(keys: readonly string[]): Promise<void> {
    this.queue.push(...keys);
    const done = new Promise<void>((resolve) => this.idle.push(resolve));
    this.pump();
    return done;
  }

  private pump(): void {
    const wake = this.wake;
    this.wake = null;
    wake?.();
  }

  /** Keys (and what to do after them) that come before the ones waiting. */
  feed(items: Item[]): void {
    this.queue.unshift(...items);
  }

  /** The next key of the command being read. */
  async next(): Promise<string> {
    for (;;) {
      const item = this.queue.shift();
      if (item === undefined) {
        // Keys run by `:normal` that end inside a command leave it.
        if (this.nested > 0) return "<Esc>";
        this.flush();
        const waiting = this.idle;
        this.idle = [];
        for (const resolve of waiting) resolve();
        await new Promise<void>((resolve) => {
          this.wake = resolve;
          if (this.queue.length > 0) this.pump();
        });
        continue;
      }
      if (typeof item === "function") {
        await item();
        continue;
      }
      this.record.push(item);
      this.typed.push(item);
      return item;
    }
  }

  private async run(): Promise<void> {
    for (;;) {
      this.record = [];
      this.typed = [];
      this.operatorPending = false;
      const key = await this.next();
      this.permitted = false;
      try {
        await this.command(key);
      } catch (e) {
        this.fail(e instanceof Error ? e.message : String(e));
        this.commandLine = null;
      }
      // Each command is an edit of its own, and a step of undo.
      this.rest();
      this.done();
      this.flush();
    }
  }

  /** Runs `keys` as `:normal` does, from inside a command. */
  async runKeys(keys: readonly string[]): Promise<void> {
    const saved = { queue: this.queue, record: this.record, typed: this.typed };
    this.queue = [...keys];
    this.nested++;
    try {
      while (this.queue.length > 0) {
        this.record = [];
        this.typed = [];
        this.operatorPending = false;
        const key = await this.next();
        await this.command(key);
        this.rest();
      }
      if (this.mode === "insert" || this.mode === "replace") this.leaveInsert();
      else if (this.visual()) this.normal();
    } finally {
      this.nested--;
      this.queue = saved.queue;
      this.record = saved.record;
      this.typed = saved.typed;
    }
  }

  /** Between commands a normal mode cursor is on the text: not past a line, not after the last. */
  private rest(): void {
    if (this.mode !== "normal") return;
    for (const c of this.cursors) c.head = c.anchor = this.clamp(c.head);
  }

  private async command(key: string): Promise<void> {
    if (this.message) {
      this.message = "";
      this.error = false;
    }
    if (this.mode === "insert") return this.insertKey(key);
    if (this.mode === "replace") return this.replaceKey(key);
    const once = this.insertOnce;
    await runNormal(this, key);
    if (once && this.insertOnce && (this.mode as Mode) === "normal") {
      this.insertOnce = false;
      this.mode = "insert";
    }
  }

  // ---- What commands use.

  get cursor(): Cursor {
    return this.cursors[this.cursors.length - 1];
  }

  get head(): Pos {
    return this.cursor.head;
  }

  say(message: string): void {
    this.message = message;
    this.error = false;
  }

  fail(message: string): void {
    this.message = message;
    this.error = true;
  }

  visual(): boolean {
    return this.mode === "visual" || this.mode === "vline" || this.mode === "vblock";
  }

  /**
   * Whether the text can be changed, turning editing on for the command that
   * is about to change it; says why when it cannot.
   */
  async writable(): Promise<boolean> {
    // A command begun before editing was turned off does not turn it on again.
    if (this.buffer.frozen) return false;
    // Asked once a command: `:%normal` comes here for every line.
    if (this.permitted && this.host.editable()) return true;
    const why = await this.host.unlock();
    // Turned off while the answer was on its way.
    if (this.buffer.frozen) return false;
    this.permitted = why === null;
    if (why === null) return true;
    this.fail(why);
    return false;
  }

  /** Editing is being turned off: the commands under way change nothing more. */
  cancel(): void {
    this.buffer.frozen = true;
  }

  /**
   * Editing was turned off: back to normal mode. `text` is the editor's, which
   * stays; what a cancelled command changed and never handed over is dropped.
   */
  stop(text: string): void {
    this.buffer.frozen = false;
    if (this.buffer.text() !== text) {
      this.buffer.reset(text);
      this.cursors = this.cursors.map((c) => {
        const head = this.clamp(c.head);
        return { head, anchor: this.clamp(c.anchor), goal: null };
      });
      this.rendered = "";
      this.flush();
    }
    if (this.insert || this.insertOnce || this.mode === "insert" || this.mode === "replace") {
      // No count typed again, no blank line cleared: nothing changes a read-only text.
      if (this.insert) this.insert = { ...this.insert, count: 1, opened: false };
      this.leaveInsert();
      this.rest();
      this.flush();
    } else if (this.visual() || this.operatorPending || this.commandLine !== null || this.typed.length > 0) {
      // Leaves the command being read, or the selection.
      void this.key("<Esc>");
    }
  }

  group(): void {
    if (this.grouped) return;
    this.grouped = true;
    this.host.beginGroup();
  }

  /** `p` kept inside the text, on a character in normal mode. */
  clamp(p: Pos, mode: Mode = this.mode): Pos {
    const typing = mode === "insert" || mode === "replace";
    // Typing may stand on the empty line after the last newline; a command may not.
    const line = Math.max(0, Math.min(p.line, typing ? this.buffer.count - 1 : this.buffer.lastLine));
    const text = this.buffer.line(line);
    const limit = typing ? text.length : lastColumn(text);
    return pos(line, Math.max(0, Math.min(p.column, limit)));
  }

  setCursors(heads: readonly Pos[]): void {
    const out: Cursor[] = [];
    for (const head of heads) {
      const at = this.clamp(head);
      if (!out.some((c) => samePos(c.head, at))) out.push({ head: at, anchor: at, goal: null });
    }
    if (out.length > 0) this.cursors = out;
  }

  /** Drops cursors that came to stand on another. */
  setUnique(): void {
    if (this.cursors.length < 2) return;
    const primary = this.cursor;
    const rest = this.cursors.slice(0, -1).filter((c, i, all) => !samePos(c.head, primary.head) && all.findIndex((d) => samePos(c.head, d.head)) === i);
    this.cursors = [...rest, primary];
  }

  setCursor(head: Pos, goal: number | null = null): void {
    const at = this.clamp(head);
    this.cursors = [{ head: at, anchor: this.visual() ? this.cursor.anchor : at, goal }];
  }

  /** Back to normal mode, a caret at each selection's cursor. */
  normal(): void {
    if (this.visual()) this.lastVisual = { mode: this.mode, anchor: this.cursor.anchor, head: this.cursor.head };
    const block = this.mode === "vblock";
    this.mode = "normal";
    if (block) this.cursors = [this.cursor];
    for (const c of this.cursors) {
      c.head = this.clamp(c.head);
      c.anchor = c.head;
    }
  }

  private shiftMarks(line: number, removed: number, added: number): void {
    if (removed === added) return;
    for (const [name, at] of this.marks) {
      if (at.line >= line + removed) this.marks.set(name, pos(at.line + added - removed, at.column));
      else if (at.line >= line + added) this.marks.delete(name);
    }
  }

  // ---- The Rust side.

  /** The native session, holding the text as it is now. */
  async native(): Promise<string> {
    if (this.loaded !== this.buffer.version) {
      const version = this.buffer.version;
      await Native.load(this.session, this.buffer.text());
      this.loaded = version;
    }
    return this.session;
  }

  dispose(): void {
    Native.finish(this.session);
  }

  // ---- Following the editor.

  /**
   * Takes in another text put in place of this one (a reload, Take disk
   * version), in any mode: what was read from the old one is read again or
   * brought inside the new one.
   */
  reload(text: string): void {
    this.buffer.reset(text);
    const typing = this.mode === "insert" || this.mode === "replace";
    const inside = (p: Pos) => {
      const line = Math.min(p.line, this.buffer.count - 1);
      return pos(line, Math.min(p.column, this.buffer.line(line).length));
    };
    this.cursors = this.cursors.map(({ head, anchor }) => ({ head: this.clamp(head), anchor: this.clamp(anchor), goal: null }));
    for (const [name, at] of this.marks) this.marks.set(name, inside(at));
    if (this.lastVisual) {
      const { mode, anchor, head } = this.lastVisual;
      this.lastVisual = { mode, anchor: inside(anchor), head: inside(head) };
    }
    this.replaced = [];
    // An insert goes on in the new text: `.` repeats only what is typed from here.
    if (this.insert) {
      this.insert = { ...this.insert, lines: this.buffer.lines.slice(), start: this.head, count: 1, linewise: false, opened: false };
    }
    // The editor's carets are where the typing goes.
    if (typing) this.rendered = "";
  }

  /** Takes in text changed outside vim: typed in insert mode, continued, undone. */
  sync(text: string): void {
    const old = this.buffer.lines;
    this.buffer.reset(text);
    const now = this.buffer.lines;
    let same = 0;
    while (same < old.length && same < now.length && old[same] === now[same]) same++;
    if (old.length !== now.length) this.shiftMarks(same, Math.max(0, old.length - now.length), Math.max(0, now.length - old.length));
  }

  /** Takes in selections made outside vim: a click, a drag, keys in insert mode. */
  adopt(selections: readonly Selection[]): void {
    if (selections.length === 0 || this.key_(selections) === this.rendered) return;
    if (this.busy) return;
    if (this.mode === "insert" || this.mode === "replace") {
      this.cursors = selections.map((s) => ({ head: s.head, anchor: s.head, goal: null }));
    } else if (selections.every((s) => samePos(s.anchor, s.head))) {
      this.mode = "normal";
      this.cursors = [];
      this.cursors = selections.map((s) => {
        const at = this.clamp(s.head);
        return { head: at, anchor: at, goal: null };
      });
    } else {
      this.mode = "visual";
      this.cursors = selections.map((s) => {
        const forward = compare(s.anchor, s.head) < 0;
        const back = (p: Pos) => {
          if (p.column > 0) return pos(p.line, prevColumn(this.buffer.line(p.line), p.column));
          return p.line > 0 ? pos(p.line - 1, lastColumn(this.buffer.line(p.line - 1))) : p;
        };
        return {
          anchor: this.clamp(forward ? s.anchor : back(s.anchor), "visual"),
          head: this.clamp(forward ? back(s.head) : s.head, "visual"),
          goal: null,
        };
      });
    }
    this.rendered = this.key_(selections);
    this.status();
  }

  private key_(selections: readonly Selection[]): string {
    return selections.map((s) => `${s.anchor.line}:${s.anchor.column}-${s.head.line}:${s.head.column}`).join(",");
  }

  // ---- Showing the state.

  /** The selections the editor should show. */
  selections(): Selection[] {
    const buffer = this.buffer;
    const after = (p: Pos) => pos(p.line, Math.min(buffer.line(p.line).length, nextColumn(buffer.line(p.line), p.column)));
    if (this.mode === "visual") {
      return this.cursors.map(({ anchor, head }) =>
        compare(head, anchor) >= 0 ? { anchor, head: after(head) } : { anchor: after(anchor), head },
      );
    }
    if (this.mode === "vline") {
      return this.cursors.map(({ anchor, head }) => {
        const down = head.line >= anchor.line;
        return {
          anchor: pos(anchor.line, down ? 0 : buffer.line(anchor.line).length),
          head: pos(head.line, down ? buffer.line(head.line).length : 0),
        };
      });
    }
    if (this.mode === "vblock") return this.blockSelections();
    return this.cursors.map(({ head }) => ({ anchor: head, head }));
  }

  /** The screen columns a visual block spans. */
  blockColumns(): { from: number; to: number; top: number; bottom: number } {
    const { anchor, head, goal } = this.cursor;
    const tab = this.host.tabSize();
    const a = virtualColumn(this.buffer.line(anchor.line), anchor.column, tab);
    const h = goal ?? virtualColumn(this.buffer.line(head.line), head.column, tab);
    return {
      from: Math.min(a, h),
      to: h === Infinity ? Infinity : Math.max(a, h),
      top: Math.min(anchor.line, head.line),
      bottom: Math.max(anchor.line, head.line),
    };
  }

  private blockSelections(): Selection[] {
    const { from, to, top, bottom } = this.blockColumns();
    const tab = this.host.tabSize();
    const rows: Selection[] = [];
    for (let line = top; line <= bottom; line++) {
      const text = this.buffer.line(line);
      if (virtualColumn(text, text.length, tab) <= from && line !== this.head.line) continue;
      const start = columnAt(text, from, tab);
      const last = to === Infinity ? text.length : columnAt(text, to, tab);
      const end = Math.min(text.length, last < text.length ? nextColumn(text, last) : last);
      rows.push({ anchor: pos(line, start), head: pos(line, Math.max(start, end)) });
    }
    // The cursor's row last: it is the primary one.
    if (this.head.line === top) rows.reverse();
    return rows.length ? rows : [{ anchor: this.head, head: this.head }];
  }

  private status(): void {
    const cursors =
      this.mode === "insert"
        ? []
        : this.mode === "vblock"
          ? [this.head]
          : this.cursors.map((c) => c.head);
    this.host.status({
      mode: this.commandLine !== null ? "command" : this.operatorPending ? "operator" : this.mode,
      pending: this.commandLine === null && (this.operatorPending || this.typed.length > 0) && this.mode !== "insert" ? this.pendingText() : "",
      line: this.commandLine,
      message: this.message,
      error: this.error,
      cursors,
      options: { ...this.options },
    });
  }

  private pendingText(): string {
    return this.typed.map((k) => (k === " " ? "<Space>" : k)).join("");
  }

  /** Whether the command being read is finished (nothing left to show as pending). */
  done(): void {
    this.typed = [];
    this.operatorPending = false;
  }

  /** Hands what changed to the host. */
  flush(): void {
    // A cancelled command's changes and selections are not the editor's: see `stop`.
    if (!this.buffer.frozen) {
      const change = this.buffer.takeChange();
      if (change) this.host.edit(change);
      const selections = this.selections();
      const rendered = this.key_(selections);
      if (change || rendered !== this.rendered) {
        this.rendered = rendered;
        this.host.select(selections);
      }
    }
    if (this.grouped && this.queue.length === 0 && this.mode !== "insert" && this.mode !== "replace" && !this.insertOnce) {
      this.grouped = false;
      this.host.endGroup();
    }
    this.status();
  }

  /** Marks the engine as inside a key, so a selection event of its own is not taken for the reader's. */
  async settle<T>(run: () => Promise<T>): Promise<T> {
    this.busy = true;
    try {
      return await run();
    } finally {
      this.busy = false;
    }
  }

  // ---- Insert mode.

  /** Enters insert mode at the cursors, as `.` will repeat it. */
  startInsert(options: { count?: number; linewise?: boolean; change?: Change | null; opened?: boolean } = {}): void {
    this.group();
    this.mode = "insert";
    this.operatorPending = false;
    for (const c of this.cursors) c.anchor = c.head;
    this.insert = {
      lines: this.buffer.lines.slice(),
      start: this.head,
      count: options.count ?? 1,
      linewise: options.linewise ?? false,
      change: options.change === undefined ? this.change() : options.change,
      opened: options.opened ?? false,
    };
  }

  startReplace(count: number): void {
    this.startInsert({ count });
    this.mode = "replace";
    this.replaced = [];
  }

  /** The command being read, as `.` repeats it. */
  change(register = "", count = 1): Change {
    return { register, keys: [...this.record], count };
  }

  /** The keys of the command so far, for a repeat that leaves the count out. */
  keysFrom(start: number): string[] {
    return this.record.slice(start);
  }

  recorded(): number {
    return this.record.length;
  }

  /** What was typed since insert mode began, around the cursor it began at. */
  private typedSince(session: InsertSession): InsertRecord {
    const old = session.lines;
    const now = this.buffer.lines;
    const max = Math.min(old.length, now.length);
    let head = 0;
    while (head < max && old[head] === now[head]) head++;
    let tail = 0;
    while (tail < max - head && old[old.length - 1 - tail] === now[now.length - 1 - tail]) tail++;
    const startLine = Math.min(session.start.line, old.length - 1);
    head = Math.min(head, startLine, now.length - 1);
    tail = Math.max(0, Math.min(tail, old.length - 1 - startLine, now.length - 1 - head));
    const before = old.slice(head, old.length - tail).join("\n");
    const after = now.slice(head, now.length - tail).join("\n");
    let offset = session.start.column;
    for (let i = head; i < startLine; i++) offset += old[i].length + 1;
    const limit = Math.min(before.length, after.length);
    let prefix = 0;
    while (prefix < limit && before[prefix] === after[prefix]) prefix++;
    prefix = Math.min(prefix, offset);
    let suffix = 0;
    while (suffix < limit - prefix && before[before.length - 1 - suffix] === after[after.length - 1 - suffix]) suffix++;
    suffix = Math.min(suffix, before.length - offset);
    return {
      back: offset - prefix,
      forward: before.length - suffix - offset,
      text: after.slice(prefix, after.length - suffix),
    };
  }

  /** Types `record` at `at`; returns where the cursor ends. */
  applyInsert(at: Pos, record: InsertRecord): Pos {
    const move = (p: Pos, chars: number): Pos => {
      let { line, column } = p;
      while (chars < 0) {
        if (column >= -chars) return pos(line, column + chars);
        chars += column + 1;
        if (line === 0) return pos(0, 0);
        line--;
        column = this.buffer.line(line).length;
      }
      while (chars > 0) {
        const left = this.buffer.line(line).length - column;
        if (chars <= left || line === this.buffer.count - 1) return pos(line, column + Math.min(chars, left));
        chars -= left + 1;
        line++;
        column = 0;
      }
      return pos(line, column);
    };
    return this.buffer.replace(move(at, -record.back), move(at, record.forward), record.text);
  }

  leaveInsert(): void {
    const session = this.insert;
    this.insert = null;
    this.replaced = [];
    if (session) {
      const record = this.typedSince(session);
      if (session.opened && record.text.trim() === "") {
        for (const c of this.cursors) {
          if (this.buffer.line(c.head.line).trim() === "") {
            this.buffer.setLine(c.head.line, "");
            c.head = pos(c.head.line, 0);
          }
        }
      }
      // A count types it again: `3i-` is three dashes, `3o` three lines.
      for (let i = 1; i < session.count; i++) {
        const c = this.cursor;
        if (session.linewise) {
          const line = this.buffer.line(c.head.line);
          this.buffer.splice(c.head.line + 1, 0, [line]);
          c.head = pos(c.head.line + 1, c.head.column);
        } else {
          // `R` writes over what follows, each time too.
          const forward = this.mode === "replace" ? record.text.length : 0;
          c.head = this.applyInsert(c.head, { back: 0, forward, text: record.text });
        }
      }
      if (session.change) this.lastChange = { ...session.change, insert: record };
      this.marks.set("^", this.head);
      this.marks.set(".", this.head);
    }
    this.mode = "normal";
    this.insertOnce = false;
    const heads = this.cursors.map(({ head }) =>
      head.column > 0 ? pos(head.line, prevColumn(this.buffer.line(head.line), Math.min(head.column, this.buffer.line(head.line).length))) : head,
    );
    this.setCursors(heads);
    this.done();
  }

  /** Changes the text at every cursor, last first, each cursor following. */
  atCursors(apply: (head: Pos) => Pos): void {
    const order = [...this.cursors].sort((a, b) => compare(b.head, a.head));
    const done: { cursor: Cursor; line: number; tail: number }[] = [];
    for (const cursor of order) {
      const onSplice = this.buffer.onSplice;
      this.buffer.onSplice = (line, removed, added) => {
        onSplice?.(line, removed, added);
        for (const d of done) {
          if (d.line >= line + removed) d.line += added - removed;
          else if (d.line >= line) d.line = line + added - 1;
        }
      };
      const head = apply(cursor.head);
      this.buffer.onSplice = onSplice;
      done.push({ cursor, line: head.line, tail: this.buffer.line(head.line).length - head.column });
    }
    for (const d of done) {
      d.cursor.head = pos(d.line, Math.max(0, this.buffer.line(d.line).length - d.tail));
      d.cursor.anchor = d.cursor.head;
    }
  }

  private async insertKey(key: string): Promise<void> {
    this.done();
    const unit = this.host.indentUnit();
    if (key === "<Esc>" || key === "<C-c>") return this.leaveInsert();
    if (key === "<C-o>") {
      this.insertOnce = true;
      this.mode = "normal";
      this.setCursors(this.cursors.map((c) => c.head));
      return;
    }
    // Editing was turned off under this insert: a key does not turn it back on.
    if (!this.host.editable()) return;
    if (key === "<C-r>") {
      const name = charOf(await this.next());
      const register = name ? await this.registers.get(name) : null;
      if (register) this.atCursors((head) => this.buffer.insert(head, register.text));
      return;
    }
    if (key === "<C-w>") {
      this.atCursors((head) => {
        let from = head.column > 0 ? wordBackward(this.buffer, head, false) : pos(Math.max(0, head.line - 1), this.buffer.line(head.line - 1).length);
        if (from.line < head.line && head.column > 0) from = pos(head.line, 0);
        this.buffer.delete(from, head);
        return from;
      });
      return;
    }
    if (key === "<C-u>") {
      this.atCursors((head) => {
        const indent = firstNonBlank(this.buffer.line(head.line));
        const from = pos(head.line, head.column > indent ? indent : 0);
        this.buffer.delete(from, head);
        return from;
      });
      return;
    }
    // Typing and moving are the editor's own in the app; the engine does the
    // same for keys given to it (tests, `.` and `:normal`).
    if (key === "<BS>") {
      this.atCursors((head) => {
        const line = this.buffer.line(head.line);
        const from = head.column > 0 ? pos(head.line, prevColumn(line, head.column)) : head.line > 0 ? pos(head.line - 1, this.buffer.line(head.line - 1).length) : head;
        this.buffer.delete(from, head);
        return from;
      });
      return;
    }
    if (key === "<CR>") {
      this.atCursors((head) => {
        const indent = /^[ \t]*/.exec(this.buffer.line(head.line).slice(0, head.column))![0];
        return this.buffer.insert(head, "\n" + indent);
      });
      return;
    }
    if (key === "<Left>" || key === "<Right>" || key === "<Up>" || key === "<Down>") {
      for (const c of this.cursors) {
        const { line, column } = c.head;
        const to =
          key === "<Left>" ? pos(line, column - 1) : key === "<Right>" ? pos(line, column + 1) : pos(line + (key === "<Up>" ? -1 : 1), column);
        c.head = c.anchor = this.clamp(to, "insert");
      }
      return;
    }
    const char = key === "<Tab>" ? unit : charOf(key);
    if (char !== null) this.atCursors((head) => this.buffer.insert(head, char));
  }

  private async replaceKey(key: string): Promise<void> {
    this.done();
    if (key === "<Esc>" || key === "<C-c>") return this.leaveInsert();
    if (key === "<BS>") {
      const { head } = this.cursor;
      if (head.column === 0) return;
      const at = pos(head.line, head.column - 1);
      const old = this.replaced.pop();
      if (old !== undefined) this.buffer.replace(at, head, old ?? "");
      this.cursor.head = at;
      return;
    }
    if (key === "<CR>") {
      this.cursor.head = this.buffer.insert(this.head, "\n");
      return;
    }
    const char = key === "<Tab>" ? "\t" : charOf(key);
    if (char === null) return;
    const head = this.head;
    const line = this.buffer.line(head.line);
    const over = head.column < line.length ? nextColumn(line, head.column) : head.column;
    this.replaced.push(head.column < line.length ? line.slice(head.column, over) : null);
    this.cursor.head = this.buffer.replace(head, pos(head.line, over), char);
  }

  // ---- Reading a line: `:`, `/` and `?`.

  /** Reads a line typed after `prompt`; `null` when it is left. */
  async readLine(prompt: ":" | "/" | "?", initial = "", changed?: (text: string) => void): Promise<string | null> {
    const history = this.history[prompt === ":" ? ":" : "/"];
    let text = initial;
    let at = history.length;
    for (;;) {
      this.commandLine = prompt + text;
      const key = await this.next();
      if (key === "<Esc>" || key === "<C-c>") break;
      if (key === "<CR>") {
        this.commandLine = null;
        if (text && history[history.length - 1] !== text) history.push(text);
        if (history.length > 100) history.shift();
        return text;
      }
      if (key === "<BS>") {
        if (!text) break;
        text = text.slice(0, -1);
      } else if (key === "<C-u>") text = "";
      else if (key === "<C-w>") text = text.replace(/(\w+|[^\w\s]+)?\s*$/, "");
      else if (key === "<C-r>") {
        const name = charOf(await this.next());
        const register = name ? await this.registers.get(name) : null;
        text += register?.text.replace(/\n$/, "") ?? "";
      } else if (key === "<Up>" || key === "<Down>") {
        at = Math.max(0, Math.min(history.length, at + (key === "<Up>" ? -1 : 1)));
        text = history[at] ?? "";
      } else {
        const char = key === "<Tab>" ? "\t" : charOf(key);
        if (char !== null) text += char;
      }
      changed?.(text);
    }
    this.commandLine = null;
    return null;
  }

  async commandMode(initial: string): Promise<void> {
    const text = await this.readLine(":", initial);
    if (text !== null) await runCommandLine(this, text);
  }

  // ---- Undo.

  /** `u` and `ctrl+r`: the app's history; the cursor goes to what changed. */
  undo(redo: boolean, count: number): void {
    const old = this.buffer.lines;
    let text: string | null = null;
    for (let i = 0; i < count; i++) {
      const next = redo ? this.host.redo() : this.host.undo();
      if (next === null) break;
      text = next;
    }
    if (text === null) return this.say(redo ? "Already at newest change" : "Already at oldest change");
    this.sync(text);
    const now = this.buffer.lines;
    let line = 0;
    while (line < old.length - 1 && line < now.length - 1 && old[line] === now[line]) line++;
    let column = 0;
    const a = old[line] ?? "";
    const b = now[line] ?? "";
    while (column < a.length && column < b.length && a[column] === b[column]) column++;
    this.normal();
    this.setCursor(pos(line, a === b ? firstNonBlank(b) : column));
  }

  // ---- Repeating.

  /** `.`: the last change again, at the cursor, with `count` when one is given. */
  repeat(count: number | null): void {
    const change = this.lastChange;
    if (!change) return;
    const times = count ?? change.count;
    if (count !== null) change.count = count;
    const keys: Item[] = [];
    if (change.register) keys.push('"', change.register);
    if (times > 1 || count !== null) keys.push(...String(times));
    keys.push(...change.keys);
    if (change.visual) {
      const { mode, lines, column } = change.visual;
      const head = this.head;
      const last = Math.min(this.buffer.lastLine, head.line + lines);
      this.mode = mode;
      this.cursors = [
        { anchor: head, head: this.clamp(pos(last, lines === 0 ? head.column + column : column), mode), goal: null },
      ];
    }
    const insert = change.insert;
    if (insert) {
      keys.push(() => {
        if (this.mode !== "insert" && this.mode !== "replace") return;
        this.atCursors((head) => this.applyInsert(head, insert));
        this.leaveInsert();
      });
    }
    // The repeat keeps what it repeats, however its keys record themselves.
    keys.push(() => {
      this.lastChange = change;
    });
    this.group();
    this.feed(keys);
  }

  // ---- Motions for commands.

  async motion(key: string, count: number | null, operator: string | null): Promise<Motion | null> {
    return parseMotion(this, key, count, operator);
  }

  async search(pattern: string, forward: boolean, count: number, from: Pos, wholeWord = false): Promise<Pos | null> {
    return searchFor(this, pattern, forward, count, from, wholeWord);
  }

  /** The word under the cursor, or the next one in the line. */
  wordAt(at: Pos): { word: string; start: Pos; end: Pos } | null {
    const line = this.buffer.line(at.line);
    let i = at.column;
    while (i < line.length && charClass(line[i], false) !== 2) i++;
    if (i >= line.length) return null;
    let from = i;
    while (from > 0 && charClass(line[from - 1], false) === 2) from--;
    let to = i;
    while (to < line.length && charClass(line[to], false) === 2) to++;
    return { word: line.slice(from, to), start: pos(at.line, from), end: pos(at.line, to) };
  }

  /** The smaller and larger of the cursor's ends. */
  selected(cursor: Cursor = this.cursor): { start: Pos; end: Pos } {
    return { start: minPos(cursor.anchor, cursor.head), end: maxPos(cursor.anchor, cursor.head) };
  }
}
