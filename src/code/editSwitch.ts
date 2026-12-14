// A file's Edit switch, and how vim turns it on: the write permission is asked
// first, and a switch made while it is being asked stands.

export interface EditSwitched {
  /** It is text, so it can be edited. */
  canEdit(): boolean;
  editable(): boolean;
  /** Switches editing on or off, with whatever the view does for it. */
  flip(): void;
  /** Whether the user may write the file. */
  writable(): Promise<boolean>;
}

export function editSwitch(file: EditSwitched) {
  // How often editing was switched: a permission asked before a switch is stale.
  let switches = 0;
  const toggle = () => {
    if (!file.canEdit()) return;
    switches++;
    file.flip();
  };
  /** Turns editing on if it is off; why the text may not be changed, when it may not. */
  const unlock = async (): Promise<string | null> => {
    if (!file.canEdit()) return "This view is read-only";
    const asked = switches;
    // Asked with editing on too: the pencil does not look at permissions.
    if (!(await file.writable())) return file.editable() ? "no write permission" : "editing is off: no write permission";
    if (file.editable()) return null;
    // Turned off meanwhile, by the pencil or the Edit key: that stands.
    if (switches !== asked) return "editing is off";
    toggle();
    return null;
  };
  return { toggle, unlock };
}
