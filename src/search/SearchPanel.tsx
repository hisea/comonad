// Search in file contents: the query, its modes and globs, and the matching
// lines grouped by file (fuzzy matches stay in rank order). A result opens
// its file at its line with the match selected. The search reads the folder
// and never writes it.

import { batch, cleanup, computed, effect, keymap, Scroll, signal, Text, untracked, View } from "nsh";
import { AlertDialog, Button, Input } from "nsh/base";
import { Replace, Search } from "comonad-native";
import { IconButton } from "../app/IconButton";
import { absoluteIn, relativeTo } from "../annotations/paths";
import type { Git } from "../diff/git";
import type { FileSession } from "../files/session";
import { codeInputStyle } from "../app/fonts";
import type { FileIndex } from "./fileIndex";
import {
  filesWithMatches,
  folderSearchSource,
  parseGlobs,
  SEARCH_DEBOUNCE_MS,
  SEARCH_HIT_LIMIT,
  SEARCH_MAX_FILE_BYTES,
  type SearchHit,
  type SearchRequest,
  type SearchSource,
  searchFolder,
} from "./search";

/** What the code view should select when it opens a search result. */
export interface SearchSelection {
  /** The first UTF-16 unit of the match in its line. */
  start: number;
  /** The end of the match in its line, not included. */
  end: number;
}

interface Group {
  file: string;
  hits: SearchHit[];
}

/** A file's size and mtime (as `fs.stat`'s `mtimeMs`) from the search's read; negative when it could not read the file. */
interface FileStamp {
  size: number;
  mtimeMs: number;
}

/** A search result's key: the file, line and column of its match. */
function hitKey(hit: SearchHit): string {
  return `${hit.file}\u0000${hit.line}\u0000${hit.column}`;
}

/** A row's text with its match highlighted. */
function HitText(props: { hit: SearchHit; class?: string; testID?: string }) {
  const before = () => props.hit.text.slice(0, props.hit.matchStart);
  const match = () => props.hit.text.slice(props.hit.matchStart, props.hit.matchEnd);
  const after = () => props.hit.text.slice(props.hit.matchEnd);
  return (
    <Text class={props.class}>
      <Text>{before()}</Text>
      <Text
        testID={props.testID}
        class="rounded-sm bg-amber-300/60 text-foreground dark:bg-amber-400/30"
      >
        {match()}
      </Text>
      <Text>{after()}</Text>
    </Text>
  );
}

/** A row's text with its match highlighted, and its replacement previewed below when it has one. */
function HitRow(props: {
  hit: SearchHit;
  fuzzy: boolean;
  onOpen: () => void;
  /** The replacement preview, when the replace row is open. */
  preview?: string | null;
  /** The file paths the replace row shows for it. */
  onDismiss?: (() => void) | null;
}) {
  const hit = () => props.hit;
  const matchText = () => hit().text.slice(hit().matchStart, hit().matchEnd);
  const key = () => `search-dismiss:${hit().file}:${hit().line}:${hit().column}`;
  const preview = () => (props.preview === undefined ? null : props.preview);
  return (
    <View class="flex-row items-center">
      <Button
        testID={`search-result:${hit().file}:${hit().line}`}
        accessibilityLabel={`${hit().file}:${hit().line + 1}`}
        onPress={props.onOpen}
        class="flex-1 gap-0.5 px-3 py-1 text-left hover:bg-accent"
      >
        <If when={props.fuzzy}>
          <Text class="line-clamp-1 text-(length:--text-xs) leading-[1.3333] text-foreground">
            {`${hit().file}:${hit().line + 1}`}
          </Text>
        </If>
        <Text class="line-clamp-1 text-(length:--text-xs) leading-[1.3333] text-muted-foreground" style={codeInputStyle()}>
          <If when={!props.fuzzy}>
            <Text class="text-muted-foreground">{`${hit().line + 1}  `}</Text>
          </If>
          <HitText hit={hit()} testID={`search-match:${hit().file}:${hit().line}`} />
        </Text>
        <If when={preview() !== null}>
          <Text
            testID={`search-replace-preview:${hit().file}:${hit().line}:${hit().column}`}
            class="line-clamp-1 text-(length:--text-xs) leading-[1.3333]"
            style={codeInputStyle()}
          >
            <Text class="text-red-600/90 line-through dark:text-red-400/90">{`- ${matchText()}`}</Text>
            <Text class="text-muted-foreground">{"   "}</Text>
            <Text class="text-emerald-700 dark:text-emerald-400">{`+ ${preview()}`}</Text>
          </Text>
        </If>
      </Button>
      <If when={props.onDismiss != null}>
        <IconButton
          testID={key()}
          name="x"
          label={`Dismiss ${hit().file}:${hit().line + 1}`}
          focusable={false}
          onPress={() => props.onDismiss?.()}
        />
      </If>
    </View>
  );
}

function Toggle(props: { testID: string; label: string; on: boolean; disabled?: boolean; onPress: () => void }) {
  return (
    <Button
      testID={props.testID}
      accessibilityLabel={props.label}
      accessibilityState={{ checked: props.on, disabled: props.disabled }}
      disabled={props.disabled}
      onPress={props.onPress}
      class={`rounded-sm border border-border px-1.5 py-0.5 hover:bg-accent ${
        props.on ? "bg-accent" : ""
      } ${props.disabled ? "opacity-50" : ""}`}
    >
      <Text class={`text-(length:--text-xs) leading-[1.3333] ${props.on ? "text-foreground" : "text-muted-foreground"}`}>
        {props.label}
      </Text>
    </Button>
  );
}

/**
 * The Search in Files panel. `onOpen` gets a file's absolute path, its line
 * (from 0) and the match to select; `onClose` hides the panel.
 */
export function SearchPanel(props: {
  root: string;
  files: FileIndex;
  git: Git | null;
  /** What the query starts as (a #tag pressed in a note), or null. */
  initialQuery?: string | null;
  onOpen: (file: string, line: number, selection: SearchSelection) => void;
  onClose: () => void;
  /** What is searched instead of the folder on disk (a branch's files). */
  source?: SearchSource;
  /** The folder's opened files, for replacing in them; none in a branch view, which is read-only. */
  replaceSessions?: {
    all(): FileSession[];
    get(file: string): FileSession | null;
  } | null;
  /** A request for the replace row (the palette or `cmd+shift+H`); the panel opens it and clears it. */
  replaceRequest?: boolean;
  /** Clears `replaceRequest` once the row is open. */
  onReplaceRequest?: () => void;
}) {  const query = signal(props.initialQuery ?? "");
  const matchCase = signal(false);
  const wholeWord = signal(false);
  const regex = signal(false);
  // Fuzzy is the default: a line matches when the query's characters do.
  const fuzzy = signal(true);
  const globs = signal("");
  const hits = signal<readonly SearchHit[]>([]);
  const scanned = signal(0);
  const done = signal(true);
  const capped = signal(false);
  const error = signal<string | null>(null);
  const searching = computed(() => query().trim().length > 0 && !done() && error() === null);
  // Replace: what matches become, and the results left out of it.
  const replaceOpen = signal(false);
  const replacement = signal("");
  const preserveCase = signal(false);
  const dismissed = signal<ReadonlySet<string>>(new Set());
  const dismissedFiles = signal<ReadonlySet<string>>(new Set());
  const previews = signal<readonly string[]>([]);
  const candidates = signal<readonly string[]>([]);
  const stamps = signal<ReadonlyMap<string, FileStamp>>(new Map());
  const replaceMessage = signal<string | null>(null);
  const undoAvailable = signal(false);
  const captureReady = signal(true);
  /** The complete replace list could not be read: nothing may be replaced. */
  const captureFailed = signal(false);
  let capturePromise: Promise<void> | null = null;
  let undoId: string | null = null;
  let sessionUndo: { session: FileSession; original: string; after: string }[] = [];
  let replaceInput: { focus(): void } | undefined;

  const canReplace = () => props.replaceSessions !== undefined && props.replaceSessions !== null;
  const replaceOptions = () => ({
    matchCase: matchCase(),
    wholeWord: wholeWord(),
    regex: regex(),
    preserveCase: preserveCase(),
  });
  const dismissedFor = (file: string) => {
    const out: { line: number; column: number }[] = [];
    for (const hit of hits()) {
      if (hit.file === file && dismissed().has(hitKey(hit))) out.push({ line: hit.line, column: hit.column });
    }
    return out;
  };

  const source = props.source ?? folderSearchSource(props.root, props.files, props.git);
  let input: { focus(): void } | undefined;
  const refocus = () => setTimeout(() => input?.focus(), 0);

  let generation = 0;
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => {
    disposed = true;
    clearTimeout(timer);
  });

  const request = (): SearchRequest => ({
    query: query(),
    matchCase: matchCase(),
    wholeWord: wholeWord(),
    regex: regex(),
    fuzzy: fuzzy(),
    globs: globs(),
  });

  /**
   * Reads, in native code, every file a replace all could touch, so each file
   * gets the size and mtime it had when the search read its matches from it: a
   * later write can then tell that it changed since. Runs before the panel can
   * replace anything; a plain fuzzy search and a read-only view need none of it.
   */
  const captureFiles = (mine: number, asked: SearchRequest): Promise<void> => {
    const task = (async () => {
      if (!canReplace() || asked.fuzzy) {
        batch(() => {
          candidates.set([]);
          stamps.set(new Map());
          if (!disposed && mine === generation) captureReady.set(true);
        });
        return;
      }
      const found = await filesWithMatches(source, asked, {
        update: () => {},
        cancelled: () => disposed || mine !== generation,
      });
      if (disposed || mine !== generation) return;
      if (found.error) {
        // Without the complete file list nothing can be replaced safely.
        captureFailed.set(true);
        captureReady.set(true);
        return;
      }
      const read = await Search.fileReads(
        props.root,
        found.files,
        asked.query,
        { matchCase: asked.matchCase, wholeWord: asked.wholeWord, regex: asked.regex },
        SEARCH_MAX_FILE_BYTES,
      );
      if (disposed || mine !== generation) return;
      // A file the search found no text in is not a target; a file it could
      // not read keeps a negative stamp and is skipped and reported.
      const targets = read.filter((file) => file.matches > 0 || file.size < 0);
      batch(() => {
        candidates.set(targets.map((file) => file.file));
        stamps.set(new Map(targets.map((file) => [file.file, { size: file.size, mtimeMs: file.mtimeMs }])));
        captureReady.set(true);
      });
    })().catch((e) => {
      console.warn("search replace capture", e);
      if (!disposed && mine === generation) {
        captureFailed.set(true);
        captureReady.set(true);
      }
    });
    capturePromise = task;
    void task.finally(() => {
      if (capturePromise === task) capturePromise = null;
    });
    return task;
  };

  const run = async (mine: number, asked: SearchRequest) => {
    if (disposed || mine !== generation) return;
    const outcome = await searchFolder(source, asked, {
      update: (update) => {
        if (disposed || mine !== generation) return;
        batch(() => {
          hits.set(update.hits);
          scanned.set(update.scanned);
          done.set(update.done);
          capped.set(update.capped);
        });
        if (update.done && query().trim().length > 0) void captureFiles(mine, asked);
      },
      cancelled: () => disposed || mine !== generation,
    });
    if (disposed || mine !== generation) return;
    if (outcome.state === "error") {
      batch(() => {
        error.set(outcome.message);
        done.set(true);
      });
    }
  };

  /** Cancels the search under way, clears the panel and starts the next after the pause. */
  const schedule = () => {
    const mine = ++generation;
    clearTimeout(timer);
    batch(() => {
      hits.set([]);
      scanned.set(0);
      done.set(false);
      capped.set(false);
      error.set(null);
      previews.set([]);
      dismissed.set(new Set());
      dismissedFiles.set(new Set());
      candidates.set([]);
      stamps.set(new Map());
      captureReady.set(false);
      captureFailed.set(false);
    });
    if (query().trim().length === 0) {
      done.set(true);
      captureReady.set(true);
      return;
    }
    const asked = request();
    timer = setTimeout(() => void run(mine, asked), SEARCH_DEBOUNCE_MS);
  };

  // A tag pressed in a note while the panel is open asks for it.
  effect(() => {
    const start = props.initialQuery;
    if (start === null || start === undefined || start === "" || start === query()) return;
    query.set(start);
    schedule();
    refocus();
  });

  const focusReplace = () => setTimeout(() => replaceInput?.focus(), 0);
  const openReplace = () => {
    if (!canReplace()) return;
    if (!replaceOpen()) replaceOpen.set(true);
    // Replace works on exact matches: a fuzzy search becomes an exact one,
    // but an exact search already run keeps its results and their stamps.
    if (fuzzy()) {
      fuzzy.set(false);
      schedule();
    }
    focusReplace();
  };
  // A key or the palette asks for the replace row.
  effect(() => {
    if (!props.replaceRequest) return;
    untracked(openReplace);
    props.onReplaceRequest?.();
  });

  // The replacement each result would make, read natively off the UI thread.
  let previewGeneration = 0;
  effect(() => {
    const list = hits();
    const open = replaceOpen() && !fuzzy() && query().trim().length > 0;
    const replacementText = replacement();
    const options = replaceOptions();
    if (!open) {
      previews.set([]);
      return;
    }
    const mine = ++previewGeneration;
    void Replace.preview([...list], query(), replacementText, options)
      .then((next) => {
        if (mine === previewGeneration && !disposed) previews.set(next);
      })
      .catch((e) => console.warn("replace preview", e));
  });

  const previewByKey = computed(() => {
    const map = new Map<string, string>();
    hits().forEach((hit, i) => map.set(hitKey(hit), previews()[i] ?? ""));
    return map;
  });

  const groups = (): Group[] => {
    if (fuzzy()) return [];
    const byFile = new Map<string, SearchHit[]>();
    for (const hit of hits()) {
      if (dismissed().has(hitKey(hit)) || dismissedFiles().has(hit.file)) continue;
      const list = byFile.get(hit.file);
      if (list) list.push(hit);
      else byFile.set(hit.file, [hit]);
    }
    return [...byFile].map(([file, list]) => ({ file, hits: list }));
  };

  const dismissHit = (hit: SearchHit) => {
    dismissed.update((set) => new Set([...set, hitKey(hit)]));
  };
  const dismissFile = (file: string) => {
    dismissedFiles.update((set) => new Set([...set, file]));
  };
  const restoreDismissed = () => {
    batch(() => {
      dismissed.set(new Set());
      dismissedFiles.set(new Set());
    });
  };

  const status = computed(() => {
    if (query().trim().length === 0) return "Type to search the folder's text files";
    if (error()) return error()!;
    const count = hits().length;
    const results = `${count}${capped() ? "+" : ""} ${count === 1 ? "result" : "results"}`;
    if (searching()) return scanned() > 0 ? `${results} · searching ${scanned()} files` : `${results} · searching`;
    return scanned() > 0 ? `${results} in ${scanned()} files` : results;
  });

  const open = (hit: SearchHit) => {
    props.onOpen(absoluteIn(props.root, hit.file), hit.line, {
      start: hit.column,
      end: hit.column + hit.length,
    });
  };

  const toggleFuzzy = () => {
    if (fuzzy()) fuzzy.set(false);
    else batch(() => {
      fuzzy.set(true);
      regex.set(false);
    });
    schedule();
    refocus();
  };
  const toggleRegex = () => {
    if (regex()) regex.set(false);
    else batch(() => {
      regex.set(true);
      fuzzy.set(false);
    });
    schedule();
    refocus();
  };

  const sessionFor = (file: string): FileSession | null => {
    const sessions = props.replaceSessions;
    return sessions ? sessions.get(absoluteIn(props.root, file)) : null;
  };

  const failureNote = (skipped: readonly { file: string; reason: string }[]) => {
    if (skipped.length === 0) return "";
    const names = skipped.slice(0, 3).map((s) => s.file).join(", ");
    return ` Skipped ${skipped.length} ${skipped.length === 1 ? "file" : "files"} (${names}${skipped.length > 3 ? ", …" : ""}).`;
  };

  /** Replaces the matches of one file: in its open session, else on disk. */
  const replaceFile = async (file: string) => {
    const searchText = query();
    if (!searchText.trim()) return;
    const options = replaceOptions();
    const text = replacement();
    const dismissedHere = dismissedFor(file);
    const session = sessionFor(file);
    try {
      if (session) {
        const original = session.value();
        const result = await Replace.text(original, searchText, text, options, dismissedHere, null);
        if (result.count === 0) {
          replaceMessage.set(`No matches left in ${file}.`);
          return;
        }
        session.edit(result.text);
        replaceMessage.set(`Replaced ${result.count} ${result.count === 1 ? "match" : "matches"} in ${file}. Save the file to keep the change.`);
      } else {
        const stamp = stamps().get(file);
        const id = crypto.randomUUID();
        const result = await Replace.commit(
          id,
          props.root,
          [{
            file,
            size: stamp?.size ?? -1,
            mtimeMs: stamp?.mtimeMs ?? -1,
            dismissed: dismissedHere,
          }],
          searchText,
          text,
          options,
          SEARCH_MAX_FILE_BYTES,
        );
        Replace.discard(id);
        if (result.failed.length > 0) {
          replaceMessage.set(`Could not replace in ${file}: ${result.failed[0].reason}`);
        } else if (result.skipped.length > 0) {
          replaceMessage.set(`Not replaced: ${result.skipped[0].reason}.`);
        } else {
          replaceMessage.set(`Replaced ${result.matches} ${result.matches === 1 ? "match" : "matches"} in ${file}.`);
        }
      }
    } catch (e) {
      replaceMessage.set(`Not replaced: ${e instanceof Error ? e.message : String(e)}`);
    }
    schedule();
  };

  /** Replaces every match in the results, open files and files on disk, after naming the counts. */
  const replaceAll = async () => {
    const searchText = query();
    if (!searchText.trim() || fuzzy()) return;
    // The complete file list and the stamps they had when the search read
    // them must be ready before anything is replaced.
    if (searching() || !done() || error() !== null) {
      replaceMessage.set("Wait for the search to finish.");
      return;
    }
    if (!captureReady()) {
      if (capturePromise) await capturePromise;
      if (query() !== searchText || fuzzy()) return;
      if (!captureReady()) {
        replaceMessage.set("Wait for the search to finish.");
        return;
      }
    }
    // A list that could not be read is not replaced from the results on
    // screen: they can be capped, and their stamps would be missing.
    if (captureFailed()) {
      replaceMessage.set("Search results changed, search again.");
      return;
    }
    if (query() !== searchText || fuzzy()) return;
    const options = replaceOptions();
    const text = replacement();
    // A new replace all has its own undo; the last one's originals are let go.
    if (undoId) Replace.discard(undoId);
    undoId = null;
    sessionUndo = [];

    // The files the search's globs and size limit kept. A file open in the
    // app is replaced through its session instead.
    const files = [...candidates()];

    // Every open session the search's scope covers: under the folder, kept by
    // the globs and not dismissed. Its text, unsaved edits included, is what
    // is replaced, whether or not the disk version has a match.
    const patterns = parseGlobs(globs());
    const openSessions = (props.replaceSessions?.all() ?? [])
      .map((session) => ({ session, relative: relativeTo(props.root, session.file) }))
      .filter((entry): entry is { session: FileSession; relative: string } => entry.relative !== null);
    const openFiles = new Set(openSessions.map((entry) => entry.relative));
    const replaceable = openSessions.filter(
      (entry) => entry.session.canEdit() && !dismissedFiles().has(entry.relative),
    );
    const inScope = new Set(
      replaceable.length > 0
        ? await Search.filterPaths(replaceable.map((entry) => entry.relative), patterns.include, patterns.exclude)
        : [],
    );
    if (query() !== searchText || fuzzy()) return;

    // Open sessions first: their text, unsaved edits included, is what is replaced.
    const sessionChanges: { session: FileSession; original: string; after: string; file: string; count: number }[] = [];
    for (const entry of replaceable) {
      if (!inScope.has(entry.relative)) continue;
      try {
        const original = entry.session.value();
        const result = await Replace.text(original, searchText, text, options, dismissedFor(entry.relative), null);
        if (result.count > 0) {
          sessionChanges.push({ session: entry.session, original, after: result.text, file: entry.relative, count: result.count });
        }
      } catch {
        // An invalid regex is already shown by the find's count; nothing is replaced.
      }
    }

    const targets = files
      .filter((file) => !openFiles.has(file) && !dismissedFiles().has(file))
      .map((file) => {
        const stamp = stamps().get(file);
        return {
          file,
          size: stamp?.size ?? -1,
          mtimeMs: stamp?.mtimeMs ?? -1,
          dismissed: dismissedFor(file),
        };
      });

    let plan: Awaited<ReturnType<typeof Replace.plan>>;
    try {
      plan = await Replace.plan(props.root, targets, searchText, text, options, SEARCH_MAX_FILE_BYTES);
    } catch (e) {
      replaceMessage.set(`Not replaced: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    const sessionMatches = sessionChanges.reduce((sum, change) => sum + change.count, 0);
    const matches = plan.matches + sessionMatches;
    const count = plan.files + sessionChanges.length;
    if (matches === 0) {
      replaceMessage.set("No matches to replace.");
      return;
    }
    const skipped = plan.skipped;
    const description = `Replace ${matches} ${matches === 1 ? "match" : "matches"} in ${count} ${count === 1 ? "file" : "files"}?${
      skipped.length > 0 ? ` ${skipped.length} ${skipped.length === 1 ? "file" : "files"} changed on disk since the search and will be skipped.` : ""
    }`;
    const answer = await AlertDialog.show({
      title: "Replace all",
      description,
      actions: [
        { id: "replace", label: "Replace", role: "destructive" },
        { id: "cancel", label: "Cancel", role: "cancel" },
      ],
    });
    if (answer.action !== "replace") return;

    for (const change of sessionChanges) change.session.edit(change.after);
    sessionUndo = sessionChanges.map((change) => ({ session: change.session, original: change.original, after: change.after }));
    undoAvailable.set(sessionUndo.length > 0);
    let written = 0;
    const failures = [...plan.skipped];
    if (targets.length > 0) {
      const id = crypto.randomUUID();
      try {
        const result = await Replace.commit(id, props.root, targets, searchText, text, options, SEARCH_MAX_FILE_BYTES);
        written = result.written;
        failures.push(...result.skipped, ...result.failed);
        if (written > 0) undoId = id;
      } catch (e) {
        replaceMessage.set(`Partially replaced: ${e instanceof Error ? e.message : String(e)}`);
        return;
      }
    }
    undoAvailable.set(written > 0 || sessionUndo.length > 0);
    const changed = failureNote(failures);
    replaceMessage.set(`Replaced ${matches} ${matches === 1 ? "match" : "matches"} in ${count} ${count === 1 ? "file" : "files"}.${changed}`);
    schedule();
  };

  const undoReplaceAll = async () => {
    // Check everything before putting anything back: one changed file and
    // "Undo replace all" leaves them all as they are.
    const changed = sessionUndo
      .filter((change) => change.session.value() !== change.after || !change.session.unsaved())
      .map((change) => change.session.file);
    if (changed.length > 0) {
      replaceMessage.set(`Cannot undo: ${changed.length} ${changed.length === 1 ? "file changed" : "files changed"} since the replacement.`);
      return;
    }
    if (undoId) {
      try {
        const result = await Replace.undo(undoId);
        if (result.changed.length > 0) {
          replaceMessage.set(`Cannot undo: ${result.changed.length} ${result.changed.length === 1 ? "file changed" : "files changed"} since the replacement.`);
          return;
        }
        undoId = null;
      } catch (e) {
        replaceMessage.set(`Cannot undo: ${e instanceof Error ? e.message : String(e)}`);
        return;
      }
    }
    for (const change of sessionUndo) change.session.edit(change.original);
    sessionUndo = [];
    undoAvailable.set(false);
    replaceMessage.set("Replace all undone.");
    schedule();
  };

  // Escape closes the panel while it is shown; the input keeps its own keys otherwise.
  keymap.bind("escape", () => props.onClose(), { when: "always", overFocused: true });

  return (
    <View testID="search-files-panel" class="flex-1">
      <View testID="search-header" class="h-9 flex-row items-center gap-2 border-b border-border px-3">
        <Text class="flex-1 text-(length:--text-sm) leading-[1.4286] font-medium text-foreground">Search in Files</Text>
        <IconButton testID="search-files-close" name="x" label="Close search" onPress={props.onClose} />
      </View>
      <View class="border-b border-border px-3 py-1.5">
        <Input
          testID="search-files-input"
          ref={(r) => (input = r)}
          accessibilityLabel="Search in files"
          class="w-full rounded-sm border border-input px-2 py-1 text-(length:--text-sm) leading-[1.4286] text-foreground"
          style={codeInputStyle()}
          placeholder="Search in files"
          value={query()}
          autoFocus
          autoCapitalize="none"
          autoCorrect={false}
          onChange={(e) => {
            query.set(e.value);
            schedule();
          }}
          onSubmit={() => {
            const first = hits()[0];
            if (first) open(first);
          }}
        />
        <View class="mt-1 flex-row flex-wrap gap-1">
          <Toggle testID="search-toggle-case" label="Match case" on={matchCase()} onPress={() => {
            matchCase.update((value) => !value);
            schedule();
            refocus();
          }} />
          <Toggle testID="search-toggle-word" label="Whole word" on={wholeWord()} onPress={() => {
            if (wholeWord()) wholeWord.set(false);
            else batch(() => {
              wholeWord.set(true);
              fuzzy.set(false);
            });
            schedule();
            refocus();
          }} />
          <Toggle testID="search-toggle-regex" label="Regex" on={regex()} onPress={toggleRegex} />
          <Toggle testID="search-toggle-fuzzy" label="Fuzzy" on={fuzzy()} onPress={toggleFuzzy} />
          <If when={canReplace()}>
            <IconButton
              testID="search-replace-toggle"
              name="replace"
              label="Replace"
              pressed={replaceOpen()}
              focusable={false}
              onPress={() => {
                if (replaceOpen()) {
                  replaceOpen.set(false);
                  previews.set([]);
                } else openReplace();
              }}
            />
          </If>
        </View>
        <If when={canReplace() && replaceOpen() && !fuzzy()}>
          <View class="mt-1 flex-row items-center gap-1">
            <Input
              testID="search-replace-input"
              ref={(r) => (replaceInput = r)}
              accessibilityLabel="Replace with"
              class="flex-1 rounded-sm border border-input px-2 py-1 text-(length:--text-sm) leading-[1.4286] text-foreground"
              style={codeInputStyle()}
              placeholder="Replace with"
              value={replacement()}
              autoCapitalize="none"
              autoCorrect={false}
              onChange={(e) => replacement.set(e.value)}
            />
            <IconButton
              testID="search-replace-preserve-case"
              name="case-sensitive"
              label="Preserve case"
              pressed={preserveCase()}
              focusable={false}
              onPress={() => preserveCase.update((on) => !on)}
            />
            <IconButton
              testID="search-replace-all"
              name="replace-all"
              label="Replace All"
              disabled={query().trim().length === 0}
              focusable={false}
              onPress={() => void replaceAll()}
            />
            <If when={undoAvailable()}>
              <IconButton
                testID="search-undo-replace"
                name="refresh-cw"
                label="Undo replace all"
                focusable={false}
                onPress={() => void undoReplaceAll()}
              />
            </If>
          </View>
          <If when={dismissed().size > 0 || dismissedFiles().size > 0}>
            <IconButton
              testID="search-restore-dismissed"
              name="refresh-cw"
              label="Restore dismissed matches"
              badge={dismissed().size + dismissedFiles().size}
              focusable={false}
              onPress={restoreDismissed}
            />
          </If>
        </If>
        <If when={replaceMessage() !== null}>
          <Text testID="search-replace-status" class="mt-1 text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
            {replaceMessage()}
          </Text>
        </If>
        <Input
          testID="search-globs-input"
          accessibilityLabel="Files to include or exclude"
          class="mt-1 w-full rounded-sm border border-input px-2 py-1 text-(length:--text-xs) leading-[1.3333] text-foreground"
          placeholder="Include/exclude: src/**, !**/*.test.ts"
          value={globs()}
          autoCapitalize="none"
          autoCorrect={false}
          onChange={(e) => {
            globs.set(e.value);
            schedule();
          }}
        />
        <Text testID="search-files-status" class="mt-1 text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
          {status()}
        </Text>
        <If when={capped()}>
          <Text testID="search-files-capped" class="mt-1 text-(length:--text-xs) leading-[1.3333] text-amber-700 dark:text-amber-300">
            {`Showing the first ${SEARCH_HIT_LIMIT.toLocaleString("en-US")} matches; narrow the search.`}
          </Text>
        </If>
      </View>
      <If when={hits().length > 0}>
        <Scroll class="flex-1">
          <View class="py-1">
            <If when={fuzzy()}>
              <Each of={hits()}>
                {(hit) => <HitRow hit={hit()} fuzzy onOpen={() => open(hit())} />}
              </Each>
            </If>
            <If when={!fuzzy()}>
              <Each of={groups()}>
                {(group) => (
                  <View>
                    <View class="flex-row items-center gap-1 pr-2">
                      <Text
                        testID={`search-file:${group().file}`}
                        class="flex-1 px-3 py-1 text-(length:--text-xs) leading-[1.3333] font-medium text-foreground"
                      >
                        {group().file}
                      </Text>
                      <If when={canReplace() && replaceOpen()}>
                        <IconButton
                          testID={`search-replace-file:${group().file}`}
                          name="replace"
                          label={`Replace in ${group().file}`}
                          focusable={false}
                          onPress={() => void replaceFile(group().file)}
                        />
                        <IconButton
                          testID={`search-dismiss-file:${group().file}`}
                          name="x"
                          label={`Dismiss ${group().file}`}
                          focusable={false}
                          onPress={() => dismissFile(group().file)}
                        />
                      </If>
                    </View>
                    <Each of={group().hits}>
                      {(hit) => (
                        <HitRow
                          hit={hit()}
                          fuzzy={false}
                          onOpen={() => open(hit())}
                          preview={replaceOpen() ? (previewByKey().get(hitKey(hit())) ?? "") : null}
                          onDismiss={canReplace() && replaceOpen() ? () => dismissHit(hit()) : null}
                        />
                      )}
                    </Each>
                  </View>
                )}
              </Each>
            </If>
          </View>
        </Scroll>
      </If>
      <If when={query().trim().length > 0 && done() && error() === null && hits().length === 0}>
        <Text testID="search-files-empty" class="px-3 py-2 text-(length:--text-sm) leading-[1.4286] text-muted-foreground">
          No matches
        </Text>
      </If>
    </View>
  );
}
