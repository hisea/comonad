// "Copy for agent": the pending annotations of the open folder, as text for a
// coding agent, on the clipboard. Their files are read again first, so the text
// gives the lines they are on now and lists those whose quote is gone as stale.
// Once copied, they are "sent". The files are only read.

import { Clipboard, type ClipboardWrite } from "nsh";
import { exportPending } from "./export";
import type { FolderAnnotations } from "./folder";
import { absoluteIn } from "./paths";
import { readFileContent } from "../files/file";

/** The keys of "Copy for agent", and how the UI shows them. */
export const COPY_KEY = "mod+shift+c";
export const COPY_HINT = "⌘⇧C";

export type CopyResult = { copied: number } | { error: string };

/** Puts text on the clipboard (default `Clipboard.writeText`). */
export type ClipboardWriter = (text: string) => Promise<ClipboardWrite>;

/** Copies the pending annotations of `notes` for an agent and marks them sent; `copied: 0` when none is pending. */
export async function copyForAgent(
  notes: FolderAnnotations,
  writeText: ClipboardWriter = (text) => Clipboard.writeText(text),
): Promise<CopyResult> {
  // Those pending when the copy began: one made while files are read stays pending.
  const pending = notes.all().filter((a) => a.status === "pending");
  const ids = new Set(pending.map((a) => a.id));
  const paths = new Set(pending.map((a) => a.path));
  if (paths.size === 0) return { copied: 0 };

  // A file that cannot be read as text (gone, binary, too large) no longer holds the quotes.
  const unreadable = new Set<string>();
  for (const p of paths) {
    const text = notes.readText
      ? await notes.readText(p)
      : await diskText(notes.folder, p);
    if (text !== null) await notes.anchorFile(p, text);
    else unreadable.add(p);
  }
  const all = notes.all().filter((a) => ids.has(a.id));
  const stale = new Set(notes.stale());
  for (const a of all) if (unreadable.has(a.path)) stale.add(a.id);

  const out = exportPending(all, stale, notes.scope?.() ?? undefined);
  if (!out) return { copied: 0 };
  let written: string;
  try {
    written = await writeText(out.text);
  } catch (e) {
    return { error: `Cannot copy to the clipboard: ${e instanceof Error ? e.message : String(e)}` };
  }
  if (written === "failed") return { error: "Cannot copy to the clipboard." };
  notes.setStatus(out.ids, "sent");
  return { copied: out.ids.length };
}

/** The app's own file, for a `FolderAnnotations` that stands in for the store in a test. */
async function diskText(folder: string, path: string): Promise<string | null> {
  const content = await readFileContent(absoluteIn(folder, path));
  return content.kind === "text" ? content.text : null;
}

/** The confirmation after a copy. */
export function copyNotice(result: CopyResult): string {
  if ("error" in result) return result.error;
  if (result.copied === 0) return "Nothing to copy: no annotation is pending";
  return result.copied === 1 ? "Copied 1 annotation for the agent" : `Copied ${result.copied} annotations for the agent`;
}
