// Vim's registers: unnamed, a-z (A-Z append), the numbered 0-9, the system
// clipboard as + and *, and the black hole _. They are the app's, shared by
// every file and window.

/** How a register's text is put back: in a line, as whole lines, or as a block. */
export type RegisterType = "char" | "line" | "block";

export interface Register {
  text: string;
  type: RegisterType;
}

export interface ClipboardAccess {
  read(): Promise<string>;
  write(text: string): Promise<void>;
}

/** The clipboard's text as a register: text ending in a newline is linewise, unless it is what was sent. */
function fromClipboard(text: string, sent: Register | null): Register {
  if (sent && sent.text === text) return sent;
  return { text, type: text.endsWith("\n") ? "line" : "char" };
}

export class Registers {
  private readonly map = new Map<string, Register>();
  /** What was last written to the clipboard, which remembers its type (a block). */
  private sent: Register | null = null;

  constructor(
    private readonly clipboard: ClipboardAccess,
    /** Whether the unnamed register is the system clipboard. */
    private readonly unnamedIsClipboard: () => boolean,
  ) {}

  async get(name: string): Promise<Register | null> {
    let key = name || '"';
    if (key === "+" || key === "*" || (key === '"' && this.unnamedIsClipboard())) {
      try {
        const text = await this.clipboard.read();
        return text === "" ? null : fromClipboard(text.replace(/\r\n/g, "\n"), this.sent);
      } catch {
        if (key !== '"') return null;
      }
    }
    if (/^[A-Z]$/.test(key)) key = key.toLowerCase();
    return this.map.get(key) ?? null;
  }

  private async send(register: Register): Promise<void> {
    this.sent = register;
    try {
      await this.clipboard.write(register.text);
    } catch (e) {
      console.warn("clipboard", e);
    }
  }

  /** Stores text written to `name`, appending for A-Z; returns what `name` holds. */
  private async store(name: string, register: Register): Promise<Register> {
    if (name === "+" || name === "*") {
      await this.send(register);
      return register;
    }
    if (/^[A-Z]$/.test(name)) {
      const lower = name.toLowerCase();
      const old = this.map.get(lower);
      let next = register;
      if (old) {
        const linewise = old.type === "line" || register.type === "line";
        let head = old.text;
        if (linewise && !head.endsWith("\n")) head += "\n";
        let tail = register.text;
        if (linewise && !tail.endsWith("\n")) tail += "\n";
        next = { type: linewise ? "line" : old.type, text: head + tail };
      }
      this.map.set(lower, next);
      return next;
    }
    this.map.set(name, register);
    return register;
  }

  private async unnamed(register: Register): Promise<void> {
    this.map.set('"', register);
    if (this.unnamedIsClipboard()) await this.send(register);
  }

  /** A yank into `name` (none: unnamed and 0). */
  async yank(name: string, register: Register): Promise<void> {
    if (name === "_") return;
    if (name && name !== '"') {
      await this.unnamed(await this.store(name, register));
      return;
    }
    this.map.set("0", register);
    await this.unnamed(register);
  }

  /** A delete or change into `name`: without one, 1-9 keep the deletes of lines. */
  async remove(name: string, register: Register): Promise<void> {
    if (name === "_") return;
    if (name && name !== '"') {
      await this.unnamed(await this.store(name, register));
      return;
    }
    if (register.type === "line" || register.text.includes("\n")) {
      for (let i = 9; i > 1; i--) {
        const previous = this.map.get(String(i - 1));
        if (previous) this.map.set(String(i), previous);
      }
      this.map.set("1", register);
    } else {
      this.map.set("-", register);
    }
    await this.unnamed(register);
  }
}
