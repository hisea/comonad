// "Copy for agent": the pending annotations of the open folder, as text for a
// coding agent, on the clipboard. Their files are read again first, so the text
// gives the lines they are on now and lists those whose quote is gone as stale.
// Once copied, they are "sent". The files are only read.

import { Clipboard } from "nsh";
import { exportPending } from "./annotations/export";
import type { FolderAnnotations } from "./annotations/folder";
import { absoluteIn } from "./annotations/paths";
import { readFileContent } from "./file";

/** The keys of "Copy for agent", and how the UI shows them. */
export const COPY_KEY = "mod+shift+c";
export const COPY_HINT = "⌘⇧C";

export type CopyResult = { copied: number } | { error: string };

/** Copies the pending annotations of `notes` for an agent and marks them sent; `copied: 0` when none is pending. */
export async function copyForAgent(notes: FolderAnnotations): Promise<CopyResult> {
  const paths = new Set(notes.all().filter((a) => a.status === "pending").map((a) => a.path));
  if (paths.size === 0) return { copied: 0 };

  // A file that cannot be read as text (gone, binary, too large) no longer holds the quotes.
  const unreadable = new Set<string>();
  for (const p of paths) {
    const content = await readFileContent(absoluteIn(notes.folder, p));
    if (content.kind === "text") notes.anchorFile(p, content.text);
    else unreadable.add(p);
  }
  const all = notes.all();
  const stale = new Set(notes.stale());
  for (const a of all) if (unreadable.has(a.path)) stale.add(a.id);

  const out = exportPending(all, stale);
  if (!out) return { copied: 0 };
  let written: string;
  try {
    written = await Clipboard.writeText(out.text);
  } catch (e) {
    return { error: `Cannot copy to the clipboard: ${e instanceof Error ? e.message : String(e)}` };
  }
  if (written === "failed") return { error: "Cannot copy to the clipboard." };
  // Only those copied: one made meanwhile stays pending.
  notes.setStatus(out.ids, "sent");
  return { copied: out.ids.length };
}

/** The confirmation after a copy. */
export function copyNotice(result: CopyResult): string {
  if ("error" in result) return result.error;
  if (result.copied === 0) return "Nothing to copy: no annotation is pending";
  return result.copied === 1 ? "Copied 1 annotation for the agent" : `Copied ${result.copied} annotations for the agent`;
}
