// What vim mode shares across its editors: registers, `:set` options, the last
// search and change, marks per file, each window's focused editor and what a
// window can do for `:e`, `:q` and the jump list.

import { Clipboard, signal, untracked } from "nsh";
import { vimClipboard } from "../app/settings";
import type { VimController } from "./controller";
import type { Vim } from "./engine";
import { DEFAULT_OPTIONS, type VimOptions } from "./host";
import type { Pos } from "./buffer";
import { Registers } from "./registers";
import { writeClipboard } from "../app/clipboard";

export const registers = new Registers(
  { read: () => Clipboard.readText(), write: async (text) => void (await writeClipboard(text)) },
  () => untracked(vimClipboard),
);

/** The `:set` options, for this run of the app (reactive). */
export const vimOptions = signal<VimOptions>({ ...DEFAULT_OPTIONS });

type Memory = Pick<Vim, "lastSearch" | "lastFind" | "lastSubstitute" | "lastChange">;

let memory: Memory = { lastSearch: null, lastFind: null, lastSubstitute: null, lastChange: null };
const history: Vim["history"] = { ":": [], "/": [] };
const marks = new Map<string, Map<string, Pos>>();

/** Gives `vim`, the editor of `file`, what the others left. */
export function recall(vim: Vim, file: string): void {
  Object.assign(vim, memory);
  for (const key of [":", "/"] as const) vim.history[key].splice(0, vim.history[key].length, ...history[key]);
  for (const [name, at] of marks.get(file) ?? []) vim.marks.set(name, at);
  vim.options = { ...untracked(vimOptions) };
}

/** Keeps what `vim` did for the editors after it. */
export function remember(vim: Vim, file: string): void {
  memory = {
    lastSearch: vim.lastSearch,
    lastFind: vim.lastFind,
    lastSubstitute: vim.lastSubstitute,
    lastChange: vim.lastChange,
  };
  for (const key of [":", "/"] as const) history[key].splice(0, history[key].length, ...vim.history[key]);
  marks.set(file, new Map(vim.marks));
}

/** What a window does for vim's commands. */
export interface VimApp {
  /** Opens `path`, from the folder or from `from`'s directory; the reason when it did not. */
  openFile(path: string, from: string): Promise<string | null>;
  /** Closes the open file. */
  close(): void;
  /** Back or forward in the app's history. */
  history(delta: 1 | -1): void;
  /** A jump within `file`, for that history. */
  jumped(file: string, from: number, to: number): void;
  /** Escape with nothing of vim's to cancel. */
  escape(): void;
}

const apps = new Map<string, VimApp>();

export function setVimApp(scope: string, app: VimApp | null): void {
  if (app) apps.set(scope, app);
  else apps.delete(scope);
}

export function vimApp(scope: string): VimApp | null {
  return apps.get(scope) ?? null;
}

const focused = signal<ReadonlyMap<string, VimController>>(new Map());

/** The vim editor of `scope` with the keyboard focus (reactive). */
export function vimFocus(scope: string): VimController | null {
  return focused().get(scope) ?? null;
}

/** Says `controller` took (`on`) or lost the keyboard focus. */
export function setVimFocus(scope: string, controller: VimController, on: boolean): void {
  untracked(() => {
    const current = focused();
    if (on ? current.get(scope) === controller : current.get(scope) !== controller) return;
    const next = new Map(current);
    if (on) next.set(scope, controller);
    else next.delete(scope);
    focused.set(next);
  });
}

let wantFocus = false;

/** The next editor to open takes the focus: vim opened it. */
export function wantVimFocus(): void {
  wantFocus = true;
  // A file without an editor (an image) leaves nobody to take it.
  setTimeout(() => (wantFocus = false), 2000);
}

export function takeWantedFocus(): boolean {
  const wanted = wantFocus;
  wantFocus = false;
  return wanted;
}
