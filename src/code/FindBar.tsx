// Find in the open file (cmd+F), one card for every view of a file: the code
// view, the rendered Markdown and the diff. A view that shows the file
// attaches itself to the file's find session as its target: it finds the
// query, counts and highlights the matches, and goes to the next or the
// previous one. The session keeps the query while the file is open; the last
// query typed in any file is offered in the next one.

import { cleanup, computed, effect, type InputRef, type JSX, keymap, platform, signal, Text, untracked, View } from "nsh";
import { Button, Input } from "nsh/base";
import { EMPTY_QUERY, escapeRegex, type FindQuery, type FindResult, matchCount, selectionQuery } from "./find";
import { codeInputStyle } from "../app/fonts";
import { Icon, iconSize } from "../app/Icon";
import type { IconName } from "../app/iconNames";
import { reserveKeys } from "../keybindings/reserved";
import type { Range } from "../annotations/model";

/** How far below the top of its view the floating card is (points). */
const CARD_TOP = 10;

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
  /** How far down from the top of its view the floating card reaches (reactive); 0 without one. */
  clearance(): number;
  setClearance(points: number): void;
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
  const clearance = signal(0);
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
      else focusN.update((n) => n + 1);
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
    // A view attaches as it mounts, inside the pass that renders it.
    attach(t) {
      untracked(() => target.set(t));
      return () =>
        untracked(() => {
          if (target() === t) target.set(null);
        });
    },
    target,
    focusRequests: focusN,
    replaceFocusRequests: replaceFocusN,
    clearance,
    setClearance: (points) => clearance.set(points),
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
      class={`h-[22px] min-w-6 flex-none items-center justify-center rounded px-1 hover:bg-accent ${props.on ? "bg-accent" : ""}`}
    >
      <Text
        class={`font-mono text-[11px] leading-[14px] ${props.on ? "font-semibold text-foreground" : "text-muted-foreground"}`}
        style={codeInputStyle()}
      >
        {props.text}
      </Text>
    </Button>
  );
}

/** A toggle that shows an icon instead of letters. */
function IconToggle(props: { testID: string; label: string; icon: IconName; on: boolean; onPress: () => void }) {
  return (
    <Button
      testID={props.testID}
      focusable={false}
      accessibilityLabel={props.label}
      accessibilityState={{ pressed: props.on }}
      tooltip={props.label}
      onPress={props.onPress}
      class={`h-[22px] w-6 flex-none items-center justify-center rounded hover:bg-accent ${props.on ? "bg-accent" : ""}`}
    >
      <Icon name={props.icon} tone={props.on ? "foreground" : "muted"} size={iconSize() * 0.8125} />
    </Button>
  );
}

/** The card's arrows and close. */
function CardButton(props: { testID: string; label: string; icon: IconName; focusable?: boolean; pressed?: boolean; onPress: () => void }) {
  return (
    <Button
      testID={props.testID}
      focusable={props.focusable ?? false}
      accessibilityLabel={props.label}
      accessibilityState={props.pressed === undefined ? undefined : { pressed: props.pressed }}
      tooltip={props.label}
      onPress={props.onPress}
      class={`h-6 w-6 flex-none items-center justify-center rounded-md hover:bg-accent ${props.pressed ? "bg-accent" : ""}`}
    >
      <Icon name={props.icon} tone="muted" size={iconSize() * 0.875} />
    </Button>
  );
}

/** The replace row's two buttons. */
function ActionButton(props: { testID: string; text: string; label: string; disabled: boolean; onPress: () => void }) {
  return (
    <Button
      testID={props.testID}
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: props.disabled }}
      disabled={props.disabled}
      tooltip={props.label}
      onPress={props.onPress}
      class={`h-[26px] flex-none items-center justify-center rounded-md border border-border px-[9px] hover:bg-accent ${props.disabled ? "opacity-50" : ""}`}
    >
      <Text class="text-(length:--text-xs) leading-[16px] text-foreground">{props.text}</Text>
    </Button>
  );
}

const FIELD_CLASS = "h-7 min-w-0 flex-1 flex-row items-center gap-1 rounded-md border bg-background pl-2 pr-1";
const INPUT_CLASS =
  "h-[26px] min-w-0 flex-1 rounded-none border-0 bg-transparent px-0 py-0 text-(length:--text-sm) leading-[18px] text-foreground focus:ring-0 focus-visible:ring-0";

const hint = (keys: string) => {
  try {
    return keymap.label(keys);
  } catch {
    return keys;
  }
};

/**
 * The find card of a file's session: the query with Match case, Whole word,
 * Regex and Find in selection inside it, the count, previous, next and close.
 * With `editable`, a replace row (Preserve case, replace, replace all). Enter
 * and cmd+G go to the next match, shift+Enter and cmd+shift+G to the previous
 * one; Escape closes it. With `width`, it floats at the top right of its view,
 * and says how far down it reaches so the view keeps the match clear of it.
 * `children` go in a row of their own (the diff's side).
 */
export function FindBar(props: {
  find: FindSession;
  /** The file can be edited: the replace row is offered (read-only views have none). */
  editable?: boolean;
  /** Replaces the current match with the replacement. */
  onReplace?: () => void;
  /** Replaces every match with the replacement, as one undo step. */
  onReplaceAll?: () => void;
  /** The floating card's width; without it the card is laid out where it is put. */
  width?: number;
  /** Whether it floats over the left half only (the source of a split view). */
  left?: boolean;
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
  const queryFocus = signal(false);
  const replaceShown = () => editable() && find.replaceOpen();
  // The room the card takes at the top of the view, with a little to spare.
  const reaches = (height: number) => {
    if (props.width !== undefined) find.setClearance(Math.ceil(height) + CARD_TOP + 6);
  };
  cleanup(() => find.setClearance(0));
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
    queryFocus.set(on);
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
    <View
      testID="find-bar"
      class={`gap-1.5 rounded-[9px] border border-input bg-popover p-2 shadow-lg ${
        props.width === undefined ? "w-[420px]" : `absolute top-2.5 ${props.left ? "right-1/2 mr-3.5" : "right-3.5"}`
      }`}
      style={props.width === undefined ? undefined : { width: props.width }}
      onLayout={(e) => reaches(e.bounds.size.height)}
    >
      <View class="flex-row items-center gap-1.5">
        <View class={`${FIELD_CLASS} ${error() ? "border-red-500/60" : queryFocus() ? "border-primary" : "border-input"}`}>
          <Input
            testID="find-input"
            ref={(r) => (input = r)}
            accessibilityLabel="Find"
            class={INPUT_CLASS}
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
          <FindToggle testID="find-word" label={`Whole word (${hint(FIND_KEYS.wholeWord)})`} text="ab" on={q().wholeWord} onPress={() => toggle("wholeWord")} />
          <FindToggle testID="find-regex" label={`Regex (${hint(FIND_KEYS.regex)})`} text=".*" on={q().regex} onPress={() => toggle("regex")} />
          <If when={editable()}>
            <IconToggle
              testID="replace-in-selection"
              label="Find in selection"
              icon="text-align-start"
              on={find.inSelection()}
              onPress={() => find.toggleInSelection()}
            />
          </If>
        </View>
        <Text
          testID="find-count"
          accessibilityLabel={error() ?? undefined}
          class={`min-w-11 flex-none text-center text-(length:--text-xs) leading-[16px] tabular-nums ${error() ? "text-red-600/80 dark:text-red-400/80" : "text-muted-foreground"}`}
        >
          {matchCount(result(), q().text)}
        </Text>
        <CardButton testID="find-previous" label={`Previous match (${hint(FIND_KEYS.previous)})`} icon="chevron-up" onPress={previous} />
        <CardButton testID="find-next" label={`Next match (${hint(FIND_KEYS.next)})`} icon="chevron-down" onPress={next} />
        <If when={editable()}>
          <CardButton testID="find-replace-toggle" label={`Replace (${hint(FIND_KEYS.replace)})`} icon="replace" pressed={find.replaceOpen()} onPress={() => find.toggleReplace()} />
        </If>
        <CardButton testID="find-close" label="Close find" icon="x" focusable onPress={() => find.close()} />
      </View>
      <If when={replaceShown()}>
        <View testID="find-replace-row" class="flex-row items-center gap-1.5">
          <View class={`${FIELD_CLASS} border-border`}>
            <Input
              testID="replace-input"
              ref={(r) => (replaceInput = r)}
              accessibilityLabel="Replace with"
              class={INPUT_CLASS}
              style={codeInputStyle()}
              placeholder="Replace"
              value={find.replacement()}
              autoCapitalize="none"
              autoCorrect={false}
              submitBehavior="submit"
              onChange={(e) => find.setReplacement(e.value)}
              onSubmit={replaceOne}
            />
            <FindToggle testID="replace-preserve-case" label="Preserve case" text="AB" on={find.preserveCase()} onPress={() => find.togglePreserveCase()} />
          </View>
          <ActionButton testID="replace-one" text="Replace" label="Replace" disabled={!q().text} onPress={replaceOne} />
          <ActionButton testID="replace-all" text="All in file" label="Replace All" disabled={!q().text} onPress={replaceAll} />
        </View>
      </If>
      <If when={props.children}>
        <View class="flex-row flex-wrap items-center gap-1.5">{props.children}</View>
      </If>
    </View>
  );
}
