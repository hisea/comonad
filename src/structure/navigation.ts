// Go to Definition and Find References, by name: a name the file defines
// locally resolves in its own scopes; any other is looked up in the folder's
// symbol index. No language server is involved, and the UI says "by name" so
// nobody takes it for one. One answer jumps; several are listed.

import { signal, untracked } from "nsh";
import { type ReferenceHit, Structure, SymbolIndex, type SymbolHit } from "comonad-native";
import path from "path";
import { openPalette } from "../app/palette";
import { relativeTo } from "../annotations/paths";
import type { FolderIndexes } from "./folderIndex";
import { openStructure, type Place } from "./store";

/** A place a list can go to. */
export interface LocationItem {
  key: string;
  /** Relative to the folder, with "/" separators. */
  path: string;
  line: number;
  column: number;
  /** A definition's name, or the line that reads it. */
  label: string;
  /** A definition's kind; empty for a reference. */
  kind: string;
}

export interface Locations {
  title: string;
  items: readonly LocationItem[];
}

const listed = signal<ReadonlyMap<string, Locations>>(new Map());

/** What the locations list of `scope` shows (reactive). */
export function locations(scope: string): Locations | null {
  return listed().get(scope) ?? null;
}

function list(scope: string, value: Locations): void {
  untracked(() => listed.set(new Map(listed()).set(scope, value)));
  openPalette("locations", scope);
}

export interface NavigationHost {
  windowId: string;
  /** The folder shown: the worktree, or the browsed branch's root. */
  root(): string;
  /** The browsed branch's commit; empty on the working tree. */
  rev(): string;
  indexes: FolderIndexes;
  /** Shows `file` with the caret at `line` and `column`. */
  open(file: string, line: number, column: number): void;
  notice(text: string): void;
}

export interface Navigation {
  /** Goes to the definition of the name at `at`, or at the caret. */
  definition(at?: Place): Promise<void>;
  /** Lists the places that read the name at `at`, or at the caret. */
  references(at?: Place): Promise<void>;
}

export function navigation(host: NavigationHost): Navigation {
  /** The name at `at` in the open file, with what a lookup in the folder needs. */
  const lookup = async (at: Place | undefined) => {
    const structure = untracked(() => openStructure(host.windowId));
    if (!structure) return null;
    await structure.flush();
    if (untracked(structure.language) === "" || untracked(structure.language) === "markdown") return null;
    const place = at ?? untracked(() => structure.caret());
    const found = await Structure.lookup(structure.session, place.line, place.column);
    if (!found) {
      host.notice("No name at the cursor");
      return null;
    }
    return { structure, found, relative: relativeTo(host.root(), structure.file) ?? "" };
  };

  const absolute = (relative: string) => path.join(host.root(), ...relative.split("/"));

  const show = (title: string, items: LocationItem[]) => list(host.windowId, { title, items });

  return {
    async definition(at) {
      const asked = await lookup(at);
      if (!asked) return;
      const { structure, found, relative } = asked;
      if (found.local) {
        host.open(structure.file, found.local.startLine, found.local.startColumn);
        return;
      }
      const index = host.indexes.get(host.root(), host.rev());
      await index.ready;
      const hits: SymbolHit[] = await SymbolIndex.definitions(index.id, found.name, relative, structure.session);
      if (hits.length === 0) {
        host.notice(`No definition of “${found.name}” found by name`);
        return;
      }
      if (hits.length === 1) {
        const hit = hits[0];
        host.open(hit.path === relative ? structure.file : absolute(hit.path), hit.line, hit.column);
        return;
      }
      show(
        `${hits.length} definitions of “${found.name}” · by name`,
        hits.map((h) => ({
          key: `${h.path}:${h.line}:${h.column}`,
          path: h.path,
          line: h.line,
          column: h.column,
          label: h.container ? `${h.container} › ${h.name}` : h.name,
          kind: h.kind,
        })),
      );
    },

    async references(at) {
      const asked = await lookup(at);
      if (!asked) return;
      const { structure, found, relative } = asked;
      let hits: ReferenceHit[];
      let truncated = false;
      if (found.local) {
        hits = found.localReferences.map((s) => ({
          path: relative,
          line: s.startLine,
          column: s.startColumn,
          endColumn: s.endColumn,
          text: "",
        }));
      } else {
        const index = host.indexes.get(host.root(), host.rev());
        await index.ready;
        const answer = await SymbolIndex.references(index.id, found.name, relative, structure.session);
        hits = answer.hits;
        truncated = answer.truncated;
      }
      if (hits.length === 0) {
        host.notice(`No references to “${found.name}” found by name`);
        return;
      }
      if (hits.length === 1) {
        host.open(absolute(hits[0].path), hits[0].line, hits[0].column);
        return;
      }
      const texts = found.local ? await Structure.lines(structure.session, hits.map((h) => h.line)) : null;
      show(
        `${truncated ? "First " : ""}${hits.length} ${found.local ? "local " : ""}references to “${found.name}” · by name`,
        hits.map((h, i) => ({
          key: `${h.path}:${h.line}:${h.column}`,
          path: h.path,
          line: h.line,
          column: h.column,
          label: texts ? texts[i] : h.text,
          kind: "",
        })),
      );
    },
  };
}
