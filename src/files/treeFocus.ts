// Whether the file tree is where the user is working: its explorer keys take
// mod+z, and a file view leaves that key to the tree's file-operation undo.

import { signal } from "nsh";

/** The tree last took a press, a keyboard focus or a menu. */
export const treeHasFocus = signal(false);
