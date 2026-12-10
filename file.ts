// Reading a file for the code view. Comonad only reads here: the file on disk
// is the source of truth and is never written.

import fs from "fs/promises";

/** The most bytes nsh's `readFile` reads (nsh 0.9.0). */
export const READ_LIMIT = 64 * 1024 * 1024;

/** What the code view shows for a file. */
export type FileContent =
  | { kind: "text"; text: string }
  | { kind: "binary" }
  | { kind: "tooLarge"; size: number }
  | { kind: "error"; message: string };

/** Decodes `bytes` as UTF-8 text, or gives `null` when they are not text (a NUL byte, or invalid UTF-8). */
export function decodeText(bytes: Uint8Array): string | null {
  if (bytes.indexOf(0) !== -1) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** Reads `file` for the code view. */
export async function readFileContent(file: string): Promise<FileContent> {
  try {
    const stats = await fs.stat(file);
    if (stats.size > READ_LIMIT) return { kind: "tooLarge", size: stats.size };
    const text = decodeText(await fs.readFile(file));
    return text === null ? { kind: "binary" } : { kind: "text", text };
  } catch (e) {
    const err = e as { code?: string; message?: string };
    return { kind: "error", message: err.code ?? err.message ?? String(e) };
  }
}
