// One opened file's state while its folder is open: the text on disk it
// follows, the user's unsaved edits and their undo history, how it is shown,
// and where it was left. Switching files unmounts the editor but keeps this,
// so nothing is lost and no hidden editor stays mounted.

import { batch, computed, effect, signal } from "nsh";
import path from "path";
import type { Range } from "../annotations/model";
import type { MarkdownMode } from "../code/CodeView";
import { editorText, lineEnding, setUnsaved, withLineEnding } from "./edit";
import { type FileState, fileState } from "./fileState";
import { findSession, type FindSession } from "../code/FindBar";
import { openFile, type OpenFile, type SaveResult } from "./openFile";
import { remapPath } from "./operations";

/** A caret or selection in the editor, lines and columns from 0. */
export const NO_SELECTION: Range = { start: { line: 0, column: 0 }, end: { line: 0, column: 0 } };

/** How an image is zoomed: fitted to the view, or a scale (1 is actual pixels). */
export type ImageZoom = number | "fit";

/** How many steps of undo one file keeps. Older steps are dropped. */
export const UNDO_STEPS = 100;

/** A file opened in the folder: its disk state, edits, view state and history. */
export interface FileSession {
  readonly file: string;
  readonly open: OpenFile;
  /** The editor's text while it differs from the file's, else `null` (reactive). */
  buffer(): string | null;
  /** The text the editor shows (reactive). */
  value(): string;
  /** The text as it would be saved, the file's line endings included (reactive). */
  text(): string;
  /** Whether the user's edits are not saved (reactive). */
  unsaved(): boolean;
  /** How the file stands with the disk (reactive). */
  state(): FileState;
  /** Whether the edits conflict with the disk (reactive). */
  conflict(): boolean;
  /** Whether the file was deleted or renamed on disk (reactive). */
  gone(): boolean;
  /** Why the last save did not happen, if it did not (reactive). */
  notice(): string | null;
  /** It can be edited (reactive). */
  canEdit(): boolean;
  /** Editing is on (reactive). */
  editable(): boolean;
  setEditable(on: boolean): void;
  /** How a Markdown file is shown (reactive). */
  mode(): MarkdownMode;
  setMode(mode: MarkdownMode): void;
  /** The selection in the code view (reactive). */
  selection(): Range;
  setSelection(selection: Range): void;
  /** The line (from 0) at the top of the view, as it was last shown. */
  topLine(): number;
  setTopLine(line: number): void;
  /** How an image is zoomed: fitted, or a scale (1 is actual pixels). */
  imageZoom(): ImageZoom;
  setImageZoom(zoom: ImageZoom): void;
  /** The file's find query and bar. */
  readonly find: FindSession;
  /** Changes the editor's text from a user edit. */
  edit(next: string): void;
  /** Shows `text` as the unsaved edits of a file that does not exist yet, to be created on save. */
  startWith(text: string): void;
  /** Takes one edit back, or does it again; says whether it did. */
  undo(): boolean;
  redo(): boolean;
  /** Edits until `endGroup` are one step of undo. */
  beginGroup(): void;
  endGroup(): void;
  /** Saves the edits; says whether it did. */
  save(): Promise<boolean>;
  /** Writes the edits over the disk's version (Keep mine), or creates the file again; after the user confirms. */
  write(how: "over" | "recreate"): Promise<boolean>;
  /** Drops the edits for the disk's text. */
  discard(): void;
  /** Stops following the disk and forgets the session. */
  dispose(): void;
  /** Follows the file at `next` after a rename or move, keeping its edits and history. */
  relocate(next: string): void;
}

/** Opens `file` and keeps its state until it is disposed. */
export function fileSession(initialFile: string): FileSession {
  let filePath = initialFile;
  // Reconciled with the edits whenever the disk, or the edits, change.
  const open = openFile(filePath, { onDisk: () => effectSync(open.text()) });
  const buffer = signal<string | null>(null);
  const editable = signal(false);
  const mode = signal<MarkdownMode>("rendered");
  const selection = signal<Range>(NO_SELECTION);
  const notice = signal<string | null>(null);
  const diskMoved = signal(false);
  const find = findSession();
  let base = "";
  let top = 0;
  let zoom: ImageZoom = "fit";

  const diskText = () => open.text() ?? "";
  const unsaved = computed(() => buffer() !== null);
  const value = computed(() => buffer() ?? editorText(diskText()));
  const text = computed(() => {
    const b = buffer();
    return b === null ? diskText() : withLineEnding(b, lineEnding(diskText()));
  });
  const gone = computed(() => open.state() === "gone");
  const state = computed(() => fileState(open.state(), unsaved(), diskMoved()));
  const conflict = computed(() => state() === "conflict");
  const canEdit = computed(() => open.content()?.kind === "text" || buffer() !== null);

  // The undo history is the app's, not the editor's: an editor that comes
  // back after a switch starts with an empty history of its own.
  let undoValues: string[] = [];
  let undoIndex = -1;
  // A group of edits is one step: its first edit adds it, the rest replace it.
  let grouping = false;
  let grouped = false;
  const resetHistory = (value: string) => {
    grouped = false;
    undoValues = [value];
    undoIndex = 0;
  };
  const remember = (next: string) => {
    if (undoIndex < 0) {
      undoValues = [next];
      undoIndex = 0;
      return;
    }
    if (grouping && grouped) {
      undoValues[undoIndex] = next;
      return;
    }
    if (undoValues[undoIndex] === next) return;
    grouped = grouping;
    undoValues = undoValues.slice(0, undoIndex + 1);
    undoValues.push(next);
    if (undoValues.length > UNDO_STEPS) undoValues.splice(0, undoValues.length - UNDO_STEPS);
    undoIndex = undoValues.length - 1;
  };
  /** The disk's text as the editor holds it, or `null` when the disk is not text. */
  const diskValue = () => {
    const disk = open.text();
    return disk === null ? null : editorText(disk);
  };
  /** Sets the edits (`null`: none) and reconciles them with the disk. */
  const setBuffer = (next: string | null) =>
    batch(() => {
      buffer.set(next);
      effectSync(open.text());
    });
  const showHistory = (next: string) => {
    const disk = diskValue();
    if (disk !== null && next === disk) {
      base = diskText();
      setBuffer(null);
    } else {
      if (buffer() === null) base = diskText();
      setBuffer(next);
    }
  };

  const edit = (next: string) => {
    const disk = diskValue();
    const current = buffer() ?? (disk ?? "");
    // A file that is not text (binary, too large) is not what the retained text would return to.
    if (disk !== null && next === disk) {
      if (undoIndex < 0) resetHistory(next);
      // A group's step is what it ends with, the disk's text included.
      else if (grouping) remember(next);
      return setBuffer(null);
    }
    if (undoIndex < 0) resetHistory(current);
    remember(next);
    if (buffer() === null) base = open.text() ?? "";
    setBuffer(next);
  };

  const undo = (): boolean => {
    if (undoIndex <= 0) return false;
    grouped = false;
    undoIndex--;
    showHistory(undoValues[undoIndex]);
    return true;
  };
  const redo = (): boolean => {
    if (undoIndex < 0 || undoIndex >= undoValues.length - 1) return false;
    grouped = false;
    undoIndex++;
    showHistory(undoValues[undoIndex]);
    return true;
  };

  // As the disk's text is read again while there are edits: back to where
  // they began, no conflict; the same as the edits, nothing is unsaved.
  let lastDisk: string | null = null;
  function effectSync(disk: string | null) {
    const b = buffer();
    const diskChanged = disk !== lastDisk;
    lastDisk = disk;
    if (b === null) {
      // A reload replaces what undo starts from; an undo back to the disk does not.
      if (diskChanged && undoIndex >= 0) resetHistory(disk === null ? "" : editorText(disk));
      diskMoved.set(false);
      return;
    }
    // Replaced on disk by a file that is not text (binary, too large); a
    // missing file with a new file's text is simply unsaved.
    if (disk === null) {
      diskMoved.set(!open.missing() && open.content() !== null);
      return;
    }
    if (open.state() !== "gone" && editorText(disk) === b) {
      base = disk;
      batch(() => {
        diskMoved.set(false);
        buffer.set(null);
      });
      return;
    }
    diskMoved.set(disk !== base);
  }

  /** After a write of `written`, made from the editor's text `b`: says whether it saved. */
  const settle = (result: SaveResult, b: string, written: string): boolean => {
    if (result.kind !== "saved") {
      notice.set(
        result.kind === "conflict" && !result.message
          ? "Not saved: the file changed on disk since it was opened"
          : `Not saved: ${result.message}`,
      );
      return false;
    }
    notice.set(null);
    base = written;
    batch(() => {
      diskMoved.set(false);
      // Typed on while it saved: still unsaved.
      if (buffer() === b) setBuffer(null);
    });
    return true;
  };

  let saving: Promise<boolean> | null = null;
  const write = (how: "save" | "over" | "recreate"): Promise<boolean> => {
    saving ??= (async () => {
      const b = buffer();
      if (b === null) return true;
      const written = withLineEnding(b, lineEnding(base));
      const result =
        how === "save"
          ? open.missing()
            ? await open.create(written)
            : await open.save(written, base)
          : how === "recreate"
            ? await open.recreate(written)
            : await open.save(written, open.text());
      return settle(result, b, written);
    })().finally(() => (saving = null));
    return saving;
  };
  const save = () => write("save");

  const discard = () => {
    notice.set(null);
    const disk = diskText();
    base = disk;
    if (open.content()?.kind === "text") resetHistory(editorText(disk));
    else {
      undoValues = [];
      undoIndex = -1;
    }
    setBuffer(null);
  };

  // Every file with unsaved changes is known, whether shown or not.
  effect(() =>
    setUnsaved(filePath, unsaved() ? { file: filePath, conflict: conflict(), gone: gone(), save, discard } : null),
  );

  return {
    get file() {
      return filePath;
    },
    open,
    buffer: () => buffer(),
    value: () => value(),
    text: () => text(),
    unsaved: () => unsaved(),
    state: () => state(),
    conflict: () => conflict(),
    gone: () => gone(),
    notice: () => notice(),
    canEdit: () => canEdit(),
    editable: () => editable(),
    setEditable: (on) => editable.set(on),
    mode: () => mode(),
    setMode: (next) => mode.set(next),
    selection: () => selection(),
    setSelection: (next) => selection.set(next),
    topLine: () => top,
    setTopLine: (line) => (top = Math.max(0, line)),
    imageZoom: () => zoom,
    setImageZoom: (next) => (zoom = next),
    find,
    edit,
    startWith(text: string) {
      if (buffer() !== null) return;
      base = "";
      resetHistory(text);
      setBuffer(text);
    },
    undo,
    redo,
    beginGroup() {
      grouping = true;
      grouped = false;
    },
    endGroup() {
      grouping = false;
    },
    save,
    write: (how) => write(how),
    discard,
    relocate(next: string) {
      if (next === filePath) return;
      const hadUnsaved = unsaved();
      setUnsaved(filePath, null);
      filePath = next;
      open.relocate(next);
      if (hadUnsaved) {
        setUnsaved(filePath, { file: filePath, conflict: conflict(), gone: gone(), save, discard });
      }
    },
    dispose() {
      setUnsaved(filePath, null);
      open.close();
    },
  };
}

/** The sessions of one folder: each file's state stays while the folder is open. */
export interface FileSessions {
  /** `file`'s session, made if it is not open yet. */
  open(file: string): FileSession;
  /** The session of `file` if it was opened, without making one. */
  get(file: string): FileSession | null;
  /** Every file opened in the folder, shown or not. */
  all(): FileSession[];
  /** Every file with unsaved changes, for the header. */
  unsaved(): FileSession[];
  /** Closes every file and forgets them (the folder is closed). */
  dispose(): void;
  /** Follows every session at or under `from` at `to` after a rename or move. */
  relocate(from: string, to: string): void;
}

export function fileSessions(): FileSessions {
  const map = new Map<string, FileSession>();
  return {
    open(file) {
      let session = map.get(file);
      if (!session) {
        session = fileSession(file);
        map.set(file, session);
      }
      return session;
    },
    get: (file) => map.get(file) ?? null,
    all: () => [...map.values()],
    unsaved: () => [...map.values()].filter((s) => s.unsaved()),
    relocate(from, to) {
      for (const [key, session] of [...map]) {
        const next = remapPath(key, from, to);
        if (next === key) continue;
        map.delete(key);
        session.relocate(next);
        map.set(next, session);
      }
    },
    dispose() {
      for (const session of map.values()) session.dispose();
      map.clear();
    },
  };
}

/** The file's name, for a session in a sentence. */
export function sessionName(session: FileSession): string {
  return path.basename(session.file);
}
