import { expect } from "nsh/test";
import type { EditorCommand } from "nsh/base";
import {
  editorCommandDefinitions,
  editorCommands,
  editorDefaultKeys,
  NOT_APPLICABLE,
} from "./editorCommands";
import { isValidKeystroke } from "../keybindings/model";
import { editorLanguage } from "./language";
import { parseGoToLine } from "./goToLine";
import { test } from "../testing/testing";

/** Every EditorCommand nsh 0.10.0 has. */
const ALL: readonly EditorCommand[] = [
  "moveLeft", "moveRight", "moveUp", "moveDown", "moveWordLeft", "moveWordRight", "moveLineStart",
  "moveLineEnd", "movePageUp", "movePageDown", "moveDocumentStart", "moveDocumentEnd", "selectLeft",
  "selectRight", "selectUp", "selectDown", "selectWordLeft", "selectWordRight", "selectLineStart",
  "selectLineEnd", "selectPageUp", "selectPageDown", "selectDocumentStart", "selectDocumentEnd",
  "moveToMatchingBracket", "selectAll", "selectLine", "selectWord", "selectNextOccurrence",
  "selectAllOccurrences", "addCaretAbove", "addCaretBelow", "singleSelection", "deleteBackward",
  "deleteForward", "deleteWordLeft", "deleteWordRight", "deleteToLineStart", "deleteToLineEnd",
  "deleteLine", "newline", "newlineBelow", "newlineAbove", "indent", "outdent", "toggleComment",
  "moveLinesUp", "moveLinesDown", "duplicateLinesUp", "duplicateLinesDown", "joinLines",
  "transposeCharacters", "undo", "redo", "fold", "unfold", "foldAll", "unfoldAll", "findNext",
  "findPrevious", "copy", "cut", "paste", "selectPreviousOccurrence", "undoSelection", "redoSelection",
  "expandSelection", "shrinkSelection", "splitSelectionIntoLines", "findWithSelection",
  "moveSubwordLeft", "moveSubwordRight", "selectSubwordLeft", "selectSubwordRight", "moveParagraphUp",
  "moveParagraphDown", "selectParagraphUp", "selectParagraphDown", "sortLinesAscending",
  "sortLinesDescending", "transformToUppercase", "transformToLowercase", "transformToTitleCase",
  "trimTrailingWhitespace", "toggleBlockComment", "foldRecursive", "unfoldRecursive", "foldSelection",
  "showCompletions", "goToDefinition", "showCodeActions",
];

test("every editing EditorCommand is an app command, and undo and redo are the file view's", () => {
  const exposed = new Set(editorCommandDefinitions().map((definition) => definition.command));
  for (const command of ALL) {
    if (NOT_APPLICABLE.includes(command)) expect(exposed.has(command as never)).toBe(false);
    else expect(exposed.has(command as never)).toBe(true);
  }
  expect(editorCommands("main")).toHaveLength(ALL.length - NOT_APPLICABLE.length);
});

test("command ids are unique and every command has a title and an edit or selection category", () => {
  const ids = editorCommands("main").map((command) => command.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const command of editorCommands("main")) {
    expect(command.id.startsWith("editor.")).toBe(true);
    expect(command.title.length).toBeGreaterThan(0);
    expect(["Edit", "Selection", "Go"]).toContain(command.category);
    expect(command.scope).toBe("editor");
  }
});

test("default keys are valid VS Code keys on macOS, Windows and Linux", () => {
  for (const os of ["macos", "windows", "linux"] as const) {
    const keys = editorDefaultKeys(os);
    expect(keys.size).toBeGreaterThan(50);
    for (const [id, key] of keys) {
      expect(`${id}:${key}:${isValidKeystroke(key)}`).toBe(`${id}:${key}:true`);
    }
    // Within the editor's own commands no two defaults share a key; off
    // macOS, `mod` is read as the Control it is there.
    const values = [...keys.values()].map((key) => (os === "macos" ? key : key.replace(/\bmod\b/, "ctrl")));
    expect(new Set(values).size).toBe(values.length);
  }
  // Platform-specific keys, as VS Code writes them.
  expect(editorDefaultKeys("macos").get("editor.moveWordLeft")).toBe("alt+left");
  expect(editorDefaultKeys("windows").get("editor.moveWordLeft")).toBe("ctrl+left");
  expect(editorDefaultKeys("macos").get("editor.fold")).toBe("mod+alt+[");
  expect(editorDefaultKeys("linux").get("editor.fold")).toBe("ctrl+shift+[");
  // Elsewhere mod+backspace is Delete Word Left's ctrl+backspace.
  expect(editorDefaultKeys("macos").get("editor.deleteToLineStart")).toBe("mod+backspace");
  expect(editorDefaultKeys("windows").has("editor.deleteToLineStart")).toBe(false);
  expect(editorDefaultKeys("linux").has("editor.deleteToLineStart")).toBe(false);
});

test("comments come from the language the highlighter detected", () => {
  expect(editorLanguage("/a/b/main.rs", "rust")).toBe("rust");
  expect(editorLanguage("/a/b/component.tsx", "tsx")).toBe("tsx");
  expect(editorLanguage("/a/b/script.sh", "shellscript")).toBe("shell");
  expect(editorLanguage("/a/b/notes.txt", null)).toBe("notes.txt");
  expect(editorLanguage("/a/b/notes.txt", "plain")).toBe("notes.txt");
});

test("Go to Line takes a line or a line and column, from 1", () => {
  expect(parseGoToLine("12")).toEqual({ line: 11, column: null });
  expect(parseGoToLine("12:3")).toEqual({ line: 11, column: 2 });
  expect(parseGoToLine(" 12 : 3 ")).toEqual({ line: 11, column: 2 });
  expect(parseGoToLine("1")).toEqual({ line: 0, column: null });
  expect(parseGoToLine("0")).toBeNull();
  expect(parseGoToLine("0:1")).toBeNull();
  expect(parseGoToLine("12:0")).toBeNull();
  expect(parseGoToLine("twelve")).toBeNull();
  expect(parseGoToLine("")).toBeNull();
  expect(parseGoToLine("12:3:4")).toBeNull();
});
