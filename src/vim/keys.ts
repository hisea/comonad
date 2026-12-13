// The keys vim mode takes, as nsh's `keymap` names them and as vim writes
// them. nsh names a key by the character it types on the US layout without
// Shift, so "$" is bound as "shift+4".

/** `[nsh keystroke, vim key]` of every printable key. */
const PRINTABLE: [string, string][] = [];

for (const letter of "abcdefghijklmnopqrstuvwxyz") {
  PRINTABLE.push([letter, letter], [`shift+${letter}`, letter.toUpperCase()]);
}

const plain = "1234567890[]\\;',./`";
const shifted = "!@#$%^&*(){}|:\"<>?~";
for (let i = 0; i < plain.length; i++) PRINTABLE.push([plain[i], plain[i]], [`shift+${plain[i]}`, shifted[i]]);
PRINTABLE.push(
  ["minus", "-"],
  ["shift+minus", "_"],
  ["plus", "="],
  ["shift+plus", "+"],
  ["space", " "],
  ["shift+space", " "],
);

/** Named keys: taken in every mode but insert. */
const NAMED: [string, string][] = [
  ["escape", "<Esc>"],
  ["ctrl+[", "<Esc>"],
  ["ctrl+c", "<C-c>"],
  ["enter", "<CR>"],
  ["shift+enter", "<CR>"],
  ["backspace", "<BS>"],
  ["delete", "<Del>"],
  ["tab", "<Tab>"],
  ["left", "<Left>"],
  ["right", "<Right>"],
  ["up", "<Up>"],
  ["down", "<Down>"],
  ["home", "<Home>"],
  ["end", "<End>"],
];

/** Control keys of normal and visual mode. */
const CONTROL: [string, string][] = ["a", "b", "d", "e", "f", "i", "o", "r", "u", "v", "w", "x", "y"].map(
  (letter): [string, string] => [`ctrl+${letter}`, `<C-${letter}>`],
);

/** What insert mode takes: leaving it, and vim's few insert-mode keys. */
export const INSERT_KEYS: [string, string][] = [
  ["escape", "<Esc>"],
  ["ctrl+[", "<Esc>"],
  ["ctrl+c", "<C-c>"],
  ["ctrl+w", "<C-w>"],
  ["ctrl+u", "<C-u>"],
  ["ctrl+r", "<C-r>"],
  ["ctrl+o", "<C-o>"],
];

/** Every key of normal, visual, operator-pending, command line and replace mode. */
export const COMMAND_KEYS: [string, string][] = [...PRINTABLE, ...NAMED, ...CONTROL];

/** The printable keys, for insert mode's user mappings and its Ctrl+R register. */
export const PRINTABLE_KEYS: [string, string][] = PRINTABLE;

/** Keys written as `<...>`: everything that is not one character. */
export function isSpecial(key: string): boolean {
  return key.length > 1 && key.startsWith("<") && key.endsWith(">");
}

const NAMED_PATTERN = /^<(Esc|CR|BS|Del|Tab|Space|Left|Right|Up|Down|Home|End|lt|C-.)>/;

/** `text` as the keys that type it: `<Esc>`-style names are one key each. */
export function parseKeys(text: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < text.length; ) {
    const match = text[i] === "<" ? NAMED_PATTERN.exec(text.slice(i, i + 8)) : null;
    if (match) {
      out.push(match[1] === "Space" ? " " : match[1] === "lt" ? "<" : match[0]);
      i += match[0].length;
    } else {
      const char = String.fromCodePoint(text.codePointAt(i)!);
      out.push(char === "\n" ? "<CR>" : char);
      i += char.length;
    }
  }
  return out;
}

const byStroke = new Map<string, string>([...PRINTABLE, ...NAMED, ...CONTROL]);

/** The vim key of an nsh keystroke as keybindings.json writes it, or `null`. */
export function vimKeyOf(stroke: string): string | null {
  return byStroke.get(stroke) ?? null;
}
