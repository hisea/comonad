// An annotation names its file by a path relative to the open folder, with "/"
// separators on every platform. These turn it into the file's absolute path
// and back, with the platform's separator (`sep`, given for tests).

import path from "path";

/** `p` with Windows' "/" as "\" (both separate there), and without trailing separators. */
function normalize(p: string, sep: string): string {
  const s = sep === "\\" ? p.replace(/\//g, "\\") : p;
  let end = s.length;
  while (end > 0 && s[end - 1] === sep) end--;
  return s.slice(0, end);
}

/** The path of `file` relative to the folder `root`, with "/" separators; `null` when it is not in `root`. */
export function relativeTo(root: string, file: string, sep: string = path.sep): string | null {
  const prefix = normalize(root, sep) + sep;
  const f = sep === "\\" ? file.replace(/\//g, "\\") : file;
  if (!f.startsWith(prefix) || f.length === prefix.length) return null;
  return f.slice(prefix.length).split(sep).join("/");
}

/** The absolute path of `relative` ("/" separators) in the folder `root`. */
export function absoluteIn(root: string, relative: string, sep: string = path.sep): string {
  return normalize(root, sep) + sep + relative.split("/").join(sep);
}
