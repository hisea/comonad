// Find in the open file: what is looked for, and where it is in a text. The
// code view's editor finds by itself (`Editor`'s `search`); the rendered
// Markdown and the diff find with these.

/** What the find bar looks for. */
export interface FindQuery {
  text: string;
  caseSensitive: boolean;
  wholeWord: boolean;
  regex: boolean;
}

export const EMPTY_QUERY: FindQuery = { text: "", caseSensitive: false, wholeWord: false, regex: false };

/** What a view found: how many matches, which one is current (from 0), or why the query is not valid. */
export interface FindResult {
  count: number;
  current: number | null;
  error?: string | null;
}

/** A match: from `start` (included) to `end` (excluded), in UTF-16 units. */
export interface Match {
  start: number;
  end: number;
}

/** No more matches are counted (the editor counts as far). */
export const MATCH_LIMIT = 10_000;

/** A word's characters, for whole-word matches. */
const WORD = "[\\p{L}\\p{N}_]";

/** `query` as a regular expression; `null` for an empty one, `{ error }` for a regular expression that is not valid. */
export function compileQuery(query: FindQuery): RegExp | { error: string } | null {
  if (!query.text) return null;
  let source = query.regex ? query.text : escapeRegex(query.text);
  if (query.wholeWord) source = `(?<!${WORD})(?:${source})(?!${WORD})`;
  try {
    return new RegExp(source, query.caseSensitive ? "gu" : "giu");
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

/** The matches of `re` (from `compileQuery`) in `text`, in order, at most `limit`; empty matches are skipped. */
export function findMatches(text: string, re: RegExp, limit: number = MATCH_LIMIT): Match[] {
  const out: Match[] = [];
  if (limit <= 0) return out;
  re.lastIndex = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m[0].length === 0) {
      // An empty match (`^`, `a*`): nothing to show; step past it.
      re.lastIndex = m.index + (text.codePointAt(m.index)! > 0xffff ? 2 : 1);
      if (re.lastIndex > text.length) break;
      continue;
    }
    out.push({ start: m.index, end: m.index + m[0].length });
    if (out.length >= limit) break;
  }
  return out;
}

/** The find bar's count: "3 of 17", "17 matches", "No matches", or a quiet note that the query is not valid. */
export function matchCount(result: FindResult | null, query: string): string {
  if (!query || !result) return "";
  if (result.error) return "Invalid regex";
  if (result.count === 0) return "No matches";
  const of = result.count >= MATCH_LIMIT ? `${MATCH_LIMIT.toLocaleString("en-US")}+` : String(result.count);
  return result.current == null ? `${of} matches` : `${result.current + 1} of ${of}`;
}

/** The index of the first match at or after `from`, by `at` (wrapping to 0); `null` without matches. */
export function firstFrom<T>(matches: readonly T[], from: number, at: (m: T) => number): number | null {
  if (matches.length === 0) return null;
  let lo = 0;
  let hi = matches.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (at(matches[mid]) < from) lo = mid + 1;
    else hi = mid;
  }
  return lo < matches.length ? lo : 0;
}

/** The start offset of each line of `text` (lines split at "\n"). */
export function lineStarts(text: string): number[] {
  const out = [0];
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) out.push(i + 1);
  return out;
}

/** The line (from 0) that `offset` is on, given `starts` from `lineStarts`. */
export function lineOf(starts: readonly number[], offset: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** A selection's text as a query: one line of it, else nothing (a selection over lines is not a query). */
export function selectionQuery(text: string | null | undefined): string | null {
  if (!text) return null;
  const t = text.replace(/\r?\n$/, "");
  return t && !t.includes("\n") ? t : null;
}

/** `text` as a regular expression that matches it as it is. */
export function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
