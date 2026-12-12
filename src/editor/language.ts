// The language the code view gives nsh's Editor: the grammar the highlighter
// detected decides comments, brackets and indentation, so a file gets the
// right comment tokens for the language that was actually recognized. When
// nothing was detected (nsh's own highlighter, a file over the size budget,
// an unknown extension) the file name or extension is the best it has.

import path from "path";

/** Giallo's grammar names that nsh's Editor calls differently. */
const ALIASES: Readonly<Record<string, string>> = {
  shellscript: "shell",
  plaintext: "text",
  "plain text": "text",
  plain: "text",
};

/** The Editor's `language` for `file`, given the grammar the highlighter found. */
export function editorLanguage(file: string, detected: string | null | undefined): string {
  const name = detected?.trim().toLowerCase() ?? "";
  if (name.length > 0 && name !== "plain" && name !== "text") return ALIASES[name] ?? name;
  return path.basename(file);
}
