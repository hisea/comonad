// A folder that holds nothing but one folder shares its row: "comonad-native/src".
// The row is the deepest folder's, so what is done to it is done to that one.
// The tree's own top-level folders keep a row each.

import type { Listing } from "./tree";

/** The most folders one row joins. */
const DEPTH = 20;

/** The most subfolders of one folder that are read ahead to see whether they join. */
export const PROBE_LIMIT = 200;

export interface Chain {
  /** The deepest folder: the row's. */
  path: string;
  /** The names joined with "/". */
  label: string;
  /** The folders above it that have no row of their own. */
  through: string[];
}

/**
 * The row of folder `path`, named `name`: joined with its only folder while
 * its listing is known. `apart` says a folder needs a row of its own now (a
 * name is being typed for it or in it).
 */
export function chainFrom(
  path: string,
  name: string,
  listings: ReadonlyMap<string, Listing>,
  apart: (dir: string) => boolean = () => false,
): Chain {
  const chain: Chain = { path, label: name, through: [] };
  while (chain.through.length < DEPTH && !apart(chain.path)) {
    const listing = listings.get(chain.path);
    if (!listing || listing.truncated || listing.entries.length !== 1 || !listing.entries[0].isDirectory) break;
    chain.through.push(chain.path);
    chain.path = listing.entries[0].path;
    chain.label += `/${listing.entries[0].name}`;
  }
  return chain;
}
