// Material Icon Theme's file and folder icons, resolved the way the theme
// does. The generated data comes from the pinned package's manifest; the
// resolver is pure so `scripts/file-icons.ts` and its test can use the same
// rules as the app.

export type IconCategory = "fileNames" | "fileExtensions" | "languageIds" | "folderNames";

/** The trimmed icon data the app ships. */
export interface MaterialIconData {
  readonly fileNames: Readonly<Record<string, string>>;
  readonly fileExtensions: Readonly<Record<string, string>>;
  readonly languageIds: Readonly<Record<string, string>>;
  readonly folderNames: Readonly<Record<string, string>>;
  readonly light: {
    readonly fileNames: Readonly<Record<string, string>>;
    readonly fileExtensions: Readonly<Record<string, string>>;
    readonly languageIds: Readonly<Record<string, string>>;
    readonly folderNames: Readonly<Record<string, string>>;
  };
  readonly file: string;
  readonly folder: string;
  readonly folderExpanded: string;
}

/** One icon definition in the package's manifest. */
export interface IconDefinition {
  readonly iconPath: string;
}

/** The parts of `material-icon-theme`'s manifest the app needs. */
export interface MaterialIconManifest {
  readonly iconDefinitions: Readonly<Record<string, IconDefinition>>;
  readonly fileNames: Readonly<Record<string, string>>;
  readonly fileExtensions: Readonly<Record<string, string>>;
  readonly languageIds: Readonly<Record<string, string>>;
  readonly folderNames: Readonly<Record<string, string>>;
  readonly folderNamesExpanded: Readonly<Record<string, string>>;
  readonly light?: Partial<Record<IconCategory | "folderNamesExpanded", Readonly<Record<string, string>>>>;
  readonly file: string;
  readonly folder: string;
  readonly folderExpanded: string;
}

/** The trimmed data and the SVG file names it uses. */
export interface TrimmedMaterialIcons {
  readonly version: string;
  readonly data: MaterialIconData;
  /** The package's `icons/` file names, sorted. */
  readonly icons: readonly string[];
}

/** The folder icons a code or documentation repository can plausibly show. */
const FOLDER_STEMS = new Set([
  "api", "app", "archive", "attachment", "audio", "backup", "base", "batch", "ci",
  "claude", "client", "components", "config", "connection", "constant", "content",
  "contract", "controller", "core", "coverage", "css", "database", "debug", "dist",
  "docker", "docs", "download", "examples", "features", "filter", "flow", "font",
  "form", "functions", "gh-workflows", "git", "github", "gitlab", "global", "go",
  "graphql", "helper", "hook", "i18n", "images", "include", "input", "instructions",
  "interface", "java", "javascript", "jinja", "json", "keys", "kubernetes", "layout",
  "less", "lib", "license", "link", "log", "lua", "mail", "markdown", "messages",
  "meta", "middleware", "migrations", "mobile", "mock", "node", "packages", "php",
  "plugin", "private", "project", "prompts", "proto", "public", "python", "queue",
  "redis", "repository", "resource", "review", "routes", "rules", "rust", "sandbox",
  "sass", "scripts", "secure", "server", "shared", "skills", "src", "stack", "store",
  "svg", "syntax", "target", "tasks", "temp", "template", "terraform", "test", "theme",
  "tools", "typescript", "ui", "utils", "video", "views", "vscode", "vue", "webpack",
  "windows", "yarn",
]);

/** The expanded form of a folder icon, as the theme names it. */
export function openFolderIcon(icon: string): string {
  const dot = icon.lastIndexOf(".");
  const extension = dot === -1 ? "" : icon.slice(dot);
  let base = dot === -1 ? icon : icon.slice(0, dot);
  let suffix = "";
  if (base.endsWith("_light")) {
    base = base.slice(0, -"_light".length);
    suffix = "_light";
  }
  if (base.endsWith(".clone")) {
    base = base.slice(0, -".clone".length);
    suffix = `.clone${suffix}`;
  }
  return `${base}-open${suffix}${extension}`;
}

/** The name a folder icon stands for, without its open, clone and light suffixes. */
function folderStem(icon: string): string {
  let base = icon.replace(/\.svg$/, "").replace(/\.clone$/, "").replace(/_light$/, "");
  if (base.startsWith("folder-")) base = base.slice("folder-".length);
  if (base.endsWith("-open")) base = base.slice(0, -"-open".length);
  return base;
}

function iconNameOf(manifest: MaterialIconManifest, id: string): string {
  const definition = manifest.iconDefinitions[id];
  if (definition === undefined) throw new Error(`the theme has no icon definition ${id}`);
  const name = definition.iconPath.slice(definition.iconPath.lastIndexOf("/") + 1);
  return name;
}

function sorted(values: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(values).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)),
  );
}

/**
 * Trims `manifest` to the names the app can show: every file, extension and
 * language name, the well-known folder names, and the defaults. Throws when
 * the package's expanded-folder icons do not follow `openFolderIcon`, which
 * the app relies on to derive them.
 */
export function trimMaterialIcons(manifest: MaterialIconManifest, version: string): TrimmedMaterialIcons {
  const light = manifest.light ?? {};
  const selected = new Set<string>();
  for (const category of ["fileNames", "fileExtensions", "languageIds"] as const) {
    for (const id of Object.values(manifest[category])) selected.add(id);
    for (const id of Object.values(light[category] ?? {})) selected.add(id);
  }
  for (const [name, id] of Object.entries(manifest.folderNames)) {
    if (!FOLDER_STEMS.has(folderStem(iconNameOf(manifest, id)))) continue;
    selected.add(id);
    const expanded = manifest.folderNamesExpanded[name];
    if (expanded !== undefined) selected.add(expanded);
  }
  for (const [name, id] of Object.entries(light.folderNames ?? {})) {
    if (!FOLDER_STEMS.has(folderStem(iconNameOf(manifest, id)))) continue;
    selected.add(id);
    const expanded = light.folderNamesExpanded?.[name];
    if (expanded !== undefined) selected.add(expanded);
  }
  selected.add(manifest.file);
  selected.add(manifest.folder);
  selected.add(manifest.folderExpanded);

  const icons = new Map<string, string>();
  for (const id of selected) icons.set(id, iconNameOf(manifest, id));

  const direct = (values: Readonly<Record<string, string>>): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const [name, id] of Object.entries(values)) {
      const icon = icons.get(id);
      if (icon !== undefined) out[name] = icon;
    }
    return sorted(out);
  };

  for (const [name, closedId] of Object.entries(manifest.folderNames)) {
    if (!icons.has(closedId)) continue;
    const closed = icons.get(closedId);
    const expanded = icons.get(manifest.folderNamesExpanded[name] ?? "");
    if (closed === undefined || expanded === undefined || openFolderIcon(closed) !== expanded) {
      throw new Error(`the expanded folder icon for ${name} is not ${openFolderIcon(closed ?? "")}`);
    }
  }
  for (const [name, closedId] of Object.entries(light.folderNames ?? {})) {
    if (!icons.has(closedId)) continue;
    const closed = icons.get(closedId);
    const expanded = icons.get(light.folderNamesExpanded?.[name] ?? "");
    if (closed === undefined || expanded === undefined || openFolderIcon(closed) !== expanded) {
      throw new Error(`the light expanded folder icon for ${name} is not ${openFolderIcon(closed ?? "")}`);
    }
  }

  const data: MaterialIconData = {
    fileNames: direct(manifest.fileNames),
    fileExtensions: direct(manifest.fileExtensions),
    languageIds: direct(manifest.languageIds),
    folderNames: direct(manifest.folderNames),
    light: {
      fileNames: direct(light.fileNames ?? {}),
      fileExtensions: direct(light.fileExtensions ?? {}),
      languageIds: direct(light.languageIds ?? {}),
      folderNames: direct(light.folderNames ?? {}),
    },
    file: iconNameOf(manifest, manifest.file),
    folder: iconNameOf(manifest, manifest.folder),
    folderExpanded: iconNameOf(manifest, manifest.folderExpanded),
  };

  const used = new Set<string>();
  for (const category of ["fileNames", "fileExtensions", "languageIds", "folderNames"] as const) {
    for (const icon of Object.values(data[category])) used.add(icon);
    for (const icon of Object.values(data.light[category])) used.add(icon);
  }
  used.add(data.file);
  used.add(data.folder);
  used.add(data.folderExpanded);
  return { version, data, icons: [...used].sort() };
}

function pick(
  data: MaterialIconData,
  category: IconCategory,
  keys: readonly string[],
  light: boolean,
): string | undefined {
  const normal = data[category];
  const override = data.light[category];
  for (const key of keys) {
    const icon = (light ? override[key] : undefined) ?? normal[key];
    if (icon !== undefined) return icon;
  }
  return undefined;
}

/** The suffixes after each dot, longest first: `foo.test.ts` tries `test.ts`
 * before `ts`. */
function extensionKeys(name: string): string[] {
  const lower = name.toLowerCase();
  const keys: string[] = [];
  for (let index = 0; index < lower.length; index += 1) {
    if (lower[index] !== ".") continue;
    const key = lower.slice(index + 1);
    if (key !== "") keys.push(key);
  }
  return keys;
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}

/** The icon of a file: its exact name, then its longest extension, then its
 * language, then the theme's default file icon. */
export function resolveFileIcon(
  data: MaterialIconData,
  name: string,
  options: { readonly light?: boolean; readonly languageId?: string } = {},
): string {
  const light = options.light === true;
  const names = unique([name, name.toLowerCase()]);
  const named = pick(data, "fileNames", names, light);
  if (named !== undefined) return named;

  const extension = pick(data, "fileExtensions", extensionKeys(name), light);
  if (extension !== undefined) return extension;

  const languageId = options.languageId;
  if (languageId !== undefined) {
    const language = pick(data, "languageIds", unique([languageId, languageId.toLowerCase()]), light);
    if (language !== undefined) return language;
  }
  return data.file;
}

/** The icon of a folder: its name, then the theme's default folder icon. An
 * open folder uses the expanded form of the same icon. */
export function resolveFolderIcon(
  data: MaterialIconData,
  name: string,
  open: boolean,
  options: { readonly light?: boolean } = {},
): string {
  const light = options.light === true;
  const named = pick(data, "folderNames", unique([name, name.toLowerCase()]), light);
  if (named === undefined) return open ? data.folderExpanded : data.folder;
  return open ? openFolderIcon(named) : named;
}
