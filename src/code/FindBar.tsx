// Find in the open file (cmd+F), one bar for every view of a file: the code
// view, the rendered Markdown and the diff. A view that shows the file
// attaches itself to the file's find session as its target: it finds the
// query, counts and highlights the matches, and goes to the next or the
// previous one. The session keeps the query while the file is open; the last
// query typed in any file is offered in the next one.

import { cleanup, computed, effect, type InputRef, type JSX, keymap, platform, signal, Text, untracked, View } from "nsh";
import { Button, Input } from "nsh/base";
import { EMPTY_QUERY, escapeRegex, type FindQuery, type FindResult, matchCount, selectionQuery } from "./find";
import { codeInputStyle } from "../app/fonts";
import { IconButton } from "../app/IconButton";
import { reserveKeys } from "../keybindings/reserved";
import type { Range } from "../annotations/model";

/** The find keys. Next, previous and the toggles are bound while the bar is open. */
export const FIND_KEYS = {
  open: "mod+f",
  replace: platform.os === "macos" ? "mod+alt+f" : "ctrl+h",
  next: "mod+g",
  previous: "mod+shift+g",
  caseSensitive: "mod+alt+c",
  wholeWord: "mod+alt+w",
  regex: "mod+alt+r",
} as const;

/** A view that finds the session's query in what it shows. */
export interface FindTarget {
  /** What it found: `null` while it has not looked yet. */
  result(): FindResult | null;
  next(): void;
  previous(): void;
  /** The text selected in the view, if any: opening the bar looks for it. */
  selectedText(): string | null;
  /** The selection in the view, as lines and columns: the current match's place. */
  current(): Range | null;
  /** Gives the keyboard focus back to the view, as the bar closes. */
  focus(): void;
}

/** The last query looked for, in any file: offered in a file that has none. */
let lastQuery: FindQuery | null = null;

/** Find in one open file: the bar's state, and the view that finds. */
export interface FindSession {
  /** The bar is open. */
  open(): boolean;
  query(): FindQuery;
  /** What the views look for: the query while the bar is open and it is not empty, else `null`. */
  active(): FindQuery | null;
  setQuery(query: FindQuery): void;
  /** Opens the bar (cmd+F): with the view's selected text as the query, else the file's, else the last one. */
  show(): void;
  /** Opens the bar with its replace row (mod+alt+F / ctrl+H). */
  showReplace(): void;
  /** Closes the bar, the focus back to the view. */
  close(): void;
  /** The replace row is open (reactive). */
  replaceOpen(): boolean;
  toggleReplace(): void;
  /** What the matches become (reactive). */
  replacement(): string;
  setReplacement(text: string): void;
  /** A replacement in lowercase takes the matched text's case (reactive). */
  preserveCase(): boolean;
  togglePreserveCase(): void;
  /** Only matches inside the selection made when it was turned on (reactive). */
  inSelection(): boolean;
  toggleInSelection(): void;
  /** The selection find in selection searches, kept through the bar (reactive). */
  selectionScope(): Range | null;
  /** Makes `target` the view that finds, until the function it returns is called. */
  attach(target: FindTarget): () => void;
  target(): FindTarget | null;
  /** Counts the times the bar asked to be focused: it focuses its field and selects its text at each. */
  focusRequests(): number;
  /** Counts the times the replace field asked to be focused. */
  replaceFocusRequests(): number;
}

export function findSession(): FindSession {
  const open = signal(false);
  const query = signal<FindQuery>(EMPTY_QUERY);
  const target = signal<FindTarget | null>(null);
  const focusN = signal(0);
  const replaceFocusN = signal(0);
  const replaceOpen = signal(false);
  const replacement = signal("");
  const preserve = signal(false);
  const inSelection = signal(false);
  const scope = signal<Range | null>(null);
  // The view's selection when Find opened, before its own find moved it: the
  // range Find in selection uses, and the multi-line selection it turns on for.
  const candidate = signal<Range | null>(null);
  const active = computed(() => (open() && query().text ? query() : null));

  /** `range` from its start to its end, whichever way it was made. */
  const orderedRange = (range: Range): Range => {
    const before =
      range.start.line < range.end.line ||
      (range.start.line === range.end.line && range.start.column <= range.end.column);
    return before ? range : { start: range.end, end: range.start };
  };

  /**
   * Remembers the selection the view has now, before Find adopts a query or
   * moves to a match. A multi-line selection is the find-in-selection scope
   * and turns it on; a query already open or Find in selection already on
   * keeps its scope.
   */
  const captureSelection = (): boolean => {
    const current = untracked(() => target()?.current() ?? null);
    if (!current) return false;
    const range = orderedRange(current);
    const multi = range.start.line !== range.end.line;
    if (!inSelection()) candidate.set(range);
    if (multi && !inSelection()) {
      scope.set(range);
      inSelection.set(true);
    }
    return multi;
  };

  const setQuery = (q: FindQuery) => {
    query.set(q);
    if (q.text) lastQuery = q;
  };

  return {
    open,
    query,
    active,
    setQuery,
    show() {
      untracked(() => {
        // Capture the selection only as the bar opens: a later Cmd+F
        // refocuses its field, while Find may have moved the caret to a match.
        if (!open()) {
          const multi = captureSelection();
          const q = query();
          const selected = multi ? null : selectionQuery(target()?.selectedText());
          if (selected) setQuery({ ...q, text: q.regex ? escapeRegex(selected) : selected });
          else if (!q.text && lastQuery) setQuery(lastQuery);
          open.set(true);
        }
        focusN.update((n) => n + 1);
      });
    },
    showReplace() {
      untracked(() => {
        if (!open()) {
          const multi = captureSelection();
          const q = query();
          const selected = multi ? null : selectionQuery(target()?.selectedText());
          if (selected) setQuery({ ...q, text: q.regex ? escapeRegex(selected) : selected });
          else if (!q.text && lastQuery) setQuery(lastQuery);
          open.set(true);
          focusN.update((n) => n + 1);
        }
        // Already open: Find may have moved the caret to a match, so the
        // scope it captured when it opened is the one kept.
        replaceOpen.set(true);
        replaceFocusN.update((n) => n + 1);
      });
    },
    close() {
      open.set(false);
      // The next Find captures the selection it opens with afresh.
      inSelection.set(false);
      scope.set(null);
      candidate.set(null);
      untracked(target)?.focus();
    },
    replaceOpen,
    toggleReplace() {
      replaceOpen.update((on) => !on);
      if (replaceOpen()) replaceFocusN.update((n) => n + 1);
    },
    replacement,
    setReplacement: (text) => replacement.set(text),
    preserveCase: preserve,
    togglePreserveCase: () => preserve.update((on) => !on),
    inSelection,
    toggleInSelection() {
      if (inSelection()) {
        inSelection.set(false);
        scope.set(null);
        return;
      }
      // The selection Find opened with, not the match its findNext moved to.
      scope.set(candidate());
      inSelection.set(true);
    },
    selectionScope: scope,
    attach(t) {
      target.set(t);
      return () => {
        if (untracked(target) === t) target.set(null);
      };
    },
    target,
    focusRequests: focusN,
    replaceFocusRequests: replaceFocusN,
  };
}

/** A toggle of the find bar (Match case, Whole word, Regex; the diff's Old). */
export function FindToggle(props: { testID: string; label: string; text: string; on: boolean; onPress: () => void }) {
  return (
    <Button
      testID={props.testID}
      // The field keeps the focus: typing goes on in the query.
      focusable={false}
      accessibilityLabel={props.label}
      accessibilityState={{ pressed: props.on }}
      tooltip={props.label}
      onPress={props.onPress}
      class={`rounded-sm px-1.5 py-0.5 hover:bg-accent ${props.on ? "bg-accent ring-1 ring-border" : ""}`}
    >
      <Text
        class={`font-mono text-(length:--text-xs) leading-[1.3333] ${props.on ? "text-foreground" : "text-muted-foreground"}`}
        style={codeInputStyle()}
      >
        {props.text}
      </Text>
    </Button>
  );
}

const hint = (keys: string) => {
  try {
    return keymap.label(keys);
  } catch {
    return keys;
  }
};

/**
 * The find bar of a file's session: the query, Match case, Whole word and
 * Regex, the count, next and previous. With `editable`, a replace row
 * (replace, replace all, Preserve case, Find in selection) and its toggle.
 * Enter and cmd+G go to the next match, shift+Enter and cmd+shift+G to the
 * previous one; Escape closes it. `children` go after the toggles (the
 * diff's side).
 */
export function FindBar(props: {
  find: FindSession;
  /** The file can be edited: the replace row is offered (read-only views have none). */
  editable?: boolean;
  /** Replaces the current match with the replacement. */
  onReplace?: () => void;
  /** Replaces every match with the replacement, as one undo step. */
  onReplaceAll?: () => void;
  children?: JSX.Element;
}) {
  const find = props.find;
  const editable = () => props.editable === true;
  let input: InputRef | undefined;
  let replaceInput: InputRef | undefined;
  const result = computed(() => find.target()?.result() ?? null);
  const error = computed(() => result()?.error ?? null);
  const q = () => find.query();
  const toggle = (key: "caseSensitive" | "wholeWord" | "regex") => find.setQuery({ ...q(), [key]: !q()[key] });
  const next = () => find.target()?.next();
  const previous = () => find.target()?.previous();
  const replaceOne = () => {
    if (!editable() || !q().text) return;
    props.onReplace?.();
  };
  const replaceAll = () => {
    if (!editable() || !q().text) return;
    props.onReplaceAll?.();
  };

  // The bar's keys are its own while it is open: a rebind of the app's
  // commands must not take them from the focused field.
  cleanup(
    reserveKeys([
      "escape",
      FIND_KEYS.replace,
      FIND_KEYS.next,
      FIND_KEYS.previous,
      FIND_KEYS.caseSensitive,
      FIND_KEYS.wholeWord,
      FIND_KEYS.regex,
    ]),
  );


  // "always": the find field has the focus, and a text input keeps these keys otherwise.
  keymap.bind(
    {
      escape: () => find.close(),
      [FIND_KEYS.replace]: () => {
        if (editable()) find.showReplace();
      },
      [FIND_KEYS.next]: next,
      [FIND_KEYS.previous]: previous,
      [FIND_KEYS.caseSensitive]: () => toggle("caseSensitive"),
      [FIND_KEYS.wholeWord]: () => toggle("wholeWord"),
      [FIND_KEYS.regex]: () => toggle("regex"),
    },
    { when: "always" },
  );
  // Shift+Enter only while the field has the focus: elsewhere it is the editor's.
  let unbindShiftEnter: (() => void) | null = null;
  const focused = (on: boolean) => {
    unbindShiftEnter?.();
    unbindShiftEnter = on ? keymap.bind("shift+enter", previous, { when: "always", forFocus: true }) : null;
  };
  cleanup(() => unbindShiftEnter?.());

  // Each cmd+F focuses the field and selects its text, also while it is open.
  effect(() => {
    find.focusRequests();
    const timer = setTimeout(() => {
      input?.focus();
      input?.setSelection(0, untracked(q).text.length);
    }, 0);
    return () => clearTimeout(timer);
  });
  // Opening the replace row (mod+alt+F / ctrl+H) focuses its field.
  effect(() => {
    find.replaceFocusRequests();
    const timer = setTimeout(() => {
      replaceInput?.focus();
      replaceInput?.setSelection(0, untracked(find.replacement).length);
    }, 0);
    return () => clearTimeout(timer);
  });

  return (
    <View testID="find-bar" class="flex-col border-b border-border bg-background">
      <View class="flex-row items-center gap-1.5 px-3 py-1.5">
        <Input
          testID="find-input"
          ref={(r) => (input = r)}
          accessibilityLabel="Find"
          class={`w-64 rounded-sm border px-2 py-1 text-(length:--text-sm) leading-[1.4286] text-foreground ${error() ? "border-red-500/60" : "border-input"}`}
          style={codeInputStyle()}
          placeholder="Find"
          value={q().text}
          autoFocus
          selectTextOnFocus
          autoCapitalize="none"
          autoCorrect={false}
          submitBehavior="submit"
          onFocus={() => focused(true)}
          onBlur={() => focused(false)}
          onChange={(e) => find.setQuery({ ...q(), text: e.value })}
          onSubmit={next}
        />
        <FindToggle testID="find-case" label={`Match case (${hint(FIND_KEYS.caseSensitive)})`} text="Aa" on={q().caseSensitive} onPress={() => toggle("caseSensitive")} />
        <FindToggle testID="find-word" label={`Whole word (${hint(FIND_KEYS.wholeWord)})`} text="ab|" on={q().wholeWord} onPress={() => toggle("wholeWord")} />
        <FindToggle testID="find-regex" label={`Regex (${hint(FIND_KEYS.regex)})`} text=".*" on={q().regex} onPress={() => toggle("regex")} />
        {props.children}
        <Text
          testID="find-count"
          accessibilityLabel={error() ?? undefined}
          class={`ml-1 min-w-20 text-(length:--text-xs) leading-[1.3333] ${error() ? "text-red-600/80 dark:text-red-400/80" : "text-muted-foreground"}`}
        >
          {matchCount(result(), q().text)}
        </Text>
        <Button focusable={false} testID="find-previous" accessibilityLabel={`Previous match (${hint(FIND_KEYS.previous)})`} onPress={previous} class="rounded-sm px-2 py-1 hover:bg-accent">
          <Text class="text-(length:--text-sm) leading-[1.4286] text-foreground">↑</Text>
        </Button>
        <Button focusable={false} testID="find-next" accessibilityLabel={`Next match (${hint(FIND_KEYS.next)})`} onPress={next} class="rounded-sm px-2 py-1 hover:bg-accent">
          <Text class="text-(length:--text-sm) leading-[1.4286] text-foreground">↓</Text>
        </Button>
        <If when={editable()}>
          <IconButton
            testID="find-replace-toggle"
            name="replace"
            label="Replace"
            shortcut={FIND_KEYS.replace}
            pressed={find.replaceOpen()}
            focusable={false}
            onPress={() => find.toggleReplace()}
          />
        </If>
        <View class="flex-1" />
        <Button testID="find-close" accessibilityLabel="Close find" onPress={() => find.close()} class="rounded-sm px-2 py-1 hover:bg-accent">
          <Text class="text-(length:--text-sm) leading-[1.4286] text-foreground">×</Text>
        </Button>
      </View>
      <If when={editable() && find.replaceOpen()}>
        <View testID="find-replace-row" class="flex-row items-center gap-1.5 px-3 pb-1.5">
          <Input
            testID="replace-input"
            ref={(r) => (replaceInput = r)}
            accessibilityLabel="Replace with"
            class="w-64 rounded-sm border border-input px-2 py-1 text-(length:--text-sm) leading-[1.4286] text-foreground"
            style={codeInputStyle()}
            placeholder="Replace"
            value={find.replacement()}
            autoCapitalize="none"
            autoCorrect={false}
            submitBehavior="submit"
            onChange={(e) => find.setReplacement(e.value)}
            onSubmit={replaceOne}
          />
          <IconButton
            testID="replace-preserve-case"
            name="case-sensitive"
            label="Preserve case"
            pressed={find.preserveCase()}
            focusable={false}
            onPress={() => find.togglePreserveCase()}
          />
          <IconButton
            testID="replace-in-selection"
            name="text-selection"
            label="Find in selection"
            pressed={find.inSelection()}
            focusable={false}
            onPress={() => find.toggleInSelection()}
          />
          <IconButton
            testID="replace-one"
            name="replace"
            label="Replace"
            disabled={!q().text}
            onPress={replaceOne}
          />
          <IconButton
            testID="replace-all"
            name="replace-all"
            label="Replace All"
            disabled={!q().text}
            onPress={replaceAll}
          />
        </View>
      </If>
    </View>
  );
}
