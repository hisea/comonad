// Merging the app's annotations with the store's when another process (the
// MCP server) changed the store too. Three-way, field by field: what the app
// changed since it last read or wrote the store is kept, and everything else
// is taken from the store. So an agent marking a note handled and the app
// moving the same note with its text both count.

import type { Annotation } from "./model";

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function sameAnnotation(a: Annotation, b: Annotation): boolean {
  if (a === b) return true;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof Annotation>;
  for (const k of keys) if (!same(a[k], b[k])) return false;
  return true;
}

/** `local`'s changes since `base` made to `stored`, field by field. */
function mergeOne(base: Annotation, local: Annotation, stored: Annotation): Annotation {
  if (sameAnnotation(local, base)) return sameAnnotation(local, stored) ? local : stored;
  if (sameAnnotation(stored, base)) return local;
  const out: Record<string, unknown> = {};
  const keys = new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(stored)]) as Set<keyof Annotation>;
  for (const k of keys) {
    const v = same(local[k], base[k]) ? stored[k] : local[k];
    if (v !== undefined) out[k] = v;
  }
  const merged = out as unknown as Annotation;
  return sameAnnotation(merged, local) ? local : merged;
}

/**
 * The annotations to have once `stored`, as the store now has them, and
 * `local`, as the app has them, are merged; `base` is what the store had when
 * the app last read or wrote it. One the app added is kept; one it deleted is
 * gone; one deleted from the store is gone unless the app changed it since.
 * Gives `local` itself when nothing changes for the app.
 */
export function mergeAnnotations(
  base: readonly Annotation[],
  local: readonly Annotation[],
  stored: readonly Annotation[],
): readonly Annotation[] {
  const byId = (list: readonly Annotation[]) => new Map(list.map((a) => [a.id, a]));
  const baseById = byId(base);
  const localById = byId(local);
  const storedIds = new Set(stored.map((a) => a.id));
  const out: Annotation[] = [];
  for (const s of stored) {
    const b = baseById.get(s.id);
    const l = localById.get(s.id);
    if (!l) {
      // Deleted by the app, or new in the store.
      if (!b) out.push(s);
    } else out.push(b ? mergeOne(b, l, s) : l);
  }
  for (const l of local) {
    if (storedIds.has(l.id)) continue;
    const b = baseById.get(l.id);
    // New in the app, or deleted from the store after the app changed it.
    if (!b || !sameAnnotation(l, b)) out.push(l);
  }
  const unchanged = out.length === local.length && out.every((a, i) => a === local[i]);
  return unchanged ? local : out;
}
