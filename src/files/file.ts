// Reading a file for the code view. Comonad only reads here: the file on disk
// is the source of truth, written only when the user saves (`openFile.ts`).

import fs from "fs/promises";

/** The most bytes nsh's `readFile` reads (nsh 0.9.0). */
export const READ_LIMIT = 64 * 1024 * 1024;

/** What the code view shows for a file. */
export type FileContent =
  /** `bom`: the file starts with a UTF-8 byte order mark, which `text` leaves out. */
  | { kind: "text"; text: string; bom?: true }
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

/** Whether `bytes` start with a UTF-8 byte order mark (which decoding drops). */
function hasBom(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
}

/** Reads `file` for the code view. */
export async function readFileContent(file: string): Promise<FileContent> {
  try {
    const stats = await fs.stat(file);
    if (stats.size > READ_LIMIT) return { kind: "tooLarge", size: stats.size };
    const bytes = await fs.readFile(file);
    const text = decodeText(bytes);
    if (text === null) return { kind: "binary" };
    return hasBom(bytes) ? { kind: "text", text, bom: true } : { kind: "text", text };
  } catch (e) {
    const err = e as { code?: string; message?: string };
    return { kind: "error", message: err.code ?? err.message ?? String(e) };
  }
}
