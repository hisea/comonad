//! Theme files for the giallo highlighter: VS Code themes (JSONC, with
//! `include`) and Zed themes (whose syntax captures become TextMate scope
//! rules). giallo is used unmodified; this module only reads its input
//! formats and registers the compiled themes with a giallo registry.
//!
//! The UI colors are returned as the theme wrote them (VS Code `colors` or
//! Zed `style`); `src/app/themeImport.ts` maps them to Comonad's tokens. The
//! Zed-to-TextMate table below is the one place that knows Zed's vocabulary.

use std::{
    collections::HashSet,
    path::{Path, PathBuf},
    sync::{OnceLock, RwLock},
};

use nsh_core::prelude::*;
use serde_json::{Map, Value, json};

/// The bundled VS Code Dark+ and Light+ themes, under the names the app uses.
pub(crate) const DARK_PLUS: &str = "comonad-vscode-dark-plus";
/// The bundled VS Code Light+ theme.
pub(crate) const LIGHT_PLUS: &str = "comonad-vscode-light-plus";

/// Comonad's own themes: the syntax of each designed UI theme, light and dark.
const COMONAD_THEMES: [(&str, &[u8]); 6] = [
    ("comonad-paper-light", include_bytes!("../../../vendor/themes/comonad-paper-light.json")),
    ("comonad-paper-dark", include_bytes!("../../../vendor/themes/comonad-paper-dark.json")),
    (
        "comonad-instrument-light",
        include_bytes!("../../../vendor/themes/comonad-instrument-light.json"),
    ),
    (
        "comonad-instrument-dark",
        include_bytes!("../../../vendor/themes/comonad-instrument-dark.json"),
    ),
    ("comonad-night-light", include_bytes!("../../../vendor/themes/comonad-night-light.json")),
    ("comonad-night-dark", include_bytes!("../../../vendor/themes/comonad-night-dark.json")),
];

/// The one giallo registry: its built-in grammars and themes, plus the two
/// bundled themes and every theme the user installed.
pub(crate) fn registry() -> &'static RwLock<giallo::Registry> {
    static REGISTRY: OnceLock<RwLock<giallo::Registry>> = OnceLock::new();
    REGISTRY.get_or_init(|| {
        // giallo warns while it links grammars whose optional sibling
        // grammars shiki does not ship; those grammars still highlight, so
        // the warnings are noise in every test and log. They happen only
        // here, while the registry loads.
        let level = log::max_level();
        log::set_max_level(log::LevelFilter::Error);
        let mut registry = giallo::Registry::builtin().expect("giallo's builtin registry");
        log::set_max_level(level);
        registry
            .add_theme_from_bytes(include_bytes!("../../../vendor/themes/vscode-dark-plus.json"))
            .expect("the vendored VS Code Dark+ theme");
        registry
            .add_theme_from_bytes(include_bytes!("../../../vendor/themes/vscode-light-plus.json"))
            .expect("the vendored VS Code Light+ theme");
        for (name, bytes) in COMONAD_THEMES {
            registry
                .add_theme_from_bytes(bytes)
                .unwrap_or_else(|e| panic!("the bundled {name} theme: {e}"));
        }
        RwLock::new(registry)
    })
}

/// One color a theme wrote, for the app's own mapping to its UI tokens.
#[derive(Clone, Debug, JsObject)]
pub struct ThemeColor {
    /// The theme's key (`editor.background`, `sideBar.background`, `text`).
    pub key: String,
    /// Its color as the theme wrote it (`#rrggbb` or `#rrggbbaa`).
    pub value: String,
}

/// A theme file that loaded: what it is and the giallo names it registered.
#[derive(Clone, Debug, JsObject)]
pub struct LoadedTheme {
    /// `vscode` or `zed`.
    pub kind: String,
    /// The theme's own name, or its file's when it has none.
    pub name: String,
    /// The theme's appearance as it says it (`dark` when it does not say).
    pub appearance: String,
    /// The registered giallo theme for the light appearance (empty when the
    /// file has neither a light variant nor a single appearance to use).
    pub light_name: String,
    /// The registered giallo theme for the dark appearance.
    pub dark_name: String,
    /// The light appearance's raw UI colors, sorted by key.
    pub light_colors: Vec<ThemeColor>,
    /// The dark appearance's raw UI colors, sorted by key.
    pub dark_colors: Vec<ThemeColor>,
}

/// The theme-file module: reading either format and registering it with giallo.
#[module]
pub struct Themes;

#[module]
impl Themes {
    /// Reads and registers the theme at `path`. Rejects with why the file is
    /// not a usable theme; the file is never modified.
    pub fn load(path: String) -> Later<LoadedTheme> {
        Later::new(async move {
            blocking(move || load(&path))
                .await
                .map_err(|e| e.to_string())?
        })
    }

    /// Opens `path` in the system's file browser, creating it when it does
    /// not exist yet. The system's opener is started without waiting for it.
    pub fn open_folder(path: String) -> Result<(), String> {
        open_folder(&path)
    }
}

/// Reads and registers the theme at `path`, for tests and `Themes.load`.
pub(crate) fn load(path: &str) -> Result<LoadedTheme, String> {
    let file = Path::new(path);
    let raw = read_theme(file, 0, &mut HashSet::new())?;
    if raw.get("themes").and_then(Value::as_array).is_some() {
        load_zed(file, raw)
    } else {
        load_vscode(file, raw)
    }
}

// ===========================================================================
// VS Code themes: JSONC, include, and giallo's own format
// ===========================================================================

fn load_vscode(file: &Path, raw: Value) -> Result<LoadedTheme, String> {
    let name = raw
        .get("name")
        .and_then(Value::as_str)
        .filter(|name| !name.trim().is_empty())
        .map(str::to_owned)
        .unwrap_or_else(|| file_stem(file));
    let appearance = raw
        .get("type")
        .and_then(Value::as_str)
        .unwrap_or("dark")
        .to_owned();
    let colors = raw
        .get("colors")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    if !colors.contains_key("editor.foreground") && !colors.contains_key("foreground") {
        return Err(format!("{name}: no editor foreground color"));
    }
    if !colors.contains_key("editor.background") && !colors.contains_key("background") {
        return Err(format!("{name}: no editor background color"));
    }
    if raw.get("tokenColors").is_some_and(|rules| !rules.is_array()) {
        return Err(format!("{name}: tokenColors is not a list"));
    }
    let registered = imported_name(file, "vscode", "");
    let mut theme = raw;
    // A theme need not list token colors; giallo takes an empty list.
    if theme.get("tokenColors").is_none() {
        theme["tokenColors"] = Value::Array(Vec::new());
    }
    theme["name"] = Value::String(registered.clone());
    theme["type"] = Value::String(appearance.clone());
    register(&theme, file, &registered)?;
    let ui = theme_colors(&colors);
    Ok(LoadedTheme {
        kind: "vscode".to_owned(),
        name,
        appearance,
        light_name: registered.clone(),
        dark_name: registered,
        light_colors: ui.clone(),
        dark_colors: ui,
    })
}

/// A theme's `colors` object as sorted pairs.
fn theme_colors(colors: &Map<String, Value>) -> Vec<ThemeColor> {
    let mut out: Vec<ThemeColor> = colors
        .iter()
        .filter_map(|(key, value)| {
            value.as_str().map(|value| ThemeColor {
                key: key.clone(),
                value: value.to_owned(),
            })
        })
        .collect();
    out.sort_by(|a, b| a.key.cmp(&b.key));
    out
}

fn register(theme: &Value, file: &Path, name: &str) -> Result<(), String> {
    let bytes = serde_json::to_vec(theme).map_err(|e| e.to_string())?;
    let mut registry = registry()
        .write()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    registry
        .add_theme_from_bytes(&bytes)
        .map_err(|e| format!("{}: {name}: {e}", file.display()))
}

// ===========================================================================
// Zed themes: syntax captures to TextMate scopes
// ===========================================================================

/// Zed's syntax keys and the TextMate scopes each one colors. The order is
/// general to specific, so a narrower rule comes later; a key with no line
/// here colors nothing (the theme's text color applies instead). This table
/// is the one place that translates the two vocabularies.
pub(crate) const ZED_SCOPES: &[(&str, &[&str])] = &[
    ("comment", &["comment"]),
    ("comment.doc", &["comment.block.documentation", "comment.line.documentation"]),
    ("keyword", &["keyword"]),
    ("keyword.control", &["keyword.control"]),
    ("keyword.operator", &["keyword.operator"]),
    ("keyword.preproc", &["keyword.control.import", "keyword.other"]),
    ("function", &["entity.name.function", "support.function"]),
    ("function.method", &["entity.name.function.member", "meta.function-call"]),
    ("function.macro", &["entity.name.function.macro"]),
    ("type", &["entity.name.type", "support.type", "storage.type"]),
    ("type.builtin", &["support.type.builtin", "support.class.builtin"]),
    ("type.class", &["entity.name.class", "entity.name.type.class"]),
    ("type.enum", &["entity.name.type.enum"]),
    ("type.interface", &["entity.name.type.interface"]),
    ("type.parameter", &["variable.parameter"]),
    ("variable", &["variable"]),
    ("variable.builtin", &["variable.language"]),
    ("variable.parameter", &["variable.parameter"]),
    ("variable.special", &["variable.other"]),
    ("constant", &["constant"]),
    ("constant.builtin", &["constant.language", "support.constant"]),
    ("boolean", &["constant.language.boolean"]),
    ("number", &["constant.numeric"]),
    ("string", &["string"]),
    ("string.escape", &["constant.character.escape"]),
    ("string.regex", &["string.regexp"]),
    ("string.special", &["string.other", "string.regexp"]),
    ("operator", &["keyword.operator"]),
    ("punctuation", &["punctuation"]),
    ("punctuation.bracket", &["punctuation.definition", "meta.brace"]),
    ("punctuation.delimiter", &["punctuation.separator", "punctuation.terminator"]),
    ("punctuation.special", &["punctuation.definition"]),
    ("property", &["variable.other.property", "support.type.property-name"]),
    ("attribute", &["entity.other.attribute-name"]),
    ("tag", &["entity.name.tag"]),
    ("tag.attribute", &["entity.other.attribute-name"]),
    ("tag.delimiter", &["punctuation.definition.tag"]),
    ("namespace", &["entity.name.namespace"]),
    ("module", &["entity.name.namespace"]),
    ("constructor", &["entity.name.function.constructor", "entity.name.type"]),
    ("label", &["entity.name.label"]),
    ("title", &["markup.heading", "entity.name.section"]),
    ("emphasis", &["markup.italic"]),
    ("emphasis.strong", &["markup.bold"]),
    ("link_text", &["string.other.link.title", "markup.link"]),
    ("link_uri", &["markup.underline.link", "string.other.link"]),
    ("text.literal", &["markup.raw", "markup.inline.raw"]),
];

/// A Zed color: a string, or an object with `color` and font settings.
fn zed_style(value: &Value) -> Option<(String, String)> {
    if let Some(color) = value.as_str() {
        return Some((color.to_owned(), String::new()));
    }
    let color = value.get("color")?.as_str()?.to_owned();
    let mut styles = Vec::new();
    match value.get("font_style").and_then(Value::as_str) {
        Some(style) if style.contains("italic") || style.contains("oblique") => styles.push("italic"),
        Some(style) if style.contains("underline") => styles.push("underline"),
        Some(style) if style.contains("strikethrough") => styles.push("strikethrough"),
        _ => {}
    }
    let weight = value.get("font_weight").and_then(Value::as_u64).unwrap_or(400);
    if weight >= 600 {
        styles.push("bold");
    }
    Some((color, styles.join(" ")))
}

/// A Zed variant's `style` object.
fn load_zed(file: &Path, raw: Value) -> Result<LoadedTheme, String> {
    let variants = raw
        .get("themes")
        .and_then(Value::as_array)
        .ok_or_else(|| format!("{}: themes is not a list", file.display()))?;
    if variants.is_empty() {
        return Err(format!("{}: no themes in the file", file.display()));
    }
    let mut light: Option<(String, Vec<ThemeColor>)> = None;
    let mut dark: Option<(String, Vec<ThemeColor>)> = None;
    for variant in variants {
        let appearance = variant.get("appearance").and_then(Value::as_str).unwrap_or("dark");
        let style = variant
            .get("style")
            .and_then(Value::as_object)
            .ok_or_else(|| format!("{}: a theme has no style", file.display()))?;
        let name = imported_name(file, "zed", appearance);
        let ui = style_colors(style);
        match appearance {
            "light" if light.is_none() => light = Some((name, ui)),
            "dark" if dark.is_none() => dark = Some((name, ui)),
            _ => {}
        }
    }
    let (light_name, light_colors) = match &light {
        Some((name, colors)) => (name.clone(), colors.clone()),
        None => dark.as_ref().map(|(name, colors)| (name.clone(), colors.clone())).unwrap_or_default(),
    };
    let (dark_name, dark_colors) = match &dark {
        Some((name, colors)) => (name.clone(), colors.clone()),
        None => light.as_ref().map(|(name, colors)| (name.clone(), colors.clone())).unwrap_or_default(),
    };
    if light_name.is_empty() && dark_name.is_empty() {
        return Err(format!("{}: no dark or light theme", file.display()));
    }
    // Register the generated TextMate themes giallo will read.
    for variant in variants {
        let appearance = variant.get("appearance").and_then(Value::as_str).unwrap_or("dark");
        let Some(style) = variant.get("style").and_then(Value::as_object) else {
            continue;
        };
        let name = imported_name(file, "zed", appearance);
        let theme = zed_theme(name.clone(), appearance, style);
        register(&theme, file, &name)?;
    }
    let appearance = if dark.is_some() { "dark" } else { "light" }.to_owned();
    let name = raw
        .get("name")
        .and_then(Value::as_str)
        .filter(|name| !name.trim().is_empty())
        .map(str::to_owned)
        .unwrap_or_else(|| file_stem(file));
    Ok(LoadedTheme {
        kind: "zed".to_owned(),
        name,
        appearance,
        light_name,
        dark_name,
        light_colors,
        dark_colors,
    })
}

/// A Zed `style` object's UI colors (its string values), sorted by key.
fn style_colors(style: &Map<String, Value>) -> Vec<ThemeColor> {
    let mut out: Vec<ThemeColor> = style
        .iter()
        .filter_map(|(key, value)| {
            value.as_str().map(|value| ThemeColor {
                key: key.clone(),
                value: value.to_owned(),
            })
        })
        .collect();
    out.sort_by(|a, b| a.key.cmp(&b.key));
    out
}

/// A Zed theme variant as a VS Code theme giallo reads.
pub(crate) fn zed_theme(name: String, appearance: &str, style: &Map<String, Value>) -> Value {
    let syntax = style.get("syntax").and_then(Value::as_object);
    let text = syntax
        .and_then(|syntax| syntax.get("text"))
        .and_then(zed_style)
        .map(|(color, _)| color)
        .or_else(|| style.get("editor.foreground").and_then(Value::as_str).map(str::to_owned))
        .or_else(|| style.get("text").and_then(Value::as_str).map(str::to_owned))
        .unwrap_or_else(|| if appearance == "dark" { "#ffffff".into() } else { "#000000".into() });
    let background = style
        .get("editor.background")
        .and_then(Value::as_str)
        .or_else(|| style.get("background").and_then(Value::as_str))
        .or_else(|| {
            syntax
                .and_then(|syntax| syntax.get("text"))
                .and_then(|text| text.get("background"))
                .and_then(Value::as_str)
        })
        .unwrap_or(if appearance == "dark" { "#000000" } else { "#ffffff" })
        .to_owned();
    let mut rules = Vec::new();
    if let Some(syntax) = syntax {
        for (key, scopes) in ZED_SCOPES {
            let Some((color, font_style)) = syntax.get(*key).and_then(zed_style) else {
                continue;
            };
            let mut settings = Map::new();
            settings.insert("foreground".into(), Value::String(color));
            if !font_style.is_empty() {
                settings.insert("fontStyle".into(), Value::String(font_style));
            }
            rules.push(json!({ "scope": scopes, "settings": settings }));
        }
    }
    json!({
        "name": name,
        "type": appearance,
        "colors": {
            "foreground": text,
            "background": background,
            "editor.foreground": text,
            "editor.background": background,
        },
        "tokenColors": rules,
    })
}

// ===========================================================================
// Reading JSONC themes and their includes
// ===========================================================================

const MAX_INCLUDE_DEPTH: usize = 8;

/// Reads a theme file as JSONC and resolves its `include`, with the included
/// theme first and the including theme's own keys over it.
fn read_theme(file: &Path, depth: usize, seen: &mut HashSet<PathBuf>) -> Result<Value, String> {
    let path = std::fs::canonicalize(file)
        .map_err(|e| format!("{}: {e}", file.display()))?;
    if !seen.insert(path.clone()) {
        return Err(format!("{}: include cycle", file.display()));
    }
    if depth > MAX_INCLUDE_DEPTH {
        return Err(format!("{}: includes are nested too deeply", file.display()));
    }
    let text = std::fs::read_to_string(&path).map_err(|e| format!("{}: {e}", file.display()))?;
    let mut value: Value = serde_json::from_str(&strip_jsonc(&text))
        .map_err(|e| format!("{}: {e}", file.display()))?;
    if !value.is_object() {
        return Err(format!("{}: a theme must be a JSON object", file.display()));
    }
    let include = value
        .get("include")
        .and_then(Value::as_str)
        .map(str::to_owned);
    if let Some(include) = include {
        let base_path = path
            .parent()
            .unwrap_or_else(|| Path::new("."))
            .join(&include);
        let base = read_theme(&base_path, depth + 1, seen).map_err(|e| {
            format!("{}: include {include}: {e}", file.display())
        })?;
        value = merge_theme(base, value);
    }
    seen.remove(&path);
    value.as_object_mut().map(|object| object.remove("include"));
    Ok(value)
}

/// `base` under `child`: objects merge, token color lists append (the
/// child's later, so its rules win), everything else the child replaces.
fn merge_theme(base: Value, child: Value) -> Value {
    let Value::Object(mut base) = base else {
        return child;
    };
    let Value::Object(child) = child else {
        return child;
    };
    for (key, value) in child {
        match (key.as_str(), base.get_mut(&key)) {
            ("tokenColors", Some(Value::Array(rules))) => {
                if let Value::Array(more) = value {
                    rules.extend(more);
                }
            }
            ("colors", Some(Value::Object(colors))) => {
                if let Value::Object(more) = value {
                    for (name, color) in more {
                        colors.insert(name, color);
                    }
                }
            }
            _ => {
                base.insert(key, value);
            }
        }
    }
    Value::Object(base)
}

/// JSONC: JSON with `//` and `/* */` comments and trailing commas.
pub(crate) fn strip_jsonc(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    let mut in_string = false;
    let mut escaped = false;
    while let Some(c) = chars.next() {
        if in_string {
            out.push(c);
            if escaped {
                escaped = false;
            } else if c == '\\' {
                escaped = true;
            } else if c == '"' {
                in_string = false;
            }
            continue;
        }
        if c == '"' {
            in_string = true;
            out.push(c);
            continue;
        }
        if c == '/' && chars.peek() == Some(&'/') {
            for next in chars.by_ref() {
                if next == '\n' {
                    out.push('\n');
                    break;
                }
            }
            continue;
        }
        if c == '/' && chars.peek() == Some(&'*') {
            chars.next();
            let mut last = '\0';
            for next in chars.by_ref() {
                if last == '*' && next == '/' {
                    break;
                }
                last = next;
            }
            out.push(' ');
            continue;
        }
        out.push(c);
    }
    // A comma before a closing brace or bracket is not JSON.
    let chars: Vec<char> = out.chars().collect();
    let mut cleaned = String::with_capacity(out.len());
    let mut in_string = false;
    let mut escaped = false;
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if in_string {
            cleaned.push(c);
            if escaped {
                escaped = false;
            } else if c == '\\' {
                escaped = true;
            } else if c == '"' {
                in_string = false;
            }
            i += 1;
            continue;
        }
        if c == '"' {
            in_string = true;
            cleaned.push(c);
            i += 1;
            continue;
        }
        if c == ',' {
            let mut next = i + 1;
            while next < chars.len() && chars[next].is_whitespace() {
                next += 1;
            }
            if next < chars.len() && (chars[next] == '}' || chars[next] == ']') {
                i += 1;
                continue;
            }
        }
        cleaned.push(c);
        i += 1;
    }
    cleaned
}

fn file_stem(file: &Path) -> String {
    file.file_stem()
        .map(|stem| stem.to_string_lossy().into_owned())
        .unwrap_or_else(|| "Theme".to_owned())
}

/// A unique giallo name for an imported theme: its file's stem, the format
/// and appearance, and a hash of its path. giallo looks names up in lower
/// case.
fn imported_name(file: &Path, kind: &str, appearance: &str) -> String {
    use std::hash::{Hash, Hasher};
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    file.to_string_lossy().hash(&mut hasher);
    let stem: String = file_stem(file)
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c.to_ascii_lowercase() } else { '-' })
        .collect();
    let appearance = if appearance.is_empty() { "single" } else { appearance };
    format!("comonad-imported-{stem}-{kind}-{appearance}-{:016x}", hasher.finish())
}

fn open_folder(path: &str) -> Result<(), String> {
    std::fs::create_dir_all(path).map_err(|e| format!("{path}: {e}"))?;
    let mut command = if cfg!(target_os = "macos") {
        let mut command = std::process::Command::new("open");
        command.arg(path);
        command
    } else if cfg!(target_os = "windows") {
        let mut command = std::process::Command::new("explorer");
        command.arg(path);
        command
    } else {
        let mut command = std::process::Command::new("xdg-open");
        command.arg(path);
        command
    };
    command
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("cannot open {path}: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("comonad-themes-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn jsonc_drops_comments_and_trailing_commas_but_keeps_strings() {
        let text = r##"{
            // a comment
            "url": "https://example.com/*not a comment*/",
            "colors": { "editor.background": "#fff", /* here */ },
        }"##;
        let value: Value = serde_json::from_str(&strip_jsonc(text)).unwrap();
        assert_eq!(value["url"], "https://example.com/*not a comment*/");
        assert_eq!(value["colors"]["editor.background"], "#fff");
    }

    #[test]
    fn vs_code_theme_include_is_resolved() {
        let dir = temp("include");
        std::fs::write(
            dir.join("base.json"),
            r##"{ "name": "Base", "type": "dark",
                "colors": { "editor.background": "#101010", "editor.foreground": "#eeeeee" },
                "tokenColors": [{ "scope": "keyword", "settings": { "foreground": "#111111" } }] }"##,
        )
        .unwrap();
        std::fs::write(
            dir.join("child.json"),
            r##"{ // JSONC
                "name": "Child", "include": "./base.json",
                "colors": { "editor.background": "#202020", },
                "tokenColors": [{ "scope": "string", "settings": { "foreground": "#222222" } }],
            }"##,
        )
        .unwrap();
        let loaded = load(dir.join("child.json").to_str().unwrap()).unwrap();
        assert_eq!(loaded.kind, "vscode");
        assert_eq!(loaded.name, "Child");
        assert!(loaded.light_colors.iter().any(|c| c.key == "editor.background" && c.value == "#202020"));
        let registry = registry().read().unwrap();
        assert!(registry.contains_theme(&loaded.light_name));
        drop(registry);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn zed_capture_colors_become_textmate_rules() {
        let style = json!({
            "background": "#101010",
            "text": "#eeeeee",
            "editor.foreground": "#eeeeee",
            "editor.background": "#101010",
            "syntax": {
                "keyword": { "color": "#ff0000", "font_style": "italic" },
                "string": "#00ff00",
                "title": { "color": "#0000ff", "font_weight": 700 },
                "unknown.capture": "#123456"
            }
        });
        let theme = zed_theme("test".into(), "dark", style.as_object().unwrap());
        let rules = theme["tokenColors"].as_array().unwrap();
        let keyword = rules
            .iter()
            .find(|rule| rule["scope"].as_array().is_some_and(|scopes| scopes.contains(&json!("keyword"))))
            .unwrap();
        assert_eq!(keyword["settings"]["foreground"], "#ff0000");
        assert_eq!(keyword["settings"]["fontStyle"], "italic");
        let string = rules
            .iter()
            .find(|rule| rule["scope"].as_array().is_some_and(|scopes| scopes.contains(&json!("string"))))
            .unwrap();
        assert_eq!(string["settings"]["foreground"], "#00ff00");
        // A heading maps to TextMate's markup scopes and a weight to bold.
        let title = rules
            .iter()
            .find(|rule| rule["scope"].as_array().is_some_and(|scopes| scopes.contains(&json!("markup.heading"))))
            .unwrap();
        assert_eq!(title["settings"]["fontStyle"], "bold");
        // A key with no TextMate equivalent is left out.
        assert!(!rules.iter().any(|rule| rule["settings"]["foreground"] == "#123456"));
        assert_eq!(theme["colors"]["editor.background"], "#101010");
        assert_eq!(theme["colors"]["editor.foreground"], "#eeeeee");
    }

    #[test]
    fn every_zed_mapping_names_at_least_one_scope() {
        for (key, scopes) in ZED_SCOPES {
            assert!(!key.is_empty());
            assert!(!scopes.is_empty(), "{key}");
        }
    }

    #[test]
    fn the_bundled_comonad_themes_register() {
        let registry = registry().read().unwrap();
        for (name, _) in COMONAD_THEMES {
            assert!(registry.contains_theme(name), "{name}");
        }
    }

    #[test]
    fn an_invalid_theme_says_why() {
        let dir = temp("invalid");
        std::fs::write(dir.join("bad.json"), "{ nope").unwrap();
        let error = load(dir.join("bad.json").to_str().unwrap()).unwrap_err();
        assert!(error.contains("bad.json"));
        let _ = std::fs::remove_dir_all(dir);
    }
}
