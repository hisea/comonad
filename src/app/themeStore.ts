// The themes folder and the themes in it. Theme files live in the app's data
// directory (beside settings.json), never in the open folder: importing one
// copies the file the user picked, and the app only reads it afterwards.

import { Picker, signal } from "nsh";
import fs from "fs/promises";
import path from "path";
import { Themes, type LoadedTheme } from "comonad-native";
import { storeDir } from "./folder";
import { NEUTRAL_DARK, NEUTRAL_LIGHT, setImportedThemes, type ColorTheme } from "./theme";
import { importThemeColors } from "./themeImport";

/** A theme file that could not be used, and why. */
export interface ThemeIssue {
  file: string;
  reason: string;
}

/** What happened to the last install, shown in Settings. */
export const themeNotice = signal<string | null>(null);

const issues = signal<readonly ThemeIssue[]>([]);

/** The theme files that did not load (reactive), in file name order. */
export function themeIssues(): readonly ThemeIssue[] {
  return issues();
}

/** Where theme files live: a `themes` folder in the app's data directory. */
export function themesDir(): string | null {
  const dir = storeDir();
  return dir === null ? null : path.join(path.dirname(dir), "themes");
}

/** The theme's display name: its file's name without its extension. */
function fileStem(file: string): string {
  return path.basename(file).replace(/\.(jsonc?|zed)$/i, "");
}

/** The theme id an imported file gets: stable while the file keeps its name. */
export function importedThemeId(file: string): string {
  return `imported:${encodeURIComponent(path.basename(file))}`;
}

/** A loaded theme file as one of the app's color themes. */
function colorTheme(file: string, loaded: LoadedTheme): ColorTheme {
  return {
    id: importedThemeId(file),
    name: loaded.name || fileStem(file),
    light: importThemeColors(loaded.lightColors, NEUTRAL_LIGHT),
    dark: importThemeColors(loaded.darkColors, NEUTRAL_DARK),
    syntax: {
      light: { name: loaded.lightName },
      dark: { name: loaded.darkName },
    },
    source: "imported",
    file,
  };
}

let scanning: Promise<void> | null = null;

/**
 * Reads every theme file in the themes folder, in file name order, and
 * replaces the imported themes. A file that does not load is kept in `themeIssues`, with
 * the reason, for Settings; the file is never changed. Safe to call often:
 * one scan runs at a time.
 */
export function refreshThemes(): Promise<void> {
  if (scanning) return scanning;
  scanning = (async () => {
    const dir = themesDir();
    if (dir === null) {
      setImportedThemes([]);
      issues.set([]);
      return;
    }
    let names: string[];
    try {
      names = (await fs.readdir(dir))
        .filter((name) => /\.(jsonc?|zed)$/i.test(name))
        .sort((a, b) => a.localeCompare(b));
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === "ENOENT") {
        setImportedThemes([]);
        issues.set([]);
        return;
      }
      console.warn("themes", e);
      issues.set([{ file: dir, reason: String((e as Error).message ?? e) }]);
      return;
    }
    const found: ColorTheme[] = [];
    const failed: ThemeIssue[] = [];
    for (const name of names) {
      const file = path.join(dir, name);
      try {
        found.push(colorTheme(file, await Themes.load(file)));
      } catch (e) {
        failed.push({ file: name, reason: String((e as Error).message ?? e) });
      }
    }
    setImportedThemes(found);
    issues.set(failed);
  })().finally(() => {
    scanning = null;
  });
  return scanning;
}

/** A file name for an imported theme that is free in the folder. */
async function freeName(dir: string, wanted: string): Promise<string> {
  const extension = path.extname(wanted) || ".json";
  const stem = path.basename(wanted, extension);
  let name = `${stem}${extension}`;
  for (let n = 2; ; n++) {
    try {
      await fs.stat(path.join(dir, name));
      name = `${stem}-${n}${extension}`;
    } catch {
      return name;
    }
  }
}

/**
 * Shows the system's file picker and copies the theme the user picks into the
 * themes folder. A file that does not load is still kept and listed, with its
 * reason, as any other invalid file in the folder.
 */
export async function installThemeFromFile(): Promise<void> {
  const dir = themesDir();
  if (dir === null) {
    themeNotice.set("No data directory to install themes in.");
    return;
  }
  let picked;
  try {
    picked = await Picker.pickFiles({
      multiple: true,
      filters: [{ name: "Themes", extensions: ["json", "jsonc", "zed"] }],
      maxSize: 4 * 1024 * 1024,
    });
  } catch (e) {
    themeNotice.set(`Could not read a theme file: ${String((e as Error).message ?? e)}`);
    return;
  }
  if (picked.length === 0) return;
  const tooLarge = picked.find((file) => !file.file || file.status !== "read");
  if (tooLarge) {
    themeNotice.set(`${tooLarge.name} is too large to install.`);
    return;
  }
  try {
    await fs.mkdir(dir, { recursive: true });
    const installed: string[] = [];
    for (const file of picked) {
      const name = await freeName(dir, file.name);
      const bytes = new Uint8Array(await file.file!.arrayBuffer());
      await fs.writeFile(path.join(dir, name), bytes);
      installed.push(name);
    }
    await refreshThemes();
    themeNotice.set(installed.length === 1 ? `Installed ${installed[0]}.` : `Installed ${installed.length} files.`);
  } catch (e) {
    themeNotice.set(`Could not install a theme: ${String((e as Error).message ?? e)}`);
  }
}

/** Opens the themes folder in the system's file browser. */
export async function openThemesFolder(): Promise<void> {
  const dir = themesDir();
  if (dir === null) {
    themeNotice.set("No data directory for themes.");
    return;
  }
  try {
    await Themes.openFolder(dir);
  } catch (e) {
    themeNotice.set(`Could not open the themes folder: ${String((e as Error).message ?? e)}`);
  }
}
