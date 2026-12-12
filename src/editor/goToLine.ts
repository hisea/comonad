// Go to Line (ctrl+g): a line, or a line and a column, both 1-based as VS
// Code and the command-line tool take them. Zero and text that is not a
// number name nothing; the palette keeps its input until it does.

/** A place a person typed into Go to Line, both from 0 for the editor. */
export interface GoToLineTarget {
  line: number;
  column: number | null;
}

/**
 * The target `text` names, or `null`: "line" or "line:column", numbers from
 * 1. Spaces around the numbers are ignored; anything else names nothing.
 */
export function parseGoToLine(text: string): GoToLineTarget | null {
  const match = /^\s*(\d+)\s*(?::\s*(\d+)\s*)?$/.exec(text);
  if (!match) return null;
  const line = Number(match[1]);
  const column = match[2] === undefined ? null : Number(match[2]);
  if (!Number.isFinite(line) || line < 1) return null;
  if (column !== null && (!Number.isFinite(column) || column < 1)) return null;
  return { line: line - 1, column: column === null ? null : column - 1 };
}
