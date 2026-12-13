// Every editor command that applies to editing text, as app commands: the
// palette, the Edit menu and the keybindings page see them, and their
// default keys follow VS Code's per platform. The run function hands the
// command to the active code view's editor; editing commands apply only
// while its text is editable, caret and selection commands in read-only
// views too.

import { platform, type OS } from "nsh";
import type { EditorCommand } from "nsh/base";
import type { AppCommand } from "../app/commands";
import { editorTarget } from "./target";

/** Commands that need a language server this app does not have, and undo/redo, which the file view owns. */
export const NOT_APPLICABLE: readonly EditorCommand[] = ["showCompletions", "goToDefinition", "showCodeActions", "undo", "redo"];

/** The EditorCommands this registry exposes. */
export type ExposedEditorCommand = Exclude<EditorCommand, "showCompletions" | "goToDefinition" | "showCodeActions" | "undo" | "redo">;

type Category = "Edit" | "Selection" | "Go";

interface Definition {
  command: ExposedEditorCommand;
  /** Its id: `editor.<command>`. */
  id: string;
  title: string;
  category: Category;
  /** It changes the text, so it is disabled in a read-only view. */
  editing: boolean;
  /** VS Code's key for the command on `os`; none where VS Code uses a chord. */
  key: (os: OS) => string | null;
}

/** A key that is the same on every platform. */
const same = (keystroke: string) => (_os: OS) => keystroke;
/** No default key: VS Code uses a chord there, or has none. */
const none = (_os: OS): string | null => null;
/** VS Code writes some keys with the Apple or the other modifier. */
const appleOrOther = (apple: string, other: string | null) => (os: OS): string | null => (os === "macos" ? apple : other);

const definitions: readonly Definition[] = [
  // Moving the caret.
  { command: "moveLeft", id: "editor.moveLeft", title: "Cursor Left", category: "Selection", editing: false, key: same("left") },
  { command: "moveRight", id: "editor.moveRight", title: "Cursor Right", category: "Selection", editing: false, key: same("right") },
  { command: "moveUp", id: "editor.moveUp", title: "Cursor Up", category: "Selection", editing: false, key: same("up") },
  { command: "moveDown", id: "editor.moveDown", title: "Cursor Down", category: "Selection", editing: false, key: same("down") },
  { command: "moveWordLeft", id: "editor.moveWordLeft", title: "Cursor Word Left", category: "Selection", editing: false, key: appleOrOther("alt+left", "ctrl+left") },
  { command: "moveWordRight", id: "editor.moveWordRight", title: "Cursor Word Right", category: "Selection", editing: false, key: appleOrOther("alt+right", "ctrl+right") },
  { command: "moveLineStart", id: "editor.moveLineStart", title: "Cursor Line Start", category: "Selection", editing: false, key: appleOrOther("mod+left", "home") },
  { command: "moveLineEnd", id: "editor.moveLineEnd", title: "Cursor Line End", category: "Selection", editing: false, key: appleOrOther("mod+right", "end") },
  { command: "movePageUp", id: "editor.movePageUp", title: "Cursor Page Up", category: "Selection", editing: false, key: same("pageup") },
  { command: "movePageDown", id: "editor.movePageDown", title: "Cursor Page Down", category: "Selection", editing: false, key: same("pagedown") },
  { command: "moveDocumentStart", id: "editor.moveDocumentStart", title: "Cursor Top", category: "Selection", editing: false, key: appleOrOther("mod+up", "ctrl+home") },
  { command: "moveDocumentEnd", id: "editor.moveDocumentEnd", title: "Cursor Bottom", category: "Selection", editing: false, key: appleOrOther("mod+down", "ctrl+end") },
  { command: "moveToMatchingBracket", id: "editor.moveToMatchingBracket", title: "Go to Matching Bracket", category: "Go", editing: false, key: same("mod+shift+\\") },

  // Extending selections.
  { command: "selectLeft", id: "editor.selectLeft", title: "Select Left", category: "Selection", editing: false, key: same("shift+left") },
  { command: "selectRight", id: "editor.selectRight", title: "Select Right", category: "Selection", editing: false, key: same("shift+right") },
  { command: "selectUp", id: "editor.selectUp", title: "Select Up", category: "Selection", editing: false, key: same("shift+up") },
  { command: "selectDown", id: "editor.selectDown", title: "Select Down", category: "Selection", editing: false, key: same("shift+down") },
  { command: "selectWordLeft", id: "editor.selectWordLeft", title: "Select Word Left", category: "Selection", editing: false, key: appleOrOther("shift+alt+left", "ctrl+shift+left") },
  { command: "selectWordRight", id: "editor.selectWordRight", title: "Select Word Right", category: "Selection", editing: false, key: appleOrOther("shift+alt+right", "ctrl+shift+right") },
  { command: "selectLineStart", id: "editor.selectLineStart", title: "Select Line Start", category: "Selection", editing: false, key: appleOrOther("shift+mod+left", "shift+home") },
  { command: "selectLineEnd", id: "editor.selectLineEnd", title: "Select Line End", category: "Selection", editing: false, key: appleOrOther("shift+mod+right", "shift+end") },
  { command: "selectPageUp", id: "editor.selectPageUp", title: "Select Page Up", category: "Selection", editing: false, key: same("shift+pageup") },
  { command: "selectPageDown", id: "editor.selectPageDown", title: "Select Page Down", category: "Selection", editing: false, key: same("shift+pagedown") },
  { command: "selectDocumentStart", id: "editor.selectDocumentStart", title: "Select Top", category: "Selection", editing: false, key: appleOrOther("shift+mod+up", "ctrl+shift+home") },
  { command: "selectDocumentEnd", id: "editor.selectDocumentEnd", title: "Select Bottom", category: "Selection", editing: false, key: appleOrOther("shift+mod+down", "ctrl+shift+end") },
  { command: "selectAll", id: "editor.selectAll", title: "Select All", category: "Selection", editing: false, key: same("mod+a") },
  { command: "selectLine", id: "editor.selectLine", title: "Select Line", category: "Selection", editing: false, key: same("mod+l") },
  { command: "selectWord", id: "editor.selectWord", title: "Select Word", category: "Selection", editing: false, key: none },
  { command: "selectNextOccurrence", id: "editor.selectNextOccurrence", title: "Add Selection to Next Find Match", category: "Selection", editing: false, key: same("mod+d") },
  { command: "selectAllOccurrences", id: "editor.selectAllOccurrences", title: "Select All Find Matches", category: "Selection", editing: false, key: same("mod+shift+l") },
  { command: "selectPreviousOccurrence", id: "editor.selectPreviousOccurrence", title: "Add Selection to Previous Find Match", category: "Selection", editing: false, key: none },
  { command: "addCaretAbove", id: "editor.addCaretAbove", title: "Add Cursor Above", category: "Selection", editing: false, key: appleOrOther("mod+alt+up", "ctrl+alt+up") },
  { command: "addCaretBelow", id: "editor.addCaretBelow", title: "Add Cursor Below", category: "Selection", editing: false, key: appleOrOther("mod+alt+down", "ctrl+alt+down") },
  { command: "singleSelection", id: "editor.singleSelection", title: "Remove Secondary Cursors", category: "Selection", editing: false, key: same("escape") },
  { command: "undoSelection", id: "editor.undoSelection", title: "Undo Cursor Selection", category: "Selection", editing: false, key: same("mod+u") },
  { command: "redoSelection", id: "editor.redoSelection", title: "Redo Cursor Selection", category: "Selection", editing: false, key: same("mod+shift+u") },
  { command: "expandSelection", id: "editor.expandSelection", title: "Expand Selection", category: "Selection", editing: false, key: appleOrOther("ctrl+shift+right", "shift+alt+right") },
  { command: "shrinkSelection", id: "editor.shrinkSelection", title: "Shrink Selection", category: "Selection", editing: false, key: appleOrOther("ctrl+shift+left", "shift+alt+left") },
  { command: "splitSelectionIntoLines", id: "editor.splitSelectionIntoLines", title: "Add Cursors to Line Ends", category: "Selection", editing: false, key: same("shift+alt+i") },
  { command: "selectSubwordLeft", id: "editor.selectSubwordLeft", title: "Select Subword Left", category: "Selection", editing: false, key: same("ctrl+alt+shift+left") },
  { command: "selectSubwordRight", id: "editor.selectSubwordRight", title: "Select Subword Right", category: "Selection", editing: false, key: same("ctrl+alt+shift+right") },
  { command: "selectParagraphUp", id: "editor.selectParagraphUp", title: "Select Paragraph Up", category: "Selection", editing: false, key: same("mod+shift+alt+up") },
  { command: "selectParagraphDown", id: "editor.selectParagraphDown", title: "Select Paragraph Down", category: "Selection", editing: false, key: same("mod+shift+alt+down") },

  // Changing the text.
  { command: "deleteBackward", id: "editor.deleteBackward", title: "Delete Left", category: "Edit", editing: true, key: same("backspace") },
  { command: "deleteForward", id: "editor.deleteForward", title: "Delete Right", category: "Edit", editing: true, key: same("delete") },
  { command: "deleteWordLeft", id: "editor.deleteWordLeft", title: "Delete Word Left", category: "Edit", editing: true, key: appleOrOther("alt+backspace", "ctrl+backspace") },
  { command: "deleteWordRight", id: "editor.deleteWordRight", title: "Delete Word Right", category: "Edit", editing: true, key: appleOrOther("alt+delete", "ctrl+delete") },
  { command: "deleteToLineStart", id: "editor.deleteToLineStart", title: "Delete All Left", category: "Edit", editing: true, key: appleOrOther("mod+backspace", null) },
  { command: "deleteToLineEnd", id: "editor.deleteToLineEnd", title: "Delete All Right", category: "Edit", editing: true, key: none },
  { command: "deleteLine", id: "editor.deleteLine", title: "Delete Line", category: "Edit", editing: true, key: same("mod+shift+k") },
  { command: "newline", id: "editor.newline", title: "Insert Line Break", category: "Edit", editing: true, key: same("enter") },
  { command: "newlineBelow", id: "editor.newlineBelow", title: "Insert Line Below", category: "Edit", editing: true, key: same("mod+enter") },
  { command: "newlineAbove", id: "editor.newlineAbove", title: "Insert Line Above", category: "Edit", editing: true, key: same("mod+shift+enter") },
  { command: "indent", id: "editor.indent", title: "Indent Line", category: "Edit", editing: true, key: same("mod+]") },
  { command: "outdent", id: "editor.outdent", title: "Unindent Line", category: "Edit", editing: true, key: same("mod+[") },
  { command: "toggleComment", id: "editor.toggleComment", title: "Toggle Line Comment", category: "Edit", editing: true, key: same("mod+/") },
  { command: "toggleBlockComment", id: "editor.toggleBlockComment", title: "Toggle Block Comment", category: "Edit", editing: true, key: same("shift+alt+a") },
  { command: "moveLinesUp", id: "editor.moveLinesUp", title: "Move Line Up", category: "Edit", editing: true, key: same("alt+up") },
  { command: "moveLinesDown", id: "editor.moveLinesDown", title: "Move Line Down", category: "Edit", editing: true, key: same("alt+down") },
  { command: "duplicateLinesUp", id: "editor.duplicateLinesUp", title: "Copy Line Up", category: "Edit", editing: true, key: same("shift+alt+up") },
  { command: "duplicateLinesDown", id: "editor.duplicateLinesDown", title: "Copy Line Down", category: "Edit", editing: true, key: same("shift+alt+down") },
  { command: "joinLines", id: "editor.joinLines", title: "Join Lines", category: "Edit", editing: true, key: same("ctrl+j") },
  // Elsewhere ctrl+t is Go to Symbol in Folder, as in VS Code.
  { command: "transposeCharacters", id: "editor.transposeCharacters", title: "Transpose Characters around the Cursor", category: "Edit", editing: true, key: appleOrOther("ctrl+t", null) },
  { command: "copy", id: "editor.copy", title: "Copy", category: "Edit", editing: false, key: same("mod+c") },
  { command: "cut", id: "editor.cut", title: "Cut", category: "Edit", editing: true, key: same("mod+x") },
  { command: "paste", id: "editor.paste", title: "Paste", category: "Edit", editing: true, key: same("mod+v") },
  { command: "findNext", id: "editor.findNext", title: "Find Next", category: "Edit", editing: false, key: same("f3") },
  { command: "findPrevious", id: "editor.findPrevious", title: "Find Previous", category: "Edit", editing: false, key: same("shift+f3") },
  { command: "findWithSelection", id: "editor.findWithSelection", title: "Find with Selection", category: "Edit", editing: false, key: none },
  { command: "moveSubwordLeft", id: "editor.moveSubwordLeft", title: "Cursor Subword Left", category: "Edit", editing: false, key: same("ctrl+alt+left") },
  { command: "moveSubwordRight", id: "editor.moveSubwordRight", title: "Cursor Subword Right", category: "Edit", editing: false, key: same("ctrl+alt+right") },
  { command: "moveParagraphUp", id: "editor.moveParagraphUp", title: "Move Paragraph Up", category: "Edit", editing: false, key: same("mod+shift+up") },
  { command: "moveParagraphDown", id: "editor.moveParagraphDown", title: "Move Paragraph Down", category: "Edit", editing: false, key: same("mod+shift+down") },
  { command: "sortLinesAscending", id: "editor.sortLinesAscending", title: "Sort Lines Ascending", category: "Edit", editing: true, key: none },
  { command: "sortLinesDescending", id: "editor.sortLinesDescending", title: "Sort Lines Descending", category: "Edit", editing: true, key: none },
  { command: "transformToUppercase", id: "editor.transformToUppercase", title: "Transform to Uppercase", category: "Edit", editing: true, key: none },
  { command: "transformToLowercase", id: "editor.transformToLowercase", title: "Transform to Lowercase", category: "Edit", editing: true, key: none },
  { command: "transformToTitleCase", id: "editor.transformToTitleCase", title: "Transform to Title Case", category: "Edit", editing: true, key: none },
  { command: "trimTrailingWhitespace", id: "editor.trimTrailingWhitespace", title: "Trim Trailing Whitespace", category: "Edit", editing: true, key: none },

  // Folding.
  { command: "fold", id: "editor.fold", title: "Fold", category: "Edit", editing: false, key: appleOrOther("mod+alt+[", "ctrl+shift+[") },
  { command: "unfold", id: "editor.unfold", title: "Unfold", category: "Edit", editing: false, key: appleOrOther("mod+alt+]", "ctrl+shift+]") },
  { command: "foldAll", id: "editor.foldAll", title: "Fold All", category: "Edit", editing: false, key: same("mod+alt+0") },
  { command: "unfoldAll", id: "editor.unfoldAll", title: "Unfold All", category: "Edit", editing: false, key: same("mod+alt+shift+0") },
  { command: "foldRecursive", id: "editor.foldRecursive", title: "Fold Recursively", category: "Edit", editing: false, key: same("mod+alt+shift+[") },
  { command: "unfoldRecursive", id: "editor.unfoldRecursive", title: "Unfold Recursively", category: "Edit", editing: false, key: same("mod+alt+shift+]") },
  { command: "foldSelection", id: "editor.foldSelection", title: "Fold Selection", category: "Edit", editing: false, key: same("mod+alt+l") },
];

const structural: ReadonlySet<EditorCommand> = new Set(["expandSelection", "shrinkSelection"]);

/** Every editor command that applies to editing text, as `scope`'s app exposes it. */
export function editorCommands(scope: string): readonly AppCommand[] {
  return definitions.map((definition) => {
    const value = definition.key(platform.os);
    return {
      id: definition.id,
      title: definition.title,
      category: definition.category,
      key: value,
      scope: "editor" as const,
      // The app binds these over nsh's Editor, so a removed or re-keyed
      // shortcut takes its default key with it. An input keeps the keys that
      // move and select for itself; expanding and shrinking the selection are
      // taken from it, to go by the syntax tree.
      keyOptions: structural.has(definition.command) ? { overFocused: true, when: "always" as const } : { overFocused: true },
      when: () => {
        const target = editorTarget(scope);
        return definition.editing ? target?.active() === true && target.editable() === true : target?.active() === true;
      },
      run: () => editorTarget(scope)?.run(definition.command),
    };
  });
}

/** The definitions, for tests of the whole set and its keys. */
export function editorCommandDefinitions(): readonly Definition[] {
  return definitions;
}

/** The default key `id` has on `os`, or `null`. */
export function editorDefaultKey(id: string, os: OS): string | null {
  return definitions.find((definition) => definition.id === id)?.key(os) ?? null;
}

/** The commands whose default keys exist on `os`, by id. */
export function editorDefaultKeys(os: OS): Map<string, string> {
  const keys = new Map<string, string>();
  for (const definition of definitions) {
    const value = definition.key(os);
    if (value !== null) keys.set(definition.id, value);
  }
  return keys;
}
