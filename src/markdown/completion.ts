// Vault-aware completion for a Markdown source: `[[` suggests notes (fuzzy, by
// alias too, recent first), `#` after `[[Note` suggests its headings, `^` its
// block ids, `![[` attachments, a `#` in the text existing tags, and a
// standard link's `](` the folder's paths. The matching over the vault runs in
// `comonad-native`; this reads the line around the caret and answers the
// editor's request.

import type { EditorCompletionItem, EditorCompletionRequest } from "nsh/base";
import type { VaultState } from "./vault";

/** The characters that ask for a completion as they are typed. */
export const COMPLETION_TRIGGERS = ["[", "#", "^", "(", "/"];

export interface CompletionHost {
  file: string;
  root: string | null;
  vault: VaultState | null;
  /** The folder's recent files, most recent first. */
  recent: readonly string[];
}

/** What the text before the caret asks for. */
export interface CompletionContext {
  kind: "note" | "attachment" | "heading" | "block" | "tag" | "path";
  query: string;
  /** The note a heading or block belongs to, when it is not this one. */
  note?: string;
  /** The column the query starts at, from 0. */
  column: number;
  /** The line the caret is on, from 0. */
  line: number;
}

const TAG_QUERY = /(?:^|[\s(])#([\p{L}\p{N}_/-]*)$/u;

/** What the line before the caret asks for, or null when nothing does. */
export function completionContext(text: string, offset: number, caret: { line: number; column: number }): CompletionContext | null {
  const lineStart = text.lastIndexOf("\n", Math.max(0, offset - 1)) + 1;
  const line = text.slice(lineStart, offset);

  // A standard link: `](` not closed yet.
  const paren = line.lastIndexOf("](");
  if (paren >= 0 && !line.slice(paren + 2).includes(")")) {
    const query = line.slice(paren + 2);
    if (!query.includes(" ")) return { kind: "path", query, column: caret.column - query.length, line: caret.line };
  }

  // A wikilink: `[[` not closed yet, perhaps an embed.
  const open = line.lastIndexOf("[[");
  if (open >= 0 && !line.slice(open + 2).includes("]]")) {
    const before = line[open - 1];
    const body = line.slice(open + 2);
    if (before === "!") {
      return { kind: "attachment", query: body, column: caret.column - body.length, line: caret.line };
    }
    const hash = body.indexOf("#");
    const caretMark = body.indexOf("^");
    if (hash >= 0) {
      const note = body.slice(0, hash);
      const query = body.slice(hash + 1);
      return { kind: "heading", note, query, column: caret.column - query.length, line: caret.line };
    }
    if (caretMark >= 0) {
      const note = body.slice(0, caretMark);
      const query = body.slice(caretMark + 1);
      return { kind: "block", note, query, column: caret.column - query.length, line: caret.line };
    }
    return { kind: "note", query: body, column: caret.column - body.length, line: caret.line };
  }

  // A tag in the text: `#` after white space (not a heading's `# `).
  const tag = TAG_QUERY.exec(line);
  if (tag) {
    const query = tag[1];
    return { kind: "tag", query, column: caret.column - query.length, line: caret.line };
  }
  return null;
}

/** What follows the caret is already the closer: the item need not add it. */
function closes(text: string, offset: number, closer: string): boolean {
  return text.slice(offset, offset + closer.length) === closer;
}

/**
 * The completions for `request`, or an empty list when the caret is not in a
 * place completion knows. Accepting an item inserts the name, tag, heading or
 * path, closing a wikilink when the text does not close it yet.
 */
export async function completionItems(
  host: CompletionHost,
  text: string,
  request: EditorCompletionRequest,
): Promise<EditorCompletionItem[]> {
  const context = completionContext(text, request.offset, request.position);
  if (!context || !host.vault) return [];
  const query = context.query;
  const at = request.offset;

  if (context.kind === "tag") {
    const found = await host.vault.suggest("tag", query, []);
    return found.map((s) => ({
      label: s.label,
      kind: "constant",
      detail: s.detail ?? undefined,
      insertText: s.insertText,
      filterText: s.filterText,
    }));
  }
  if (context.kind === "path") {
    const found = await host.vault.suggest("path", query, host.recent);
    return found.map((s) => ({
      label: s.label,
      kind: "file",
      detail: s.detail ?? undefined,
      insertText: s.insertText,
      filterText: s.filterText,
    }));
  }
  if (context.kind === "note" || context.kind === "attachment") {
    const found = await host.vault.suggest(context.kind, query, host.recent);
    const close = closes(text, at, "]]") ? "" : "]]";
    const items: EditorCompletionItem[] = found.map((s) => ({
      label: s.label,
      kind: "file" as const,
      detail: s.detail ?? undefined,
      insertText: `${s.insertText}${close}`,
      filterText: s.filterText,
    }));
    // A name no note has yet, linked as typed: following the link offers the note.
    const typed = query.trim();
    if (context.kind === "note" && typed !== "" && !found.some((s) => s.label.toLowerCase() === typed.toLowerCase())) {
      items.push({ label: `Create “${typed}”`, kind: "text", insertText: `${typed}${close}`, filterText: query });
    }
    return items;
  }
  // A heading or a block of a note: the current one, or the note the link names.
  let path = host.file;
  if (context.note && context.note.trim() !== "") {
    const target = host.vault.resolve(context.note, null, host.file);
    if (!target.path) return [];
    path = target.path;
  }
  const anchors = await host.vault.anchors(path);
  const wanted = query.toLowerCase();
  const close = closes(text, at, "]]") ? "" : "]]";
  return anchors
    .filter((anchor) => context.kind === "block" ? anchor.block : !anchor.block)
    .filter((anchor) => anchor.label.toLowerCase().includes(wanted))
    .slice(0, 50)
    .map((anchor) => ({
      label: anchor.label,
      kind: context.kind === "heading" ? ("keyword" as const) : ("reference" as const),
      insertText: `${anchor.label}${close}`,
    }));
}
