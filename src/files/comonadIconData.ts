// Comonad's own file and folder icons: one 16 px grid, one file silhouette,
// a small two-letter mark per type (or a few strokes), and a calm category
// palette. The SVGs are
// generated from this table by `scripts/comonad-icons.ts` and tinted by the
// active theme, so the same file never brings its own colors to the window.

/** The calm color family an icon belongs to. */
export type FileIconCategory =
  | "code"
  | "markup"
  | "data"
  | "config"
  | "docs"
  | "media"
  | "test"
  | "build"
  | "default"
  | "folder";

/** What a page can hold instead of letters. */
export type ComonadStrokes = "lines" | "check" | "braces";

/** One generated icon: its id, its palette family and what its page holds. */
export interface ComonadIconDefinition {
  id: string;
  category: FileIconCategory;
  /** A file's two-character mark; empty for a folder or a drawn page. */
  mark: string;
  /** The strokes on a page without a mark. */
  strokes?: ComonadStrokes;
}

/** Every icon the generator writes. */
export const COMONAD_FILE_ICONS: readonly ComonadIconDefinition[] = [
  { id: "ts", category: "code", mark: "TS" },
  { id: "tsx", category: "code", mark: "TX" },
  { id: "js", category: "code", mark: "JS" },
  { id: "jsx", category: "code", mark: "JX" },
  { id: "py", category: "code", mark: "Py" },
  { id: "rs", category: "code", mark: "Rs" },
  { id: "go", category: "code", mark: "Go" },
  { id: "c", category: "code", mark: "C" },
  { id: "cpp", category: "code", mark: "C+" },
  { id: "java", category: "code", mark: "Ja" },
  { id: "kt", category: "code", mark: "Kt" },
  { id: "rb", category: "code", mark: "Rb" },
  { id: "php", category: "code", mark: "Ph" },
  { id: "swift", category: "code", mark: "Sw" },
  { id: "lua", category: "code", mark: "Lu" },
  { id: "sql", category: "code", mark: "SQ" },
  { id: "sh", category: "code", mark: "Sh" },
  { id: "cs", category: "code", mark: "C#" },
  { id: "scala", category: "code", mark: "Sc" },
  { id: "dart", category: "code", mark: "Da" },
  { id: "ex", category: "code", mark: "Ex" },
  { id: "hs", category: "code", mark: "Hs" },
  { id: "clj", category: "code", mark: "Cl" },
  { id: "zig", category: "code", mark: "Zi" },
  { id: "vue", category: "code", mark: "Vu" },
  { id: "svelte", category: "code", mark: "Sv" },
  { id: "html", category: "markup", mark: "<>" },
  { id: "css", category: "markup", mark: "{}" },
  { id: "md", category: "markup", mark: "Md" },
  { id: "rst", category: "markup", mark: "Rs" },
  { id: "tex", category: "markup", mark: "Tx" },
  { id: "json", category: "data", mark: "", strokes: "braces" },
  { id: "yaml", category: "data", mark: "Yl" },
  { id: "toml", category: "data", mark: "Tm" },
  { id: "xml", category: "data", mark: "Xm" },
  { id: "csv", category: "data", mark: "Cv" },
  { id: "graphql", category: "data", mark: "Gq" },
  { id: "env", category: "config", mark: "Ev" },
  { id: "ini", category: "config", mark: "In" },
  { id: "lock", category: "config", mark: "Lk" },
  { id: "git", category: "config", mark: "Git" },
  { id: "docker", category: "build", mark: "Dk" },
  { id: "make", category: "build", mark: "Mk" },
  { id: "cmake", category: "build", mark: "Cm" },
  { id: "gradle", category: "build", mark: "Gr" },
  { id: "maven", category: "build", mark: "Mv" },
  { id: "npm", category: "build", mark: "Np" },
  { id: "config", category: "config", mark: "Cf" },
  { id: "txt", category: "docs", mark: "Tx" },
  { id: "log", category: "docs", mark: "Lg" },
  { id: "pdf", category: "docs", mark: "Pd" },
  { id: "doc", category: "docs", mark: "Do" },
  { id: "license", category: "docs", mark: "Li" },
  { id: "readme", category: "docs", mark: "Re" },
  { id: "docs", category: "docs", mark: "Dc" },
  { id: "image", category: "media", mark: "Im" },
  { id: "svg", category: "media", mark: "Sg" },
  { id: "audio", category: "media", mark: "Au" },
  { id: "video", category: "media", mark: "Vi" },
  { id: "font", category: "media", mark: "Fo" },
  { id: "test", category: "test", mark: "", strokes: "check" },
  { id: "spec", category: "test", mark: "", strokes: "check" },
  { id: "file", category: "default", mark: "", strokes: "lines" },
];

/** The folders, one drawing for all: a variant differs only by its ink, a
 * quiet tint for source, docs and tests. Each is drawn closed and open. */
const CLOSED_FOLDER_ICONS: readonly ComonadIconDefinition[] = [
  { id: "folder", category: "folder", mark: "" },
  { id: "folder-src", category: "code", mark: "" },
  { id: "folder-docs", category: "docs", mark: "" },
  { id: "folder-test", category: "test", mark: "" },
  { id: "folder-git", category: "folder", mark: "" },
  { id: "folder-node", category: "folder", mark: "" },
  { id: "folder-assets", category: "folder", mark: "" },
];

export const COMONAD_FOLDER_ICONS: readonly ComonadIconDefinition[] = CLOSED_FOLDER_ICONS.flatMap(
  (icon): ComonadIconDefinition[] => [icon, { ...icon, id: `${icon.id}-open` }],
);

/** Every generated icon, file and folder. */
export const COMONAD_ICONS: readonly ComonadIconDefinition[] = [...COMONAD_FILE_ICONS, ...COMONAD_FOLDER_ICONS];

const byExtension: Record<string, string> = {
  ts: "ts", mts: "ts", cts: "ts",
  tsx: "tsx",
  js: "js", mjs: "js", cjs: "js",
  jsx: "jsx",
  py: "py", pyi: "py",
  rs: "rs",
  go: "go",
  c: "c", h: "c",
  cc: "cpp", cpp: "cpp", cxx: "cpp", hpp: "cpp", hh: "cpp", hxx: "cpp",
  java: "java",
  kt: "kt", kts: "kt",
  rb: "rb", ruby: "rb",
  php: "php",
  swift: "swift",
  lua: "lua",
  sql: "sql",
  sh: "sh", bash: "sh", zsh: "sh", fish: "sh",
  cs: "cs",
  scala: "scala",
  dart: "dart",
  ex: "ex", exs: "ex",
  hs: "hs",
  clj: "clj", cljs: "clj", cljc: "clj",
  zig: "zig",
  vue: "vue",
  svelte: "svelte",
  html: "html", htm: "html",
  css: "css", scss: "css", sass: "css", less: "css",
  md: "md", markdown: "md", mdx: "md",
  rst: "rst",
  tex: "tex", latex: "tex",
  json: "json", jsonc: "json", json5: "json",
  yaml: "yaml", yml: "yaml",
  toml: "toml",
  xml: "xml", plist: "xml",
  csv: "csv", tsv: "csv",
  graphql: "graphql", gql: "graphql",
  env: "env",
  ini: "ini", cfg: "ini", conf: "ini", properties: "ini",
  lock: "lock",
  cmake: "cmake",
  gradle: "gradle",
  txt: "txt", text: "txt",
  log: "log",
  pdf: "pdf",
  doc: "doc", docx: "doc", rtf: "doc", odt: "doc",
  png: "image", jpg: "image", jpeg: "image", jpe: "image", gif: "image", webp: "image",
  bmp: "image", ico: "image", avif: "image", tiff: "image", tif: "image", heic: "image",
  svg: "svg",
  mp3: "audio", wav: "audio", m4a: "audio", aac: "audio", flac: "audio", ogg: "audio",
  mp4: "video", mov: "video", webm: "video", m4v: "video", avi: "video", mkv: "video",
  ttf: "font", otf: "font", woff: "font", woff2: "font",
  gitignore: "git", gitattributes: "git", gitmodules: "git",
};

const byName: Record<string, string> = {
  ".gitignore": "git",
  ".gitattributes": "git",
  ".gitmodules": "git",
  ".gitconfig": "git",
  ".npmrc": "npm",
  ".nvmrc": "npm",
  ".editorconfig": "config",
  ".prettierrc": "config",
  ".eslintrc": "config",
  ".eslintrc.json": "config",
  ".babelrc": "config",
  dockerfile: "docker",
  makefile: "make",
  gnumakefile: "make",
  cmakelists: "cmake",
  "pom.xml": "maven",
  "package.json": "npm",
  "package-lock.json": "lock",
  "pnpm-lock.yaml": "lock",
  "yarn.lock": "lock",
  "bun.lock": "lock",
  "bun.lockb": "lock",
  "cargo.lock": "lock",
  "cargo.toml": "toml",
  "go.mod": "go",
  "go.sum": "lock",
  "tsconfig.json": "config",
  "vite.config": "config",
  "webpack.config": "config",
  "readme": "readme",
  "readme.md": "readme",
  "license": "license",
  "license.md": "license",
  "licence": "license",
  "copying": "license",
  "changelog": "docs",
  "changelog.md": "docs",
  "authors": "docs",
  "contributing": "docs",
  "contributing.md": "docs",
  ".env": "env",
  ".env.local": "env",
};

const byLanguage: Record<string, string> = {
  typescript: "ts", typescriptreact: "tsx", javascript: "js", javascriptreact: "jsx",
  python: "py", rust: "rs", go: "go", c: "c", cpp: "cpp", java: "java",
  kotlin: "kt", ruby: "rb", php: "php", swift: "swift", lua: "lua", sql: "sql",
  shellscript: "sh", csharp: "cs", scala: "scala", dart: "dart", elixir: "ex",
  haskell: "hs", clojure: "clj", zig: "zig", vue: "vue", svelte: "svelte",
  html: "html", css: "css", scss: "css", less: "css", markdown: "md",
  json: "json", yaml: "yaml", toml: "toml", xml: "xml", graphql: "graphql",
};

const folderNames: Record<string, string> = {
  src: "folder-src",
  source: "folder-src",
  docs: "folder-docs",
  doc: "folder-docs",
  documentation: "folder-docs",
  test: "folder-test",
  tests: "folder-test",
  __tests__: "folder-test",
  spec: "folder-test",
  "specs": "folder-test",
  ".git": "folder-git",
  ".github": "folder-git",
  node_modules: "folder-node",
  vendor: "folder-node",
  assets: "folder-assets",
  images: "folder-assets",
  img: "folder-assets",
  fonts: "folder-assets",
  media: "folder-assets",
  static: "folder-assets",
  public: "folder-assets",
};

const testPattern = /\.(test|spec)\.[^./]+$/i;

/** The extensions and exact names the icon table covers, for the coverage test. */
export const COMONAD_EXTENSIONS: readonly string[] = Object.keys(byExtension);
export const COMONAD_FILE_NAMES: readonly string[] = Object.keys(byName);
export const COMONAD_FILE_TYPES: readonly string[] = [...COMONAD_EXTENSIONS, ...COMONAD_FILE_NAMES];

function iconById(id: string): ComonadIconDefinition {
  return COMONAD_ICONS.find((icon) => icon.id === id) ?? COMONAD_ICONS.find((icon) => icon.id === "file")!;
}

/** The icon of a file: test and spec names, exact names, then the longest
 * extension, then the language, then the default file icon. */
export function comonadFileIcon(
  name: string,
  languageId?: string,
): ComonadIconDefinition {
  if (testPattern.test(name)) return iconById("test");
  const exact = byName[name.toLowerCase()] ?? byName[name.toLowerCase().replace(/\.[^.]+$/, "")];
  if (exact !== undefined) return iconById(exact);
  const lower = name.toLowerCase();
  for (let index = 0; index < lower.length; index += 1) {
    if (lower[index] !== ".") continue;
    const key = lower.slice(index + 1);
    const icon = byExtension[key];
    if (icon !== undefined) return iconById(icon);
  }
  if (languageId !== undefined) {
    const icon = byLanguage[languageId] ?? byLanguage[languageId.toLowerCase()];
    if (icon !== undefined) return iconById(icon);
  }
  return iconById("file");
}

/** The icon of a folder: a named variant, else the plain folder. An open
 * folder uses the same variant's open drawing. */
export function comonadFolderIcon(name: string, open = false): ComonadIconDefinition {
  const closed = iconById(folderNames[name.toLowerCase()] ?? "folder");
  return open ? iconById(`${closed.id}-open`) : closed;
}

/** The token an icon's category takes in the theme. */
export function iconColorToken(category: FileIconCategory): string {
  return category === "folder" ? "icon-folder" : `icon-${category}`;
}
