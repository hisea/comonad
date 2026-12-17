// The diff of one changed file against the base, following the disk, with the
// file's annotations: they can be made here too, on lines selected on either
// side (see diffAnnotations.ts). Text colors are set on every Text (see App.tsx).

import { Icon } from "../app/Icon";
import { batch, cleanup, computed, effect, Scroll, signal, Text, untracked, View, linkedSignal } from "nsh";
import {
  Button,
  type DiffAnnotation,
  type DiffHunk,
  type DiffLineRange,
  type DiffSide,
  type DiffStats,
  TextView as RichText,
} from "nsh/base";
import { ACTION_KEYS, AnnotationCard, AnnotationForm, SelectionActions } from "../annotations/Annotate";
import { suppressCustomVerticalScrollbar, themedScrollbar } from "../app/scrollbars";
import { anchor, anchorAll } from "../annotations/anchor";
import { blockHeight, blockLine, DRAFT, HEIGHTS, kindName } from "../annotations/draw";
import type { FolderAnnotations } from "../annotations/folder";
import type { Intent } from "../annotations/model";
import {
  type Annotation,
  type Comment,
  type Kind,
  createAnnotation,
  createRemovedComment,
  draftContent,
  editableText,
  isRemoved,
  withEditedText,
} from "../annotations/model";
import { bindCommands } from "../app/commands";
import { type Base, type Change, baseName } from "./changes";
import { type DiffPlace, diffPlace, diffTarget, hiddenGaps } from "./diffAnnotations";
import { DiffText, type DiffTextRef } from "./DiffText";
import { FIND_KEYS, FindBar, findSession, FindToggle } from "../code/FindBar";
import { codeFontFamily, codeFontFeatures, codeFontLine, codeFontSize, codeInputStyle, readingTextStyles } from "../app/fonts";
import { compileQuery, findMatches, firstFrom, lineOf, lineStarts, type Match } from "../code/find";
import { type DiffContent, followFileDiff, nearestHunk } from "./fileDiff";
import type { Git } from "./git";
import { markdownBlocks } from "../markdown/mdBlocks";
import { ImageDiff } from "../images/ImageDiff";
import { isImage } from "../images/image";
import { IconButton } from "../app/IconButton";
import type { IconName } from "../app/iconNames";

/** The keys that go through the changes of the diff, and through the changed files. */
export const DIFF_KEYS = {
  nextChange: "alt+down",
  previousChange: "alt+up",
  nextFile: "alt+shift+down",
  previousFile: "alt+shift+up",
} as const;

type Texts = Extract<DiffContent, { kind: "texts" }>;

function ToolButton(props: { testID: string; label: string; icon: IconName; onPress: () => void; on?: boolean; disabled?: boolean }) {
  return (
    <IconButton
      testID={props.testID}
      name={props.icon}
      label={props.label}
      disabled={props.disabled}
      pressed={props.on}
      onPress={props.onPress}
    />
  );
}

function Note(props: { text: string }) {
  return (
    <View class="flex-1 items-center justify-center bg-background p-6">
      <Text testID="diff-message" class="text-(length:--text-sm) leading-[1.4286] text-muted-foreground">
        {props.text}
      </Text>
    </View>
  );
}

function describe(content: Exclude<DiffContent, Texts>): string {
  if (content.kind === "binary") return "This file is not text: there is no diff to show.";
  if (content.kind === "huge") return "This file is too large to show as a diff.";
  return content.message;
}

/** The rendered new version of a Markdown file, the blocks the change touched marked. */
function MarkdownChanges(props: { texts: Texts }) {
  const blocks = signal<Awaited<ReturnType<typeof markdownBlocks>>>([]);
  effect(() => {
    let live = true;
    void markdownBlocks(props.texts.oldText, props.texts.newText).then((next) => {
      if (live) blocks.set(next);
    });
    return () => {
      live = false;
    };
  });
  return (
    <Scroll testID="diff-markdown" scrollbar={themedScrollbar()} class="flex-1 bg-background">
      <View class="gap-3 p-6" selectable>
        <Each of={blocks()}>
          {(b) => (
            <View
              testID={`md-block:${b().from}`}
              accessibilityLabel={b().changed ? "Changed" : undefined}
              class={`border-l-4 pl-3 ${b().changed ? "border-amber-500 bg-amber-400/10" : "border-transparent"}`}
            >
              <RichText markdown={b().text} class="text-foreground" styles={readingTextStyles()} />
            </View>
          )}
        </Each>
      </View>
    </Scroll>
  );
}

/**
 * An annotation being written in the diff: its kind, its place (an annotation
 * without content, found again in the file as it changes), what goes before an
 * insertion's text, and where its form shows.
 */
interface DiffDraft {
  kind: Kind;
  base: Annotation;
  prefix: string;
  place: DiffPlace;
}

/** The diff's changes, with the texts they were read for: a read can lag behind the texts shown. */
interface HunkMap {
  oldText: string;
  newText: string;
  hunks: DiffHunk[];
}

/**
 * The diff of `change` in `folder` against `base`: unified or side by side,
 * following the file and the base, with the file's annotations from `notes`.
 * `onOpenAt` opens the file in the code view at a line (from 0); `onFile`
 * moves to the next (1) or previous (-1) changed file; `file` says where this
 * one is in the list.
 */
export function DiffPane(props: {
  /** The window this view belongs to. */
  scope?: string;
  folder: string;
  git: Git;
  change: Change;
  base: Base;
  /** Read the new side from this revision instead of the disk (a branch view). */
  newRev?: string | null;
  /** The branch the new side is read from, for the image comparison's heading. */
  newLabel?: string | null;
  /** What each side of the side by side view is, over its column. */
  headings: { old: string; new: string };
  notes: FolderAnnotations;
  file: { index: number; count: number };
  onOpenAt: (line: number) => void;
  onFile: (step: 1 | -1) => void;
  /** Open at the change nearest this line of the base (from 0): a gutter mark was pressed. */
  at?: number | null;
  /** The file's unsaved text, diffed in place of the disk's while there is one. */
  unsaved?: () => string | null;
}) {
  // An image is not a text diff: its two versions are shown as pictures.
  if (isImage(props.change.path)) {
    return <ImageDiff folder={props.folder} git={props.git} change={props.change} base={props.base} newRev={props.newRev ?? undefined} newLabel={props.newLabel ?? undefined} />;
  }
  // The platform's vertical bar is needed only while the pointer is on the diff:
  // its hover bar would move the editor's offset. Other views keep the themed one.
  const hovering = signal(false);
  effect(() => (hovering() ? suppressCustomVerticalScrollbar() : undefined));
  const source = followFileDiff(
    props.git,
    props.folder,
    props.change,
    props.base,
    undefined,
    props.newRev ?? undefined,
    () => props.unsaved?.() ?? null,
  );
  const bind = (list: Parameters<typeof bindCommands>[0]) => bindCommands(list, props.scope ?? "main");
  const layout = signal<"unified" | "split">("unified");
  const isMarkdown = /\.(md|markdown)$/i.test(props.change.path) && props.change.kind !== "deleted";
  const rendered = signal(false);

  let diff: DiffTextRef | undefined;
  const stats = signal<DiffStats | null>(null);
  const current = signal<number | null>(null);
  const selected = signal<DiffLineRange | null>(null);
  let hunks: DiffHunk[] = [];

  // The texts the view shows. A new read replaces them, and the view goes back to the change it was at.
  const shown = signal<Texts | null>(null);
  // The same, to follow: annotations, selection and actions use its changes, but only for the texts they were read for.
  const hunkMap = signal<HunkMap | null>(null);
  const setHunks = (h: DiffHunk[], texts: Texts) => {
    hunks = h;
    hunkMap.set({ oldText: texts.oldText, newText: texts.newText, hunks: h });
  };
  /** The changes read for the texts `t`, or `null` when the map is for other texts. */
  const hunksOf = (t: Texts): DiffHunk[] | null => {
    const m = hunkMap();
    return m && m.oldText === t.oldText && m.newText === t.newText ? m.hunks : null;
  };
  let asked = props.at ?? null;
  const readHunks = (t: Texts) => {
    void diff?.hunks().then((h) => {
      if (shown() !== t) return;
      setHunks(h, t);
      if (asked === null) return;
      const i = nearestHunk(h, { oldStart: asked } as DiffHunk, true);
      asked = null;
      if (i === null) return;
      diff?.goToHunk(i);
      current.set(i);
    });
  };
  let refresh = 0;
  const show = async (next: Texts) => {
    const before = shown();
    if (!before || !diff) return shown.set(next);
    if (before.oldText === next.oldText && before.newText === next.newText) {
      // Only a byte order mark added or removed: the changes stay where they are.
      if (before.bom !== next.bom) shown.set(next);
      return;
    }
    const n = ++refresh;
    const at = await diff.currentHunk();
    const anchor = at === null ? undefined : hunks[at];
    if (n !== refresh) return;
    shown.set(next);
    if (!anchor) return;
    // The view diffs the new texts when they are set; its changes are read after.
    await new Promise((r) => setTimeout(r, 0));
    const h = await diff.hunks();
    if (n !== refresh) return;
    setHunks(h, next);
    const i = nearestHunk(h, anchor, before.oldText === next.oldText);
    if (i === null) return;
    diff.goToHunk(i);
    current.set(i);
  };
  effect(() => {
    const c = source.content();
    // Moves the view to what was read: a step of its own.
    if (c?.kind === "texts") untracked(() => void show(c));
  });

  // The view's own next and previous go by what is at the top of the view, which a short diff cannot scroll
  // to: the change at hand is counted here, and wraps around at the ends.
  const step = (dir: 1 | -1) => {
    const n = stats()?.hunks ?? 0;
    if (!diff || n === 0) return;
    const c = current();
    const i = c === null ? (dir === 1 ? 0 : n - 1) : (c + dir + n) % n;
    diff.goToHunk(i);
    current.set(i);
  };

  // The line to open the file at: the first new line selected, else the change at hand's first.
  const openLine = async (): Promise<number> => {
    const s = selected();
    if (s && s.side === "new") return Math.min(s.start, s.end);
    if (!diff) return 0;
    const at = current() ?? (await diff.currentHunk()) ?? 0;
    return hunks[at]?.newStart ?? 0;
  };
  const canOpen = props.change.kind !== "deleted";
  const openAt = async () => {
    if (canOpen) props.onOpenAt(await openLine());
  };

  cleanup(
    bind([
      {
        id: "diff.nextChange",
        title: "Next Change",
        category: "Changes",
        key: DIFF_KEYS.nextChange,
        run: () => void step(1),
      },
      {
        id: "diff.previousChange",
        title: "Previous Change",
        category: "Changes",
        key: DIFF_KEYS.previousChange,
        run: () => void step(-1),
      },
      {
        id: "diff.nextFile",
        title: "Next Changed File",
        category: "Changes",
        key: DIFF_KEYS.nextFile,
        when: () => props.file.index < props.file.count - 1,
        run: () => props.onFile(1),
      },
      {
        id: "diff.previousFile",
        title: "Previous Changed File",
        category: "Changes",
        key: DIFF_KEYS.previousFile,
        when: () => props.file.index > 0,
        run: () => props.onFile(-1),
      },
    ]),
  );

  // The file's annotations, found in the file as the diff shows it; resolved ones are not shown.
  const path = props.change.path;
  const mine = computed(() => props.notes.all().filter((a) => a.path === path && a.status !== "resolved"));
  const hasShown = computed(() => shown() !== null);
  const anchored = linkedSignal((): Awaited<ReturnType<typeof anchorAll>> => {
    hasShown();
    return [];
  });
  effect(() => {
    const list = mine();
    const t = shown();
    if (!t) return;
    let live = true;
    void anchorAll(list, t.newText).then((next) => {
      if (live) anchored.set(next);
    });
    return () => {
      live = false;
    };
  });
  const live = computed(() => anchored().filter((r) => !r.stale).map((r) => r.annotation));
  // As the code view does when it reads the file: the store follows the file.
  effect(() => {
    const t = shown();
    if (t && props.change.kind !== "deleted" && props.notes.loaded()) props.notes.anchorFile(path, t.newText);
  });
  // The view diffs other texts as they are set, the same counts or not: its changes are read again after.
  effect(() => {
    const t = shown();
    if (!t) return;
    setTimeout(() => readHunks(t), 0);
  });

  const draft = signal<DiffDraft | null>(null);
  const editing = signal<string | null>(null);
  const body = signal("");
  const intent = signal<Intent | null>(null);

  const places = computed(() => {
    const t = shown();
    const h = t ? hunksOf(t) : null;
    if (!t || !h) return [];
    return live().map((a) => ({ id: a.id, ...diffPlace(a, h, t.oldText) }));
  });
  const annotations = computed((): DiffAnnotation[] => {
    const d = draft();
    return d ? [...places(), { id: DRAFT, ...d.place }] : places();
  });
  /** The room an annotation's block takes in the diff: the same card the code view draws. */
  const annotationHeight = (value: DiffAnnotation): number => {
    if (value.id === DRAFT) {
      const d = draft();
      return d ? HEIGHTS.form(d.kind) : 0;
    }
    const a = live().find((x) => x.id === value.id);
    return a ? blockHeight(a, editing() === a.id) : 0;
  };

  // Annotations on unchanged lines far from a change are collapsed with them: their gaps are expanded,
  // once for each diff (a new one collapses them again).
  let expandedFor: HunkMap | null = null;
  let expanded = new Set<number>();
  effect(() => {
    const m = hunkMap();
    const gaps = m ? hiddenGaps(m.hunks, annotations()) : [];
    if (m !== expandedFor) {
      expandedFor = m;
      expanded = new Set();
    }
    if (!diff) return;
    for (const g of gaps) {
      if (expanded.has(g)) continue;
      expanded.add(g);
      // Opening a gap is a step of the view's own.
      untracked(() => diff?.expand(g));
    }
  });

  // What the selected lines are about, and so which actions they offer.
  const target = computed(() => {
    const t = shown();
    const s = selected();
    const h = t ? hunksOf(t) : null;
    return t && s && h ? diffTarget(h, t.oldText, t.newText, s) : null;
  });

  const startDraft = (kind: Kind, lines: DiffLineRange | null = selected()) => {
    const t = shown();
    const h = t ? hunksOf(t) : null;
    const to = t && h && lines ? diffTarget(h, t.oldText, t.newText, lines) : null;
    if (!t || !lines || !to) return;
    // Removed code can only be commented on.
    if (to.kind === "removed" && kind !== "comment") return;
    const reviewed = { base: baseName(props.base) };
    let base: Annotation;
    let prefix = "";
    if (to.kind === "removed") {
      base = { ...createRemovedComment({ path, text: t.newText, at: to.at, removed: to.removed, comment: "" }), ...reviewed };
    } else {
      let range = to.range;
      if (kind === "insertion") {
        // After the last line, as new lines.
        const line = blockLine(range);
        const at = { line, column: t.newText.split("\n")[line]?.length ?? 0 };
        range = { start: at, end: at };
        prefix = "\n";
      }
      base = { ...createAnnotation({ path, text: t.newText, range, content: { kind: "comment", text: "" } }), ...reviewed };
    }
    const place: DiffPlace = { side: lines.side, line: Math.max(lines.start, lines.end) };
    batch(() => {
      editing.set(null);
      intent.set(null);
      body.set("");
      draft.set({ kind, base, prefix, place });
    });
  };

  const endForm = () => {
    batch(() => {
      draft.set(null);
      editing.set(null);
      body.set("");
      selected.set(null);
    });
    diff?.setSelectedLines(null);
  };

  const saveDraft = () => {
    const d = draft();
    const t = shown();
    if (!d || !t) return;
    const found = anchor(d.base, t.newText);
    const now = new Date().toISOString();
    let made: Annotation;
    if (isRemoved(d.base)) {
      made = { ...((found.stale ? d.base : found.annotation) as Comment), text: body(), createdAt: now, ...(intent() ? { intent: intent()! } : {}) };
    } else {
      const content = draftContent(d.kind, body(), d.prefix, intent() ?? undefined);
      // Gone from the file while it was written: it is kept, and listed as stale.
      made = found.stale
        ? ({ ...d.base, ...content } as Annotation)
        : { ...createAnnotation({ path, text: t.newText, range: found.annotation.range, content, id: d.base.id }), base: d.base.base };
    }
    props.notes.add(made);
    endForm();
  };

  const startEdit = (a: Annotation) => {
    batch(() => {
      draft.set(null);
      body.set(editableText(a));
      intent.set(a.kind === "comment" ? (a.intent ?? null) : null);
      editing.set(a.id);
    });
  };

  const saveEdit = () => {
    const a = live().find((x) => x.id === editing());
    if (!a) return endForm();
    let next = withEditedText(a, body());
    if (next.kind === "comment") {
      const { intent: _, ...rest } = next;
      next = { ...rest, ...(intent() ? { intent: intent()! } : {}) };
    }
    // Changed after it was sent: the agent has not seen it as it is now.
    if (JSON.stringify(next) !== JSON.stringify(a)) props.notes.replace(a.status === "sent" ? { ...next, status: "pending" } : next);
    endForm();
  };

  const remove = (id: string) => {
    if (editing() === id) endForm();
    props.notes.remove(id);
  };

  cleanup(
    bind([
      {
        id: "annotate.diff.comment",
        title: "Comment",
        category: "Annotate",
        key: ACTION_KEYS.comment,
        when: () => target() !== null,
        run: () => startDraft("comment"),
      },
      {
        id: "annotate.diff.deletion",
        title: "Suggest Deletion",
        category: "Annotate",
        key: ACTION_KEYS.deletion,
        when: () => target()?.kind === "lines",
        run: () => startDraft("deletion"),
      },
      {
        id: "annotate.diff.insertion",
        title: "Suggest Insertion",
        category: "Annotate",
        key: ACTION_KEYS.insertion,
        when: () => target()?.kind === "lines",
        run: () => startDraft("insertion"),
      },
    ]),
  );

  const form = (kind: Kind, title: string, onSave: () => void) => (
    <AnnotationForm
      title={title}
      value={body()}
      placeholder={kind === "comment" ? "Write a comment" : kind === "deletion" ? "Why (optional)" : "The text to insert"}
      code={kind === "insertion"}
      canSave={kind === "deletion" || body().trim().length > 0}
      intent={intent()}
      onIntent={kind === "comment" ? (next) => intent.set(next) : undefined}
      onChange={(v) => body.set(v)}
      onSave={onSave}
      onCancel={endForm}
    />
  );

  const renderAnnotation = (value: DiffAnnotation) => {
    if (value.id === DRAFT) {
      return (
        <If when={draft()}>
          {(d) => form(d().kind, isRemoved(d().base) ? "Comment on removed code" : kindName(d().kind), saveDraft)}
        </If>
      );
    }
    return (
      <If when={live().find((a) => a.id === value.id)}>
        {(a) => (
          <If
            when={editing() === a().id}
            else={<AnnotationCard annotation={a()} hideRemoved={value.side === "old"} lineName={value.side === "old" ? "old line" : "new line"} onEdit={() => startEdit(a())} onDelete={() => remove(a().id)} />}
          >
            {form(a().kind, `Edit ${kindName(a()).toLowerCase()}`, saveEdit)}
          </If>
        )}
      </If>
    );
  };

  // Find, in the new text (or the old one). The diff view has no search of its own: the match gone to
  // has its line selected and scrolled to, and its collapsed lines expanded. Each match keeps its
  // character offsets, so two on one line are two places to go to, not one; when there are several, the
  // find bar shows them in a small preview, the current one stronger.
  const find = findSession();
  cleanup(
    bind([
      {
        id: "find.inFile",
        title: "Find in File",
        category: "Search",
        key: FIND_KEYS.open,
        keyOptions: { when: "always" },
        run: () => find.show(),
      },
    ]),
  );
  const findSide = signal<DiffSide>("new");
  const findText = computed(() => {
    const t = shown();
    return t ? (findSide() === "new" ? t.newText : t.oldText) : null;
  });
  const findStarts = computed(() => lineStarts(findText() ?? ""));
  interface DiffMatch extends Match {
    line: number;
  }
  const found = computed((): { matches: DiffMatch[]; error: string | null; text: string } | null => {
    const q = find.active();
    const text = findText();
    const re = q && text !== null ? compileQuery(q) : null;
    if (!re) return null;
    if (!(re instanceof RegExp)) return { matches: [], error: re.error, text: text ?? "" };
    const starts = findStarts();
    const matches = findMatches(text!, re).map((m) => ({ ...m, line: lineOf(starts, m.start) }));
    return { matches, error: null, text: text! };
  });
  const foundAt = signal<number | null>(null);

  let goN = 0;
  const goToMatch = async (i: number) => {
    foundAt.set(i);
    const line = untracked(found)?.matches[i]?.line;
    if (line === undefined || !diff) return;
    const side = untracked(findSide);
    ++goN;
    diff.setSelectedLines({ side, start: line, end: line });
    // A collapsed line is unfolded by the editor's reveal, and shown there.
    diff.revealLine(side, line);
  };
  const stepFound = (dir: 1 | -1) => {
    const count = untracked(found)?.matches.length ?? 0;
    if (count === 0) return;
    const c = untracked(foundAt);
    void goToMatch(c === null ? (dir === 1 ? 0 : count - 1) : (c + dir + count) % count);
  };
  // A new query, or the other side: its first match from the line gone to last (else the top).
  effect(() => {
    const f = found();
    untracked(() => {
      if (!f || f.matches.length === 0) {
        foundAt.set(null);
        goN++;
        diff?.setSelectedLines(selected());
        return;
      }
      const c = foundAt();
      const prior = c === null ? null : (f.matches[c]?.line ?? null);
      void goToMatch(firstFrom(f.matches, prior ?? 0, (m) => m.line) ?? 0);
    });
  });

  // The occurrences on the current match's line, when there is more than one: what the diff view's line
  // selection cannot tell apart.
  const findPreview = computed(() => {
    const f = found();
    const i = foundAt();
    if (!f || i === null) return null;
    const m = f.matches[i];
    if (!m) return null;
    const onLine = f.matches.filter((x) => x.line === m.line);
    if (onLine.length < 2) return null;
    const starts = findStarts();
    const lineStart = starts[m.line] ?? 0;
    const next = starts[m.line + 1];
    const lineEnd = next === undefined ? f.text.length : next - 1;
    const line = f.text.slice(lineStart, lineEnd);
    const first = onLine[0].start - lineStart;
    const last = onLine[onLine.length - 1].end - lineStart;
    const from = Math.max(0, first - 16);
    const to = Math.min(line.length, last + 16);
    const segments: { text: string; match: boolean; current: boolean }[] = [];
    if (from > 0) segments.push({ text: "…", match: false, current: false });
    let at = from;
    for (const x of onLine) {
      const start = Math.max(from, x.start - lineStart);
      const end = Math.min(to, x.end - lineStart);
      if (end <= start || start >= to) continue;
      if (start > at) segments.push({ text: line.slice(at, start), match: false, current: false });
      segments.push({ text: line.slice(start, end), match: true, current: x.start === m.start && x.end === m.end });
      at = end;
    }
    if (at < to) segments.push({ text: line.slice(at, to), match: false, current: false });
    if (to < line.length) segments.push({ text: "…", match: false, current: false });
    return {
      line: m.line,
      occurrence: onLine.indexOf(m) + 1,
      count: onLine.length,
      column: m.start - lineStart,
      segments,
    };
  });

  // A line selected in the diff is the query, when it is one line.
  const selectedFindText = () => {
    const s = selected();
    const t = shown();
    if (!s || !t) return null;
    const text = s.side === "new" ? t.newText : t.oldText;
    const starts = lineStarts(text);
    const start = starts[s.start];
    if (start === undefined) return null;
    const end = starts[s.end + 1] === undefined ? text.length : starts[s.end + 1] - 1;
    return text.slice(start, Math.max(start, end));
  };

  find.attach({
    result: () => {
      const f = found();
      return f ? { count: f.matches.length, current: foundAt(), error: f.error } : null;
    },
    next: () => stepFound(1),
    previous: () => stepFound(-1),
    selectedText: selectedFindText,
    current: () => null,
    focus: () => diff?.node.focus(),
  });
  // Rendered, the Markdown is not searched: find shows the diff.
  effect(() => {
    if (find.open()) untracked(() => rendered() && rendered.set(false));
  });

  const changeLabel = () => {
    const s = stats();
    if (!s) return "";
    if (s.hunks === 0) return "No changes";
    const c = current();
    return c === null ? (s.hunks === 1 ? "1 change" : `${s.hunks} changes`) : `Change ${c + 1} of ${s.hunks}`;
  };

  return (
    <View
      testID="diff-pane"
      class="flex-1 bg-background"
      onMouseEnter={() => hovering.set(true)}
      onMouseMove={() => hovering.set(true)}
      onMouseLeave={() => hovering.set(false)}
    >
      <View class="h-9 flex-row items-center gap-1 border-b border-border pl-5 pr-2">
        <View class="flex-1 flex-row items-center gap-2" selectable>
          {/* The path as breadcrumbs: quiet folders, then the file's name. One text, so it reads as the path. */}
          <Text testID="diff-path" class="line-clamp-1 text-(length:--text-sm) leading-[1.4286] text-foreground" style={{ flexShrink: 1, textOverflow: "ellipsis-middle" }}>
            <Text class="text-(length:--text-xs) leading-[1.4286] text-muted-foreground">
              {props.change.from !== undefined ? `${props.change.from} → ` : ""}
              {/* "src / search / ": the folders spaced apart. */}
              {props.change.path.split("/").slice(0, -1).map((folder) => `${folder} / `).join("")}
            </Text>
            <Text class="text-(length:--text-sm) leading-[1.4286] font-semibold text-foreground">
              {props.change.path.slice(props.change.path.lastIndexOf("/") + 1)}
            </Text>
          </Text>
          <If when={stats()}>
            {(s) => (
              <Text testID="diff-stats" class="flex-none font-mono text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
                <Text class="font-mono text-(length:--text-xs) leading-[1.3333] text-change-added">{`+${s().added}`}</Text>
                {" "}
                <Text class="font-mono text-(length:--text-xs) leading-[1.3333] text-change-deleted">{`−${s().deleted}`}</Text>
              </Text>
            )}
          </If>
        </View>
        <If when={!rendered()}>
          <Text testID="change-position" class="flex-none text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
            {changeLabel()}
          </Text>
          <ToolButton testID="change-previous" label="Previous change" icon="chevron-up" onPress={() => void step(-1)} />
          <ToolButton testID="change-next" label="Next change" icon="chevron-down" onPress={() => void step(1)} />
        </If>
        <View class="mx-1 h-4 w-px bg-border" />
        <ToolButton testID="file-previous" label="Previous file" icon="chevron-left" disabled={props.file.index <= 0} onPress={() => props.onFile(-1)} />
        <Text testID="file-position" class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
          {`${props.file.index + 1} / ${props.file.count}`}
        </Text>
        <ToolButton
          testID="file-next"
          label="Next file"
          icon="chevron-right"
          disabled={props.file.index >= props.file.count - 1}
          onPress={() => props.onFile(1)}
        />
        <If when={isMarkdown}>
          <ToolButton
            testID="diff-rendered"
            label={rendered() ? "Show the diff" : "Show rendered"}
            icon="book-open"
            on={rendered()}
            onPress={() => {
              if (!rendered() && find.open()) find.close();
              rendered.update((v) => !v);
            }}
          />
        </If>
        <If when={!rendered()}>
          {/* One segmented control: the layout not shown is the `diff-layout` switch. */}
          <View class="flex-row gap-0.5 rounded-[7px] bg-muted p-0.5">
            <If
              when={layout() === "unified"}
              else={
                <View class="flex-row gap-0.5">
                  <IconButton testID="diff-layout" name="file-text" label="Show unified" segment onPress={() => layout.set("unified")} />
                  <IconButton testID="diff-split-shown" name="columns-2" label="Side by side" segment pressed onPress={() => {}} />
                </View>
              }
            >
              <View class="flex-row gap-0.5">
                <IconButton testID="diff-unified-shown" name="file-text" label="Unified" segment pressed onPress={() => {}} />
                <IconButton testID="diff-layout" name="columns-2" label="Show side by side" segment onPress={() => layout.set("split")} />
              </View>
            </If>
          </View>
        </If>
        <If when={canOpen}>
          <ToolButton testID="diff-open" label="Open in the code view at this line" icon="external-link" onPress={() => void openAt()} />
        </If>
      </View>
      <If when={find.open()}>
        {/* A row of its own here, so it never covers a match of either side. */}
        <View class="items-end border-b border-border px-3.5 py-1.5">
        <FindBar find={find}>
          <FindToggle
            testID="find-old"
            label="Find in the old text"
            text="Old"
            on={findSide() === "old"}
            onPress={() => findSide.update((s) => (s === "new" ? "old" : "new"))}
          />
          <If when={findPreview()}>
            {(p) => (
              <View
                testID="diff-find-match"
                accessibilityLabel={`Match ${p().occurrence} of ${p().count} on line ${p().line + 1}, column ${p().column + 1}`}
                class="max-w-80 flex-row items-center overflow-hidden rounded-sm border border-border px-1.5 py-0.5"
              >
                <Text class="mr-1 font-mono text-(length:--text-xs) leading-[1.3333] text-muted-foreground" style={codeInputStyle()}>{`${p().line + 1}:`}</Text>
                <Each of={p().segments}>
                  {(part) => (
                    <Text
                      class={`font-mono text-(length:--text-xs) leading-[1.3333] ${
                        part().current
                          ? "rounded-sm bg-find-current text-foreground"
                          : part().match
                            ? "rounded-sm bg-find text-foreground"
                            : "text-muted-foreground"
                      }`}
                      style={codeInputStyle()}
                    >
                      {part().text}
                    </Text>
                  )}
                </Each>
              </View>
            )}
          </If>
        </FindBar>
        </View>
      </If>
      <If when={source.content()} else={<Note text="Reading the diff…" />}>
        {(c) => (
          <If when={c().kind === "texts"} else={<Note text={describe(c() as Exclude<DiffContent, Texts>)} />}>
            <If when={shown()}>
              {(texts) => (
                <View class="flex-1">
                  <If when={texts().bom}>
                    {(bom) => (
                      <Text testID="diff-bom" class="border-b border-border px-3 py-1 text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
                        {`Byte order mark ${bom()}`}
                      </Text>
                    )}
                  </If>
                  <If when={layout() === "split" && !rendered()}>
                    <View class="flex-row border-b border-border">
                      <Text testID="diff-heading-old" class="line-clamp-1 flex-1 border-r border-border px-5 py-1 text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
                        {props.headings.old}
                      </Text>
                      <Text testID="diff-heading-new" class="line-clamp-1 flex-1 px-5 py-1 text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
                        {props.headings.new}
                      </Text>
                    </View>
                  </If>
                  {/* Hidden, not unmounted, while Markdown is rendered: the view keeps its place. */}
                  <View class={rendered() ? "hidden" : "flex-1"}>
                    <DiffText
                      vimScope={props.scope}
                      testID="diff-view"
                      onRef={(r) => (diff = r)}
                      oldValue={texts().oldText}
                      newValue={texts().newText}
                      // The path this pane was made for: the change is gone by the time Vim
                      // reads it on the way out.
                      path={path}
                      fontFamily={codeFontFamily()}
                      fontSize={codeFontSize()}
                      lineHeight={codeFontLine()}
                      fontFeatures={codeFontFeatures()}
                      layout={layout()}
                      onStatsChange={(next) => {
                        stats.set(next);
                        const t = shown();
                        if (t) readHunks(t);
                      }}
                      onLineSelectionChange={(range) => selected.set(range)}
                      annotations={annotations()}
                      annotationHeight={annotationHeight}
                      renderAnnotation={renderAnnotation}
                      renderAddAnnotation={(lines) => (
                        <Button
                          testID="diff-add"
                          accessibilityLabel="Comment"
                          onPress={() => startDraft("comment", lines)}
                          class="h-[18px] w-[18px] items-center justify-center rounded-sm bg-primary-fill hover:bg-primary-fill/90"
                        >
                          <Icon testID="diff-add:icon" name="plus" tone="on-primary" size={12} />
                        </Button>
                      )}
                    />
                    <If when={target() !== null && draft() === null && editing() === null}>
                      <SelectionActions onAction={(kind) => startDraft(kind)} commentOnly={target()?.kind === "removed"} />
                    </If>
                  </View>
                  <If when={rendered()}>
                    <MarkdownChanges texts={texts()} />
                  </If>
                </View>
              )}
            </If>
          </If>
        )}
      </If>
    </View>
  );
}
