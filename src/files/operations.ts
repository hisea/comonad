// File operations in the tree: their names and paths, and the calls into
// comonad-native that move, copy, create and trash entries off the UI thread.
// The file on disk stays the source of truth: nothing here writes a file's
// contents except the empty file a New File creates, and every change is the
// user's.

import { platform } from "nsh";
import path from "path";
import { FileOps } from "comonad-native";
import { NUL } from "../app/nulChar";

/** What a name may be, by the operation that takes it. */
export interface NameRules {
  /** A new file or folder may name folders with "/": `a/b/c.ts`. */
  nested: boolean;
}

/** Why `name` cannot be used, in words, or null when it can. */
export function nameProblem(name: string, rules: NameRules = { nested: false }): string | null {
  if (name.length === 0) return "Enter a name.";
  if (name.includes(NUL)) return "A name cannot contain a null character.";
  if (name.startsWith("/") || name.startsWith("\\")) return "A name cannot start with a folder separator.";
  const parts = rules.nested ? name.split("/") : [name];
  if (rules.nested && name.includes("\\")) return "Use / between folders, not \\.";
  for (const part of parts) {
    if (part.length === 0) return "A name cannot have an empty folder.";
    if (part === "." || part === "..") return "A name cannot be . or ..";
    if (!rules.nested && (part.includes("/") || part.includes("\\"))) {
      return "A name cannot contain a folder separator. Use Move to put it in a folder.";
    }
  }
  if (platform.os === "windows") {
    if (/[<>:"|?*]/.test(name)) return 'A name cannot contain < > : " | ? or *.';
    if (/[\u0001-\u001f]/.test(name)) return "A name cannot contain control characters.";
    for (const part of parts) {
      if (/[. ]$/.test(part)) return "A name cannot end with a dot or a space.";
      const stem = part.split(".")[0]?.toUpperCase() ?? "";
      if (/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/.test(stem)) return `${part} is a name Windows reserves.`;
    }
  }
  return null;
}

/** The absolute path `name` makes in `dir`; "/" in a nested name separates folders. */
export function pathForName(dir: string, name: string): string {
  return path.join(dir, ...name.split("/").filter((part) => part.length > 0));
}

/** The length of `name`'s stem, without its extension: what a rename selects. */
export function stemLength(name: string): number {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? dot : name.length;
}

/** Whether `file` is `from` or inside it. */
export function isAtOrUnder(file: string, from: string): boolean {
  return file === from || file.startsWith(from.endsWith(path.sep) ? from : from + path.sep);
}

/** `file` with `from` replaced by `to` when it is `from` or inside it; else `file` as it is. */
export function remapPath(file: string, from: string, to: string, separator: string = path.sep): string {
  if (file === from) return to;
  const prefix = from.endsWith(separator) ? from : from + separator;
  return file.startsWith(prefix) ? to + separator + file.slice(prefix.length) : file;
}

/** `name` not among `taken` (compared ignoring case), with " copy" and " copy 2". */
export function copyName(name: string, isFolder: boolean, taken: Iterable<string>): string {
  const used = new Set([...taken].map((n) => n.toLowerCase()));
  const dot = isFolder ? -1 : name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const extension = dot > 0 ? name.slice(dot) : "";
  const candidate = (n: number) => `${stem} copy${n === 1 ? "" : ` ${n}`}${extension}`;
  for (let n = 1; ; n++) {
    const next = candidate(n);
    if (!used.has(next.toLowerCase())) return next;
  }
}

/** A path in words, relative to `root` when it is inside it. */
export function pathWords(root: string, file: string): string {
  const prefix = root.endsWith(path.sep) ? root : root + path.sep;
  if (file === root) return "";
  return file.startsWith(prefix) ? file.slice(prefix.length) : file;
}

function messageOf(error: unknown): string {
  const err = error as { code?: string; message?: string };
  return err.message ?? err.code ?? String(error);
}

/** Why an operation failed, in plain words that name what it was doing. */
export function operationProblem(error: unknown, action: string, root: string, target: string): string {
  const message = messageOf(error);
  const name = pathWords(root, target);
  if (/permission denied|EACCES|EPERM/i.test(message)) return `Cannot ${action} ${name}: permission denied.`;
  if (/no such file|ENOENT/i.test(message)) return `Cannot ${action} ${name}: it no longer exists.`;
  if (/already exists|EEXIST|AlreadyExists/i.test(message)) return `Cannot ${action} ${name}: the name is already taken.`;
  if (/not a directory|ENOTDIR/i.test(message)) return `Cannot ${action} ${name}: a folder in its path is a file.`;
  if (/read-only|EROFS/i.test(message)) return `Cannot ${action} ${name}: the disk is read-only.`;
  return `Cannot ${action} ${name}: ${message}`;
}

/** Creates a file (empty unless `text` is given), with its missing folders; null when done, else why not. */
export async function createFile(root: string, file: string, text = ""): Promise<string | null> {
  try {
    await FileOps.createFile(root, file, text);
    return null;
  } catch (e) {
    return operationProblem(e, "create", root, file);
  }
}

/** Creates a folder, with its missing parents; null when done, else why not. */
export async function createFolder(root: string, folder: string): Promise<string | null> {
  try {
    await FileOps.createFolder(root, folder);
    return null;
  } catch (e) {
    return operationProblem(e, "create", root, folder);
  }
}

/** Renames or moves an entry; null when done, else why not. */
export async function renameEntry(root: string, from: string, to: string): Promise<string | null> {
  try {
    await FileOps.rename(root, from, to);
    return null;
  } catch (e) {
    return operationProblem(e, "rename", root, from);
  }
}

/** Copies an entry; null when done, else why not. */
export async function duplicateEntry(root: string, from: string, to: string): Promise<string | null> {
  try {
    await FileOps.duplicate(root, from, to);
    return null;
  } catch (e) {
    return operationProblem(e, "duplicate", root, from);
  }
}

/** Moves an entry to the system trash; what the trash calls it, or why not. */
export async function deleteEntry(root: string, file: string): Promise<{ error: string | null; trashId: string; restorable: boolean }> {
  try {
    const result = await FileOps.delete(root, file);
    return { error: null, trashId: result.trashId, restorable: result.restorable };
  } catch (e) {
    return { error: operationProblem(e, "delete", root, file), trashId: "", restorable: false };
  }
}

/** Puts a trashed entry back; null when done, else why not. */
export async function restoreEntry(root: string, file: string, trashId: string): Promise<string | null> {
  try {
    await FileOps.restore(root, file, trashId);
    return null;
  } catch (e) {
    return operationProblem(e, "restore", root, file);
  }
}

/** Shows an entry in the system's file manager; null when asked, else why not. */
export async function revealEntry(file: string): Promise<string | null> {
  try {
    await FileOps.reveal(file);
    return null;
  } catch (e) {
    return `Cannot show ${path.basename(file)} in the file manager: ${messageOf(e)}`;
  }
}

/** Whether this platform's trash can put a deleted entry back. */
export function canRestoreFromTrash(): boolean {
  return FileOps.restoreSupported();
}
