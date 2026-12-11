// The window's reading layout: how wide the tree and the right sidebar are,
// whether each is open, and whether focus mode hides the chrome. The widths
// belong to the window and stay as its folder changes; the sidebar's view
// belongs to the folder and is remembered across launches, outside the
// working tree, beside the folder's recent files.

import { signal } from "nsh";
import fs from "fs/promises";
import path from "path";
import { storeFileName } from "../annotations/store";
import { isSidebarView, type SidebarView } from "./sidebar";

/** The tree's width in points, and the range dragging its edge allows. */
export const TREE_DEFAULT = 256;
export const TREE_MIN = 180;
export const TREE_MAX = 480;
/** The right sidebar's width in points, and the range dragging its edge allows. */
export const SIDEBAR_DEFAULT = 288;
export const SIDEBAR_MIN = 220;
export const SIDEBAR_MAX = 560;

/** `width` kept inside `[min, max]`. */
export function clampWidth(width: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(width)));
}

/** One window's layout state; the main window and each extra window have one. */
export interface WindowLayout {
  treeWidth: ReturnType<typeof signal<number>>;
  sidebarWidth: ReturnType<typeof signal<number>>;
  treeOpen: ReturnType<typeof signal<boolean>>;
  /** Focus mode: the tree, the sidebar and the toolbar are hidden. */
  focusMode: ReturnType<typeof signal<boolean>>;
  /** The edge being dragged, if any. */
  dragging: ReturnType<typeof signal<"tree" | "sidebar" | null>>;
}

const layouts = new Map<string, WindowLayout>();

/** The layout of window `id`, made on first use. */
export function windowLayout(id: string): WindowLayout {
  let layout = layouts.get(id);
  if (!layout) {
    layout = {
      treeWidth: signal(TREE_DEFAULT),
      sidebarWidth: signal(SIDEBAR_DEFAULT),
      treeOpen: signal(true),
      focusMode: signal(false),
      dragging: signal(null),
    };
    layouts.set(id, layout);
  }
  return layout;
}

/** Forgets window `id`'s layout (its window closed). */
export function releaseWindowLayout(id: string): void {
  layouts.delete(id);
}

interface StoredLayout {
  version: 1;
  folder: string;
  view: SidebarView | null;
}

/** The file in `dir` that remembers `folder`'s sidebar view; null without a store directory. */
export function sidebarViewFile(dir: string | null, folder: string): string | null {
  return dir === null ? null : path.join(dir, `layout-${storeFileName(folder)}`);
}

/** The sidebar view remembered for `folder`, or null when none is. */
export async function readSidebarView(folder: string, dir: string | null): Promise<SidebarView | null> {
  const file = sidebarViewFile(dir, folder);
  if (!file) return null;
  try {
    const data = JSON.parse(await fs.readFile(file, "utf8")) as Partial<StoredLayout>;
    if (data.version !== 1 || data.folder !== folder || !isSidebarView(data.view)) return null;
    return data.view;
  } catch {
    return null;
  }
}

const writeQueues = new Map<string, Promise<void>>();

/** Remembers `view` for `folder`; a null view remembers that the sidebar is closed. */
export function writeSidebarView(folder: string, dir: string | null, view: SidebarView | null): void {
  const file = sidebarViewFile(dir, folder);
  if (!file) return;
  const data: StoredLayout = { version: 1, folder, view };
  const before = writeQueues.get(file) ?? Promise.resolve();
  const task = before.then(async () => {
    try {
      await fs.mkdir(path.dirname(file), { recursive: true });
      const temporary = `${file}.${crypto.randomUUID()}.tmp`;
      await fs.writeFile(temporary, JSON.stringify(data, null, 2) + "\n");
      await fs.rename(temporary, file);
    } catch (e) {
      console.warn("layout", e);
    }
  });
  writeQueues.set(file, task);
  void task.finally(() => {
    if (writeQueues.get(file) === task) writeQueues.delete(file);
  });
}
