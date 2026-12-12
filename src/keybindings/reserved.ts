// Keys a focused overlay owns while it is open: a find bar's next and
// previous, an annotation form's save and cancel. The app's commands do not
// bind them while they are reserved, so a rebind cannot shadow the overlay's
// own keymap.bind (the newest binding wins in nsh).

import { signal } from "nsh";

const reservations = signal<readonly (readonly string[])[]>([]);

/** The keys overlays own now (reactive). */
export function reservedKeys(): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const list of reservations()) for (const key of list) keys.add(key);
  return keys;
}

/** Reserves `keys` until the returned function is called. */
export function reserveKeys(keys: readonly string[]): () => void {
  const mine = [...keys];
  reservations.update((current) => [...current, mine]);
  return () => reservations.update((current) => current.filter((list) => list !== mine));
}
