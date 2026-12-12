// The app's commands: one registry serves the keyboard, the command palette
// and the View menu. A command says what it does, the keys that run it and
// when it applies; the palette only shows those that apply now.

import { keymap, type KeyBindingOptions, platform, signal } from "nsh";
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
  /** Whether the command applies now. Commands that do not are hidden, and their key does nothing. */
  when?: () => boolean;
  /** Whether running it puts it first among the recently run commands (default true). */
  remember?: boolean;
  run: () => void | Promise<void>;
  /** How the key is bound (the app needs "always" in the editor, and overFocused for some keys). */
  keyOptions?: KeyBindingOptions;
}

/** A command that matched a query, and where it matched its title. */
export interface CommandMatch extends AppCommand {
  score: number;
  positions: number[];
}

/** The commands registered by the app, and the ones run lately. */
export class CommandRegistry {
  private readonly entries = signal<readonly AppCommand[]>([]);
  private readonly recent = signal<readonly string[]>([]);

  /** Every command, in the order it was registered. */
  all(): readonly AppCommand[] {
    return this.entries();
  }

  /** The commands that apply now, in the window `windowId` when given (window-scoped commands of other windows are left out). */
  visible(windowId?: string): AppCommand[] {
    return this.entries().filter(
      (command) =>
        (windowId === undefined || command.windowId === undefined || command.windowId === windowId) &&
        (command.when?.() ?? true),
    );
  }

  /** The ids of the commands run lately, most recent first. */
  recentIds(): readonly string[] {
    return this.recent();
  }

  /** Adds commands, and returns a function that removes them again. */
  register(commands: readonly AppCommand[]): () => void {
    if (commands.length === 0) return () => {};
    this.entries.update((current) => [...current, ...commands]);
    const added = new Set(commands);
    return () => this.entries.update((current) => current.filter((command) => !added.has(command)));
  }

  /** Runs `id` when it applies now, in `windowId`'s registration when it has one; says whether it did. */
  run(id: string, windowId?: string): boolean {
    const candidates = this.entries().filter((entry) => entry.id === id);
    const command =
      (windowId === undefined ? undefined : candidates.find((entry) => entry.windowId === windowId)) ?? candidates[0];
    if (!command || !(command.when?.() ?? true)) return false;
    if (command.remember !== false) this.remember(id);
    void command.run();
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
 * Registers `list` and binds its keys. The key runs the command only while it
 * applies. The returned function removes both.
 */
export function bindCommands(list: readonly AppCommand[]): () => void {
  const unregister = commands.register(list);
  const unbinds = list.flatMap((command) =>
    command.key ? [keymap.bind(command.key, () => void commands.run(command.id), command.keyOptions)] : [],
  );
  return () => {
    for (const unbind of unbinds) unbind();
    unregister();
  };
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
