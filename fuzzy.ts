// Fuzzy file-name matching for Quick Open (cmd+P). Characters of the query
// must appear in order in the path; matches at the start of the file name,
// after a separator and at camelCase boundaries score higher, and so do
// contiguous runs. The file name counts more than the folders around it.
//
// `rankPaths` is the synchronous form, used by tests and small folders.
// `searchPaths` scores a large file list in chunks, so typing is not blocked.

/** Where a query matched a path, and how well. */
export interface FuzzyMatch {
  score: number;
  /** The indices in the path of the matched characters, in order. */
  positions: number[];
}

/** A path that matched a query. */
export interface RankedPath extends FuzzyMatch {
  path: string;
}

/** The most results Quick Open shows. */
export const RESULT_LIMIT = 50;

const EXACT_PATH = 2_000_000;
const EXACT_NAME = 1_000_000;
const NAME_PREFIX = 250;
const NAME_CLOSENESS = 20;
const ALL_IN_NAME = 80;
const NAME_START = 60;
const PATH_START = 20;
const BOUNDARY_NAME = 30;
const BOUNDARY_PATH = 12;
const CAMEL_NAME = 25;
const CAMEL_PATH = 10;
const NAME_CHAR = 4;
const CONSECUTIVE = 10;
const RUN_STEP = 2;
const MAX_RUN_BONUS = 4;
const MAX_GAP_PENALTY = 10;

function isLower(c: string): boolean {
  return c >= "a" && c <= "z";
}

function isDigit(c: string): boolean {
  return c >= "0" && c <= "9";
}

function isUpper(c: string): boolean {
  return c >= "A" && c <= "Z";
}

/** A forward subsequence match from `start`, using the native string search. */
function matchFrom(lowerPath: string, lowerQuery: string, start: number, out: number[]): boolean {
  let p = start;
  for (let q = 0; q < lowerQuery.length; q++) {
    p = lowerPath.indexOf(lowerQuery[q], p);
    if (p < 0) {
      out.length = 0;
      return false;
    }
    out.push(p);
    p++;
  }
  return true;
}

/** The score of `positions`, with the bonuses of `path` and the query. */
function scorePositions(path: string, query: string, nameStart: number, positions: readonly number[]): number {
  let score = 0;
  let previous = -2;
  let run = 0;
  for (let i = 0; i < positions.length; i++) {
    const p = positions[i];
    const inName = p >= nameStart;
    score += 1;
    if (p === nameStart) score += NAME_START;
    else if (p === 0) score += PATH_START;
    else {
      const before = path[p - 1];
      if (before === "/" || before === "\\" || before === "_" || before === "-" || before === "." || before === " ") {
        score += inName ? BOUNDARY_NAME : BOUNDARY_PATH;
      }
    }
    const c = path[p];
    if (isUpper(c)) {
      const before = path[p - 1];
      const camel =
        isLower(before) ||
        isDigit(before) ||
        (isUpper(before) && path[p + 1] !== undefined && isLower(path[p + 1]));
      if (camel) score += inName ? CAMEL_NAME : CAMEL_PATH;
    }
    if (inName) score += NAME_CHAR;
    if (c === query[i]) score += 1;
    if (previous >= 0) {
      const gap = p - previous - 1;
      if (gap === 0) {
        run++;
        score += CONSECUTIVE + Math.min(run, MAX_RUN_BONUS) * RUN_STEP;
      } else {
        run = 0;
        score -= Math.min(gap, MAX_GAP_PENALTY);
      }
    }
    previous = p;
  }
  return score;
}

function finish(
  path: string,
  lowerPath: string,
  query: string,
  lowerQuery: string,
  nameStart: number,
  positions: readonly number[],
): number {
  const score = scorePositions(path, query, nameStart, positions);
  const nameLength = lowerPath.length - nameStart;
  if (lowerPath === lowerQuery) return score + EXACT_PATH;
  if (nameLength === lowerQuery.length && lowerPath.startsWith(lowerQuery, nameStart)) return score + EXACT_NAME;
  if (lowerPath.startsWith(lowerQuery, nameStart)) {
    return score + NAME_PREFIX + Math.max(0, NAME_CLOSENESS - (nameLength - lowerQuery.length));
  }
  return positions[0] >= nameStart ? score + ALL_IN_NAME : score;
}

/**
 * Matches `query` against `path`, case-insensitively. `lowerPath` and
 * `lowerQuery` may be given when the caller already has them.
 */
export function fuzzyMatch(
  query: string,
  path: string,
  lowerPath: string = path.toLowerCase(),
  lowerQuery: string = query.toLowerCase(),
): FuzzyMatch | null {
  if (query.length === 0) return { score: 0, positions: [] };
  if (query.length > path.length) return null;
  const nameStart = path.lastIndexOf("/") + 1;
  const positions: number[] = [];

  // The file name usually holds what the user means, so try it first; a
  // query that spans folders falls through to the whole path.
  if (nameStart > 0 && matchFrom(lowerPath, lowerQuery, nameStart, positions)) {
    return { score: finish(path, lowerPath, query, lowerQuery, nameStart, positions), positions };
  }
  positions.length = 0;
  if (!matchFrom(lowerPath, lowerQuery, 0, positions)) return null;
  return { score: finish(path, lowerPath, query, lowerQuery, nameStart, positions), positions };
}

function better(a: { score: number; path: string }, b: { score: number; path: string }): boolean {
  if (a.score !== b.score) return a.score > b.score;
  if (a.path.length !== b.path.length) return a.path.length < b.path.length;
  return a.path < b.path;
}

/** Keeps the best `limit` paths in a small heap, so a large list needs no full sort. */
class Best {
  private readonly items: RankedPath[] = [];
  constructor(private readonly limit: number) {}

  add(path: string, score: number, positions: readonly number[]): void {
    if (this.limit <= 0) return;
    if (this.items.length >= this.limit) {
      const worst = this.items[0];
      if (score < worst.score) return;
      if (score === worst.score) {
        if (path.length > worst.path.length) return;
        if (path.length === worst.path.length && path >= worst.path) return;
      }
    }
    const item = { path, score, positions: [...positions] };
    if (this.items.length < this.limit) {
      this.items.push(item);
      this.up(this.items.length - 1);
      return;
    }
    this.items[0] = item;
    this.down(0);
  }

  sorted(): RankedPath[] {
    return [...this.items].sort((a, b) => (better(a, b) ? -1 : better(b, a) ? 1 : 0));
  }

  private up(i: number): void {
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!better(this.items[parent], this.items[i])) break;
      [this.items[parent], this.items[i]] = [this.items[i], this.items[parent]];
      i = parent;
    }
  }

  private down(i: number): void {
    for (;;) {
      const left = i * 2 + 1;
      const right = left + 1;
      let worst = i;
      if (left < this.items.length && better(this.items[worst], this.items[left])) worst = left;
      if (right < this.items.length && better(this.items[worst], this.items[right])) worst = right;
      if (worst === i) return;
      [this.items[i], this.items[worst]] = [this.items[worst], this.items[i]];
      i = worst;
    }
  }
}

function addMatch(best: Best, query: string, lowerQuery: string, path: string, lowerPath: string, out: number[]): void {
  // Most paths fail at the first character; this avoids the rest for them.
  if (lowerPath.indexOf(lowerQuery[0]) < 0) return;
  const nameStart = path.lastIndexOf("/") + 1;
  out.length = 0;
  if (nameStart > 0 && matchFrom(lowerPath, lowerQuery, nameStart, out)) {
    best.add(path, finish(path, lowerPath, query, lowerQuery, nameStart, out), out);
    return;
  }
  out.length = 0;
  if (matchFrom(lowerPath, lowerQuery, 0, out)) {
    best.add(path, finish(path, lowerPath, query, lowerQuery, nameStart, out), out);
  }
}

/**
 * The best `limit` paths for `query`, best first. `lowerPaths` may give the
 * paths already lower-cased, in the same order (the file list keeps them).
 */
export function rankPaths(
  query: string,
  paths: readonly string[],
  limit: number = RESULT_LIMIT,
  lowerPaths?: readonly string[],
): RankedPath[] {
  if (query.length === 0 || limit <= 0) return [];
  const lowerQuery = query.toLowerCase();
  const best = new Best(limit);
  const out: number[] = [];
  for (let i = 0; i < paths.length; i++) {
    addMatch(best, query, lowerQuery, paths[i], lowerPaths?.[i] ?? paths[i].toLowerCase(), out);
  }
  return best.sorted();
}

/** How `searchPaths` scores a large list. */
export interface SearchOptions {
  limit?: number;
  /** The paths lower-cased, in the same order. */
  lowerPaths?: readonly string[];
  /** How many paths one turn scores (default 10,000). */
  chunk?: number;
  /** Runs the next turn (default `setTimeout(…, 0)`). */
  schedule?: (run: () => void) => void;
}

/**
 * Ranks `paths` in chunks and gives the best `limit` to `onResults` after
 * each chunk, so the palette can show results while it goes on. The returned
 * function stops a search that is no longer wanted.
 */
export function searchPaths(
  query: string,
  paths: readonly string[],
  onResults: (results: RankedPath[]) => void,
  options: SearchOptions = {},
): () => void {
  const limit = options.limit ?? RESULT_LIMIT;
  const chunk = Math.max(1, options.chunk ?? 10_000);
  const schedule = options.schedule ?? ((run) => void setTimeout(run, 0));
  if (query.length === 0 || limit <= 0) {
    onResults([]);
    return () => {};
  }
  const lowerQuery = query.toLowerCase();
  const best = new Best(limit);
  const out: number[] = [];
  let at = 0;
  let cancelled = false;
  const step = () => {
    if (cancelled) return;
    const end = Math.min(paths.length, at + chunk);
    for (; at < end; at++) {
      addMatch(best, query, lowerQuery, paths[at], options.lowerPaths?.[at] ?? paths[at].toLowerCase(), out);
    }
    onResults(best.sorted());
    if (at < paths.length) schedule(step);
  };
  step();
  return () => {
    cancelled = true;
  };
}
