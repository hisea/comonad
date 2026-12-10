// Which lines of a file changed between two reads of it, for marking them in
// the code view after a reload.

/**
 * Lines of the new text that changed: `from` to `to` (not included), from 0.
 * An empty range (`from === to`) marks lines deleted before line `from`.
 */
export interface LineChange {
  from: number;
  to: number;
}

/** Past this many inserted and deleted lines, the diff gives up and marks the whole changed middle. */
const MAX_EDITS = 2000;

/**
 * The lines of `newText` that differ from `oldText`, as ranges in order: a
 * line diff (Myers) after the common first and last lines are set aside.
 */
export function changedLines(oldText: string, newText: string, maxEdits = MAX_EDITS): LineChange[] {
  if (oldText === newText) return [];
  const a = oldText.split("\n");
  const b = newText.split("\n");

  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }

  // Lines as numbers, so the diff compares numbers.
  const ids = new Map<string, number>();
  const id = (line: string) => {
    let n = ids.get(line);
    if (n === undefined) ids.set(line, (n = ids.size));
    return n;
  };
  const xs = a.slice(start, endA).map(id);
  const ys = b.slice(start, endB).map(id);

  const edits = myers(xs, ys, maxEdits);
  if (!edits) return [{ from: start, to: endB }];
  return toRanges(edits.inserted, edits.deletedAt).map((r) => ({ from: r.from + start, to: r.to + start }));
}

/**
 * The shortest edit from `a` to `b`: the indexes in `b` of inserted lines,
 * and the indexes in `b` before which lines of `a` were deleted, each in
 * order. `null` when it takes more than `max` edits.
 */
function myers(a: number[], b: number[], max: number): { inserted: number[]; deletedAt: number[] } | null {
  const n = a.length;
  const m = b.length;
  const limit = Math.min(max, n + m);
  const offset = limit + 1;
  const v = new Int32Array(2 * limit + 3);
  const trace: Int32Array[] = [];

  for (let d = 0; d <= limit; d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1]) ? v[offset + k + 1] : v[offset + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) return backtrack(trace, offset, n, m, d);
    }
  }
  return null;
}

function backtrack(trace: Int32Array[], offset: number, n: number, m: number, depth: number) {
  const inserted: number[] = [];
  const deletedAt: number[] = [];
  let x = n;
  let y = m;
  for (let d = depth; d > 0; d--) {
    const v = trace[d];
    const k = x - y;
    const down = k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1]);
    const prevK = down ? k + 1 : k - 1;
    const prevX = v[offset + prevK];
    const prevY = prevX - prevK;
    if (down) inserted.push(prevY);
    else deletedAt.push(prevY);
    x = prevX;
    y = prevY;
  }
  inserted.reverse();
  deletedAt.reverse();
  return { inserted, deletedAt };
}

/** Runs of inserted lines, and an empty range where lines were only deleted. */
function toRanges(inserted: number[], deletedAt: number[]): LineChange[] {
  const ranges: LineChange[] = [];
  for (const line of inserted) {
    const last = ranges[ranges.length - 1];
    if (last && last.to === line) last.to++;
    else ranges.push({ from: line, to: line + 1 });
  }
  const touches = (at: number) => ranges.some((r) => r.from <= at && at <= r.to);
  const deletions = [...new Set(deletedAt)].filter((at) => !touches(at));
  return [...ranges, ...deletions.map((at) => ({ from: at, to: at }))].sort((p, q) => p.from - q.from || p.to - q.to);
}
