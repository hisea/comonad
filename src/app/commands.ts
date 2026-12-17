// The app's commands: one registry serves the keyboard, the command palette
// and the View menu. A command says what it does, the keys that run it and
// when it applies; the palette only shows those that apply now.

import { type KeyBindingOptions, platform, signal, untracked } from "nsh";
import { fuzzyMatch } from "../search/fuzzy";
import { resetZoom, zoomIn, zoomOut } from "./zoom";

/** Zoom in: Command+=. */
export const ZOOM_IN_KEY = "mod+plus";
/** Command++ (Shift and the same key). */
export const ZOOM_IN_SHIFT_KEY = "mod+shift+plus";
export const ZOOM_OUT_KEY = "mod+minus";
export const RESET_ZOOM_KEY = "mod+0";

/** Where the history goes back and forward: ctrl+- on macOS, alt+left elsewhere (ctrl+- is zoom out there). */
export const BACK_KEY = platform.os === "macos" ? "ctrl+minus" : "alt+left";
export const FORWARD_KEY = platform.os === "macos" ? "ctrl+shift+minus" : "alt+right";

/** The command palette's key. */
export const PALETTE_KEY = "mod+shift+p";
/** The key the palette had before it moved to Command+Shift+P, kept as an alias. */
export const PALETTE_ALIAS_KEY = "mod+k";
/** Quick Open's key. */
export const QUICK_OPEN_KEY = "mod+p";
/** Open a folder. */
export const OPEN_FOLDER_KEY = "mod+o";

/** Switch to a recent folder. Off macOS not ctrl+r (vim's redo), nor ctrl+alt+r (the find bar's regex toggle). */
export const SWITCH_FOLDER_KEY = platform.os === "macos" ? "mod+r" : "ctrl+shift+r";

/** Open the Settings view. */
export const SETTINGS_KEY = "mod+,";

/** The most commands remembered as recently run. */
export const RECENT_COMMANDS_LIMIT = 20;

export interface AppCommand {
  id: string;
  title: string;
  category: string;
  /** The keystroke that runs it, as keymap names it; none for a command with no shortcut. */
  key?: string | null;
  /** The key as the palette and tooltips show it, when it is more than `key` (a chord such as `⌘K Z`). */
  displayKey?: string | null;
  /** The window a command belongs to, for a command each window registers in its own layout (focus mode). */
  windowId?: string;
  /** More words the palette's fuzzy query matches too. */
  keywords?: readonly string[];
  /** Kept out of the palette (a legacy alias still bound and listed in Settings). */
  hidden?: boolean;
  /** Whether the command applies now. Commands that do not are hidden, and their key does nothing. */
  when?: () => boolean;
  /** Whether running it puts it first among the recently run commands (default true). */
  remember?: boolean;
  /** Runs in `windowId`: the window whose key, menu item or palette row asked for it. */
  run: (windowId: string) => void | Promise<void>;
  /** How the key is bound (the app needs "always" in the editor, and overFocused for some keys). */
  keyOptions?: KeyBindingOptions;
  /** `"editor"`: bound only while the code view has the keyboard focus, so its keys never take over a field. */
  scope?: "editor";
  /** An editor command whose key is the editor's own while `when` is false: it is left unbound then, not consumed. */
  yields?: boolean;
}

/** A command that matched a query, and where it matched its title. */
export interface CommandMatch extends AppCommand {
  score: number;
  positions: number[];
}

/** The window a command belongs to; `null` for the commands every window has. */
export type CommandScope = string | null;

/** The scope of a command registered outside a window, and of the default window. */
export const MAIN_SCOPE = "main";

interface CommandEntry {
  command: AppCommand;
  scope: CommandScope;
}

/** The commands registered by the app, and the ones run lately. */
export class CommandRegistry {
  private readonly entries = signal<readonly CommandEntry[]>([]);
  private readonly recent = signal<readonly string[]>([]);
  private readonly generationSignal = signal(0);

  /** A number that changes whenever commands register or unregister. */
  generation(): number {
    return this.generationSignal();
  }

  /** Every registration, in the order it was registered. */
  all(): readonly AppCommand[] {
    return this.entries().map((entry) => entry.command);
  }

  /**
   * The commands `scope` has, each id once: the last registration of an id
   * wins, so a view that mounts over another replaces its commands. Commands
   * registered without a window belong to every window.
   */
  unique(scope: CommandScope = MAIN_SCOPE): AppCommand[] {
    const byId = new Map<string, AppCommand>();
    for (const entry of this.entries()) {
      if (entry.scope === null || entry.scope === scope) byId.set(entry.command.id, entry.command);
    }
    return [...byId.values()];
  }

  /** Every command once by id, across the windows: what the Keyboard Shortcuts part lists. */
  every(): AppCommand[] {
    const byId = new Map<string, AppCommand>();
    for (const entry of this.entries()) byId.set(entry.command.id, entry.command);
    return [...byId.values()];
  }

  /** The commands that apply now in `scope`. */
  visible(scope: CommandScope = MAIN_SCOPE): AppCommand[] {
    return this.unique(scope).filter((command) => !command.hidden && (command.when?.() ?? true));
  }

  /** The ids of the commands run lately, most recent first. */
  recentIds(): readonly string[] {
    return this.recent();
  }

  /** Adds commands to `scope` (or to each command's own window), and returns a function that removes them again. */
  register(commands: readonly AppCommand[], scope?: CommandScope): () => void {
    if (commands.length === 0) return () => {};
    const added = commands.map((command) => ({ command, scope: scope !== undefined ? scope : (command.windowId ?? null) }));
    // Views register as they mount, inside the pass that renders them: adding
    // to the registry is a step of its own, which that pass must not follow.
    const change = (next: (current: readonly CommandEntry[]) => readonly CommandEntry[]) =>
      untracked(() => {
        this.entries.update(next);
        this.generationSignal.update((n) => n + 1);
      });
    change((current) => [...current, ...added]);
    const set = new Set(added);
    return () => change((current) => current.filter((entry) => !set.has(entry)));
  }

  /** Runs `id` in `scope` when it applies now; says whether it did. */
  run(id: string, scope: CommandScope = MAIN_SCOPE): boolean {
    const command = this.unique(scope).find((entry) => entry.id === id);
    if (!command) return false;
    return this.runCommand(command, scope);
  }

  /** Runs `command` in `scope` when it applies now; says whether it did. */
  runCommand(command: AppCommand, scope: CommandScope = MAIN_SCOPE): boolean {
    if (!(command.when?.() ?? true)) return false;
    if (command.remember !== false) this.remember(command.id);
    void command.run(scope ?? MAIN_SCOPE);
    return true;
  }

  /** Puts `id` first among the commands run lately. */
  remember(id: string): void {
    this.recent.update((ids) => [id, ...ids.filter((other) => other !== id)].slice(0, RECENT_COMMANDS_LIMIT));
  }
}

/** The app's commands. */
export const commands = new CommandRegistry();

/**
 * Registers `list` in `scope`. Their keys are bound by the keybindings layer
 * in `App`, which applies the user's keybindings.json over the defaults and
 * only binds the editor's keys while a code view has the keyboard focus. The
 * returned function removes the commands.
 */
export function bindCommands(list: readonly AppCommand[], scope: CommandScope = MAIN_SCOPE): () => void {
  return commands.register(list, scope);
}

function better(a: CommandMatch, b: CommandMatch): boolean {
  if (a.score !== b.score) return a.score > b.score;
  if (a.title.length !== b.title.length) return a.title.length < b.title.length;
  return a.title < b.title;
}

function matchCommand(query: string, command: AppCommand): CommandMatch | null {
  const title = fuzzyMatch(query, command.title);
  let score = title?.score ?? -1;
  let positions = title?.positions ?? [];
  for (const word of command.keywords ?? []) {
    const match = fuzzyMatch(query, word);
    if (match && match.score > score) {
      score = match.score;
      positions = title?.positions ?? [];
    }
  }
  return score < 0 ? null : { ...command, score, positions };
}

/**
 * The commands for `query`: fuzzy matched against their titles and keywords,
 * best first. With no query, the commands run lately come first, then the
 * rest by title.
 */
export function matchingCommands(
  query: string,
  list: readonly AppCommand[],
  recent: readonly string[] = [],
): CommandMatch[] {
  if (query.length === 0) {
    const rank = new Map(recent.map((id, i) => [id, i]));
    return [...list]
      .sort((a, b) => {
        const ra = rank.get(a.id);
        const rb = rank.get(b.id);
        if (ra !== undefined || rb !== undefined) {
          if (ra === undefined) return 1;
          if (rb === undefined) return -1;
          return ra - rb;
        }
        return a.title < b.title ? -1 : a.title > b.title ? 1 : 0;
      })
      .map((command) => ({ ...command, score: 0, positions: [] }));
  }
  return list
    .map((command) => matchCommand(query, command))
    .filter((match): match is CommandMatch => match !== null)
    .sort((a, b) => (better(a, b) ? -1 : better(b, a) ? 1 : 0));
}

/** The commands the View menu shows. */
export const ZOOM_COMMANDS: readonly AppCommand[] = [
  { id: "zoom-in", title: "Zoom in", category: "View", key: ZOOM_IN_KEY, run: zoomIn },
  { id: "zoom-out", title: "Zoom out", category: "View", key: ZOOM_OUT_KEY, run: zoomOut },
  { id: "zoom-reset", title: "Reset zoom", category: "View", key: RESET_ZOOM_KEY, run: resetZoom },
];
