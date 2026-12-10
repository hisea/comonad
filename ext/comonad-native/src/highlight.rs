//! The highlighting spike (`docs/highlight-spike.md`): giallo for VS Code
//! TextMate grammars and themes, arborium for tree-sitter captures and Zed
//! themes. Both run here, off the engine thread, and hand TSX line-local
//! style runs that it turns into `EditorDecoration`s.
//!
//! A session parses one text and keeps all its runs. Opening a file parses
//! once (`begin`); scrolling asks for the runs of the visible lines only
//! (`slice`), so a 26,000-line file never crosses the JS boundary whole.
//! An edit begins a new parse for the same session.

use std::{
    collections::{HashMap, VecDeque},
    sync::{Arc, Mutex, OnceLock},
    time::Instant,
};

use nsh_core::prelude::*;

/// A token's style, both appearances at once so a switch needs no parse.
#[derive(Clone, Debug, JsObject)]
pub struct HighlightStyle {
    /// Its foreground in the light theme (`#rrggbb` or `#rrggbbaa`).
    pub light: String,
    /// Its foreground in the dark theme.
    pub dark: String,
    /// Its font weight is bold.
    pub bold: bool,
    /// Its font style is italic.
    pub italic: bool,
    /// It is underlined.
    pub underline: bool,
    /// It is struck through.
    pub strikethrough: bool,
}

/// One piece of a line in one style: UTF-16 columns from 0, `end` exclusive.
#[derive(Clone, Copy, Debug, JsObject)]
pub struct HighlightRun {
    /// The line, from 0.
    pub line: u32,
    /// The first UTF-16 code unit.
    pub start: u32,
    /// The end, not included.
    pub end: u32,
    /// The index of its style in `BeginResult::styles`.
    pub style: u32,
}

/// What `begin` gives: the parsed text's details, and the styles its runs use.
#[derive(Clone, Debug, JsObject)]
pub struct BeginResult {
    /// The grammar used (`plain` when none matched).
    pub language: String,
    /// How many lines the text has.
    pub lines: u32,
    /// How long parsing took, in milliseconds.
    pub parse_ms: f64,
    /// The theme's text color, light.
    pub foreground_light: String,
    /// The theme's text color, dark.
    pub foreground_dark: String,
    /// The theme's background, light.
    pub background_light: String,
    /// The theme's background, dark.
    pub background_dark: String,
    /// The styles its runs name.
    pub styles: Vec<HighlightStyle>,
    /// How many runs the whole text has.
    pub run_count: u32,
    /// The text was too large for the experimental highlighter, so nothing
    /// was parsed or kept.
    pub skipped: bool,
}

/// A slice of the visible runs.
#[derive(Clone, Debug, JsObject)]
pub struct SliceResult {
    /// The runs in `startLine..=endLine`, in line and column order.
    pub runs: Vec<HighlightRun>,
}

/// The highlighter the spike adds to TSX.
#[module]
pub struct Highlight;

#[module]
impl Highlight {
    /// Parses `text` for `engine` (`giallo` or `arborium`) as `path`'s
    /// language and keeps the result under `session`, replacing an earlier
    /// parse of the same session. Resolves when parsing is done.
    pub fn begin(session: String, engine: String, path: String, text: String) -> Later<BeginResult> {
        Later::new(async move {
            blocking(move || begin(&session, &engine, &path, &text))
                .await
                .map_err(|e| e.to_string())?
        })
    }

    /// The runs of lines `start_line` to `end_line` (both from 0, both
    /// included) of a session `begin` parsed. A range past the text is cut
    /// to it.
    pub fn slice(session: String, start_line: u32, end_line: u32) -> Later<SliceResult> {
        Later::new(async move { Ok::<_, String>(slice(&session, start_line, end_line)) })
    }

    /// Forgets a session and its runs. Nothing happens for an unknown one.
    pub fn finish(session: String) {
        let mut sessions = sessions().lock().unwrap_or_else(|e| e.into_inner());
        sessions.retain(|(id, _)| *id != session);
    }
}

/// A session's parsed text: its styles and all its runs.
struct Session {
    runs: Vec<HighlightRun>,
    /// It has handed out a slice. An unsliced session is still being awaited
    /// by its caller (a Markdown fence between `begin` and `slice`), so it is
    /// never evicted.
    sliced: bool,
}

/// The most UTF-8 bytes `begin` parses. The TSX side only has UTF-16 code
/// units, which can undercount a non-ASCII text's bytes by almost 3x; this is
/// the exact check, before any grammar is loaded or runs are kept.
const MAX_HIGHLIGHT_BYTES: usize = 4 * 1024 * 1024;

/// How many parsed sessions are kept at once. The oldest is dropped when a new
/// one arrives; callers keep this small by finishing sessions they no longer
/// need (the code view while a file is open, a Markdown fence right after its
/// runs are copied).
const SESSIONS: usize = 64;

fn sessions() -> &'static Mutex<VecDeque<(String, Session)>> {
    static SESSIONS: OnceLock<Mutex<VecDeque<(String, Session)>>> = OnceLock::new();
    SESSIONS.get_or_init(|| Mutex::new(VecDeque::new()))
}

fn begin(session: &str, engine: &str, path: &str, text: &str) -> Result<BeginResult, String> {
    let started = Instant::now();
    if text.len() > MAX_HIGHLIGHT_BYTES {
        let mut all = sessions().lock().unwrap_or_else(|e| e.into_inner());
        all.retain(|(id, _)| id != session);
        return Ok(BeginResult {
            language: "plain".to_owned(),
            lines: 0,
            parse_ms: started.elapsed().as_secs_f64() * 1000.0,
            foreground_light: String::new(),
            foreground_dark: String::new(),
            background_light: String::new(),
            background_dark: String::new(),
            styles: Vec::new(),
            run_count: 0,
            skipped: true,
        });
    }
    let family = language_family(path);
    let (info, runs) = match engine {
        "giallo" => giallo_highlight(&family, text)?,
        "arborium" => arborium_highlight(&family, text)?,
        other => return Err(format!("unknown highlighter {other:?}")),
    };
    let info = BeginResult {
        parse_ms: started.elapsed().as_secs_f64() * 1000.0,
        ..info
    };
    let mut all = sessions().lock().unwrap_or_else(|e| e.into_inner());
    all.retain(|(id, _)| id != session);
    all.push_front((session.to_owned(), Session { runs, sliced: false }));
    // The oldest session that has already given its caller its runs. A newer
    // unsliced session may briefly take the store over the cap while its
    // caller awaits `slice`; Markdown fences finish right after that call.
    while all.len() > SESSIONS {
        let Some(oldest) = all.iter().rposition(|(_, session)| session.sliced) else {
            break;
        };
        all.remove(oldest);
    }
    Ok(info)
}

fn slice(session: &str, start_line: u32, end_line: u32) -> SliceResult {
    let mut all = sessions().lock().unwrap_or_else(|e| e.into_inner());
    let Some((_, session)) = all.iter_mut().find(|(id, _)| id == session) else {
        return SliceResult { runs: Vec::new() };
    };
    session.sliced = true;
    let from = session.runs.partition_point(|r| r.line < start_line);
    let to = session.runs.partition_point(|r| r.line <= end_line);
    SliceResult {
        runs: session.runs[from..to].to_vec(),
    }
}

/// A style run before it is interned.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
struct StyleSpec {
    light: String,
    dark: String,
    bold: bool,
    italic: bool,
    underline: bool,
    strikethrough: bool,
}

/// One capture's run, before interning its style.
struct RawRun {
    line: u32,
    start: u32,
    end: u32,
    style: StyleSpec,
}

/// Interns styles in the order met, so runs carry an index.
#[derive(Default)]
struct Styles {
    list: Vec<HighlightStyle>,
    by_key: HashMap<StyleSpec, u32>,
}

impl Styles {
    fn intern(&mut self, spec: StyleSpec) -> u32 {
        if let Some(&id) = self.by_key.get(&spec) {
            return id;
        }
        let id = self.list.len() as u32;
        self.list.push(HighlightStyle {
            light: spec.light.clone(),
            dark: spec.dark.clone(),
            bold: spec.bold,
            italic: spec.italic,
            underline: spec.underline,
            strikethrough: spec.strikethrough,
        });
        self.by_key.insert(spec, id);
        id
    }
}

/// Converts raw runs, interning styles and dropping empty or default-colored
/// ones.
fn finish_runs(raw: Vec<RawRun>, default: &StyleSpec) -> (Vec<HighlightStyle>, Vec<HighlightRun>) {
    let mut styles = Styles::default();
    let mut runs = Vec::with_capacity(raw.len());
    for r in raw {
        if r.start >= r.end || r.style == *default {
            continue;
        }
        let style = styles.intern(r.style);
        runs.push(HighlightRun {
            line: r.line,
            start: r.start,
            end: r.end,
            style,
        });
    }
    (styles.list, runs)
}

// ===========================================================================
// giallo: TextMate grammars and VS Code themes
// ===========================================================================

const VSCODE_DARK: &str = "comonad-vscode-dark-plus";
const VSCODE_LIGHT: &str = "comonad-vscode-light-plus";

fn giallo_registry() -> &'static giallo::Registry {
    static REGISTRY: OnceLock<giallo::Registry> = OnceLock::new();
    REGISTRY.get_or_init(|| {
        let mut registry = giallo::Registry::builtin().expect("giallo's builtin registry");
        registry
            .add_theme_from_bytes(include_bytes!("../../../vendor/themes/vscode-dark-plus.json"))
            .expect("the vendored VS Code Dark+ theme");
        registry
            .add_theme_from_bytes(include_bytes!("../../../vendor/themes/vscode-light-plus.json"))
            .expect("the vendored VS Code Light+ theme");
        registry.link_grammars();
        registry
    })
}

fn giallo_highlight(family: &str, text: &str) -> Result<(BeginResult, Vec<HighlightRun>), String> {
    use giallo::{FontStyle, HighlightOptions, ThemeVariant};

    let registry = giallo_registry();
    let language = match family {
        "shell" => "shellscript",
        "text" => "plain",
        other => other,
    };
    let language = if registry.contains_grammar(language) {
        language
    } else {
        "plain"
    };
    let options = HighlightOptions::new(
        language,
        ThemeVariant::Dual {
            light: VSCODE_LIGHT,
            dark: VSCODE_DARK,
        },
    );
    let highlighted = registry.highlight(text, &options).map_err(|e| e.to_string())?;
    let (light_theme, dark_theme) = match &highlighted.theme {
        ThemeVariant::Dual { light, dark } => (*light, *dark),
        ThemeVariant::Single(_) => unreachable!("a dual theme was asked for"),
    };
    let default = StyleSpec {
        light: light_theme.default_style.foreground.as_hex(),
        dark: dark_theme.default_style.foreground.as_hex(),
        bold: false,
        italic: false,
        underline: false,
        strikethrough: false,
    };
    let mut raw = Vec::new();
    for (line, tokens) in highlighted.tokens.iter().enumerate() {
        let mut column = 0u32;
        for token in tokens {
            let units = token.text.encode_utf16().count() as u32;
            let start = column;
            column += units;
            let (light, dark) = match &token.style {
                ThemeVariant::Dual { light, dark } => (light, dark),
                ThemeVariant::Single(_) => unreachable!("a dual theme was asked for"),
            };
            let font = light.font_style;
            let dark_font = dark.font_style;
            raw.push(RawRun {
                line: line as u32,
                start,
                end: column,
                style: StyleSpec {
                    light: light.foreground.as_hex(),
                    dark: dark.foreground.as_hex(),
                    bold: font.contains(FontStyle::BOLD) || dark_font.contains(FontStyle::BOLD),
                    italic: font.contains(FontStyle::ITALIC) || dark_font.contains(FontStyle::ITALIC),
                    underline: font.contains(FontStyle::UNDERLINE)
                        || dark_font.contains(FontStyle::UNDERLINE),
                    strikethrough: font.contains(FontStyle::STRIKETHROUGH)
                        || dark_font.contains(FontStyle::STRIKETHROUGH),
                },
            });
        }
    }
    let (styles, runs) = finish_runs(raw, &default);
    let info = BeginResult {
        language: language.to_owned(),
        lines: text.split('\n').count() as u32,
        parse_ms: 0.0,
        foreground_light: default.light,
        foreground_dark: default.dark,
        background_light: light_theme.default_style.background.as_hex(),
        background_dark: dark_theme.default_style.background.as_hex(),
        run_count: runs.len() as u32,
        styles,
        skipped: false,
    };
    Ok((info, runs))
}

// ===========================================================================
// arborium: tree-sitter captures and Zed themes
// ===========================================================================

fn arborium_store() -> &'static Arc<arborium::GrammarStore> {
    static STORE: OnceLock<Arc<arborium::GrammarStore>> = OnceLock::new();
    STORE.get_or_init(|| Arc::new(arborium::GrammarStore::new()))
}

/// A Zed theme in the shape the spike needs: the syntax styles by capture
/// name, and its text and background colors.
struct ZedTheme {
    styles: HashMap<String, StyleSpec>,
    text: StyleSpec,
    background: String,
}

fn arborium_highlight(family: &str, text: &str) -> Result<(BeginResult, Vec<HighlightRun>), String> {
    let language = match family {
        "shell" => "bash",
        "text" => "",
        other => other,
    };
    let light = zed_theme(false)?;
    let dark = zed_theme(true)?;
    let default = StyleSpec {
        light: light.text.light.clone(),
        dark: dark.text.dark.clone(),
        bold: false,
        italic: false,
        underline: false,
        strikethrough: false,
    };
    let mut raw = Vec::new();
    if !language.is_empty() {
        let mut highlighter = arborium::Highlighter::with_store(arborium_store().clone());
        if let Ok(spans) = highlighter.highlight_spans(language, text) {
            let flat = flatten_spans(spans);
            let starts = line_starts(text);
            for (start, end, capture) in flat {
                let (light_style, dark_style) = (
                    light.style_for(&capture).unwrap_or(&light.text),
                    dark.style_for(&capture).unwrap_or(&dark.text),
                );
                let style = StyleSpec {
                    light: light_style.light.clone(),
                    dark: dark_style.dark.clone(),
                    bold: light_style.bold || dark_style.bold,
                    italic: light_style.italic || dark_style.italic,
                    underline: light_style.underline || dark_style.underline,
                    strikethrough: light_style.strikethrough || dark_style.strikethrough,
                };
                push_runs(text, &starts, start, end, &style, &mut raw);
            }
        }
    }
    let (styles, runs) = finish_runs(raw, &default);
    let info = BeginResult {
        language: language.to_owned(),
        lines: text.split('\n').count() as u32,
        parse_ms: 0.0,
        foreground_light: default.light,
        foreground_dark: default.dark,
        background_light: light.background.clone(),
        background_dark: dark.background.clone(),
        run_count: runs.len() as u32,
        styles,
        skipped: false,
    };
    Ok((info, runs))
}

fn zed_theme(dark: bool) -> Result<ZedTheme, String> {
    use serde_json::Value;

    let doc: Value = serde_json::from_str(include_str!("../../../vendor/themes/zed-one.json"))
        .map_err(|e| e.to_string())?;
    let themes = doc["themes"].as_array().ok_or("the Zed theme has no themes")?;
    let wanted = if dark { "dark" } else { "light" };
    let theme = themes
        .iter()
        .find(|t| t["appearance"].as_str() == Some(wanted))
        .ok_or_else(|| format!("the Zed theme has no {wanted} variant"))?;
    let style = &theme["style"];
    let syntax = style["syntax"].as_object().cloned().unwrap_or_default();
    let mut styles = HashMap::new();
    for (key, value) in &syntax {
        if let Some(style) = zed_style(value) {
            styles.insert(key.clone(), style);
        }
    }
    // Zed's editor foreground is the code's text color. Its `style.text` is
    // the UI's, and older themes only have that; `syntax.text` wins where a
    // theme gives it.
    let text = syntax
        .get("text")
        .and_then(zed_style)
        .or_else(|| style.get("editor.foreground").and_then(zed_style))
        .or_else(|| style.get("text").and_then(zed_style))
        .unwrap_or_else(|| StyleSpec {
            light: "#000000".into(),
            dark: "#ffffff".into(),
            bold: false,
            italic: false,
            underline: false,
            strikethrough: false,
        });
    let background = style["background"]
        .as_str()
        .or_else(|| style["editor.background"].as_str())
        .or_else(|| syntax.get("text").and_then(|s| s["background"].as_str()))
        .unwrap_or("#000000")
        .to_owned();
    Ok(ZedTheme {
        styles,
        text,
        background,
    })
}

fn zed_style(value: &serde_json::Value) -> Option<StyleSpec> {
    if let Some(color) = value.as_str() {
        return Some(StyleSpec {
            light: color.to_owned(),
            dark: color.to_owned(),
            bold: false,
            italic: false,
            underline: false,
            strikethrough: false,
        });
    }
    let color = value["color"].as_str()?.to_owned();
    let font_style = value["font_style"].as_str().unwrap_or("");
    let weight = value["font_weight"].as_u64().unwrap_or(400);
    Some(StyleSpec {
        light: color.clone(),
        dark: color,
        bold: weight >= 600,
        italic: font_style.contains("italic"),
        underline: font_style.contains("underline"),
        strikethrough: font_style.contains("strikethrough"),
    })
}

impl ZedTheme {
    /// The style of `capture`, trying the exact name, then its parents, then
    /// the Markdown aliases, then the theme's text.
    fn style_for(&self, capture: &str) -> Option<&StyleSpec> {
        if let Some(style) = self.styles.get(capture) {
            return Some(style);
        }
        let mut name = capture;
        while let Some((parent, _)) = name.rsplit_once('.') {
            name = parent;
            if let Some(style) = self.styles.get(name) {
                return Some(style);
            }
        }
        let alias = if capture.starts_with("markup.heading") || capture.starts_with("text.title") {
            "title"
        } else if capture == "markup.bold" || capture == "text.strong" {
            "emphasis.strong"
        } else if capture == "markup.italic" || capture == "text.emphasis" {
            "emphasis"
        } else if capture.starts_with("markup.link") || capture.starts_with("text.uri") {
            "link_uri"
        } else if capture == "markup.raw" || capture.starts_with("markup.raw.") {
            "text.literal"
        } else {
            return None;
        };
        self.styles.get(alias)
    }
}

/// A capture's non-overlapping byte range, after nesting is resolved
/// (innermost wins, as arborium's own renderer does).
fn flatten_spans(spans: Vec<arborium::advanced::Span>) -> Vec<(u32, u32, String)> {
    if spans.is_empty() {
        return Vec::new();
    }
    let mut spans = spans;
    spans.sort_by(|a, b| a.start.cmp(&b.start).then_with(|| b.end.cmp(&a.end)));
    let mut events: Vec<(u32, bool, usize)> = Vec::with_capacity(spans.len() * 2);
    for (i, span) in spans.iter().enumerate() {
        events.push((span.start, true, i));
        events.push((span.end, false, i));
    }
    // At one position, closes come before opens.
    events.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.cmp(&b.1)));
    let mut out = Vec::new();
    let mut last = 0u32;
    let mut stack: Vec<usize> = Vec::new();
    for (pos, starts, index) in events {
        if pos > last {
            if let Some(&top) = stack.last() {
                out.push((last, pos, spans[top].capture.clone()));
            }
            last = pos;
        }
        if starts {
            stack.push(index);
        } else if let Some(at) = stack.iter().rposition(|&i| i == index) {
            stack.remove(at);
        }
    }
    out
}

fn line_starts(text: &str) -> Vec<usize> {
    let mut starts = vec![0];
    for (i, b) in text.bytes().enumerate() {
        if b == b'\n' {
            starts.push(i + 1);
        }
    }
    starts
}

/// Adds the part of `start..end` on each line it covers, with UTF-16 columns.
fn push_runs(
    text: &str,
    starts: &[usize],
    start: u32,
    end: u32,
    style: &StyleSpec,
    out: &mut Vec<RawRun>,
) {
    let mut pos = start as usize;
    let end = end as usize;
    while pos < end && pos <= text.len() {
        let line = starts.partition_point(|&s| s <= pos).saturating_sub(1);
        let line_start = starts[line];
        let line_end = starts
            .get(line + 1)
            .map(|&next| next.saturating_sub(1))
            .unwrap_or(text.len())
            .min(end)
            .max(pos);
        if line_end > pos {
            let start_col = text[line_start..pos].encode_utf16().count() as u32;
            let end_col = text[line_start..line_end].encode_utf16().count() as u32;
            out.push(RawRun {
                line: line as u32,
                start: start_col,
                end: end_col,
                style: style.clone(),
            });
        }
        if line_end >= end {
            break;
        }
        pos = (line_end + 1).min(end);
    }
}

// ===========================================================================
// Language names
// ===========================================================================

/// The language of `path` by its name or extension, in the vocabulary both
/// highlighters share; `text` when it is not one the spike knows.
fn language_family(path: &str) -> String {
    let name = path.rsplit(['/', '\\']).next().unwrap_or(path).to_ascii_lowercase();
    let ext = if let Some(dot) = name.rfind('.') {
        &name[dot + 1..]
    } else {
        name.as_str()
    };
    // Extensions, and the names a Markdown fence can give (a fence's
    // language becomes the path's extension in `HighlightedCodeBlock`).
    let family = match ext {
        "tsx" => "tsx",
        "ts" | "mts" | "cts" | "typescript" => "typescript",
        "js" | "jsx" | "mjs" | "cjs" | "javascript" => "javascript",
        "rs" | "rust" => "rust",
        "py" | "pyi" | "python" => "python",
        "go" => "go",
        "json" | "jsonc" => "json",
        "yaml" | "yml" => "yaml",
        "md" | "markdown" | "mdx" => "markdown",
        "sh" | "bash" | "zsh" | "shell" | "shellscript" => "shell",
        "toml" => "toml",
        "css" => "css",
        "html" | "htm" => "html",
        "c" | "h" => "c",
        "cc" | "cpp" | "cxx" | "hpp" => "cpp",
        "java" => "java",
        "rb" | "ruby" => "ruby",
        "php" => "php",
        "swift" => "swift",
        "kt" | "kts" | "kotlin" => "kotlin",
        "lua" => "lua",
        "sql" => "sql",
        "dockerfile" | "containerfile" => "dockerfile",
        "makefile" | "make" => "make",
        _ => "text",
    };
    family.to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Session tests share the process-wide map; other tests must not clear it
    /// while one of them is checking what `begin` kept.
    static SESSION_TEST: Mutex<()> = Mutex::new(());

    #[test]
    fn families_follow_extensions() {
        assert_eq!(language_family("/a/b/main.tsx"), "tsx");
        assert_eq!(language_family("x.rs"), "rust");
        assert_eq!(language_family("x.yml"), "yaml");
        assert_eq!(language_family("script.sh"), "shell");
        assert_eq!(language_family("README"), "text");
    }

    #[test]
    fn giallo_parses_rust_with_vscode_colors() {
        let (info, runs) = giallo_highlight("rust", "fn main() {\n    // hi\n}\n").unwrap();
        assert_eq!(info.language, "rust");
        assert!(!runs.is_empty());
        assert!(runs.iter().all(|r| r.line <= 3));
    }

    #[test]
    fn arborium_parses_rust_with_zed_colors() {
        let (info, runs) = arborium_highlight("rust", "fn main() {\n    // hi\n}\n").unwrap();
        assert_eq!(info.language, "rust");
        assert!(!runs.is_empty());
        assert!(runs.iter().any(|r| r.line == 1));
    }

    /// `cargo test --release --lib bench_26k -- --ignored --nocapture`: the
    /// numbers `docs/highlight-spike.md` reports for a 26,000-line file.
    #[test]
    #[ignore]
    fn bench_26k() {
        let sample = include_str!("../../../fixtures/highlight/showcase.rs");
        let text = sample.repeat(1600);
        let only = std::env::var("HIGHLIGHT_ENGINE").ok();
        for engine in ["giallo", "arborium"]
            .into_iter()
            .filter(|e| only.as_deref().is_none_or(|o| o == *e))
        {
            sessions().lock().unwrap().clear();
            let before = rss_kb();
            let info = begin(&format!("bench-{engine}"), engine, "big.rs", &text).unwrap();
            let after = rss_kb();
            let edited = text.replace("pub retries: u32,", "pub retries: u64,");
            let again = begin(&format!("bench-{engine}"), engine, "big.rs", &edited).unwrap();
            println!(
                "{engine}: {} lines, {} runs, {} styles, first {:.1} ms, edit {:.1} ms, RSS {} -> {} KiB",
                info.lines,
                info.run_count,
                info.styles.len(),
                info.parse_ms,
                again.parse_ms,
                before.map(|k| k.to_string()).unwrap_or_else(|| "?".into()),
                after.map(|k| k.to_string()).unwrap_or_else(|| "?".into()),
            );
        }
        sessions().lock().unwrap().clear();
    }

    fn rss_kb() -> Option<u64> {
        let out = std::process::Command::new("ps")
            .args(["-o", "rss=", "-p", &std::process::id().to_string()])
            .output()
            .ok()?;
        String::from_utf8(out.stdout).ok()?.trim().parse().ok()
    }

    #[test]
    fn zed_default_text_uses_editor_foreground() {
        let dark = zed_theme(true).unwrap();
        let light = zed_theme(false).unwrap();
        assert_eq!(dark.text.dark, "#acb2beff");
        assert_eq!(light.text.light, "#242529ff");
        let (info, _) = arborium_highlight("rust", "struct S;\n").unwrap();
        assert_eq!(info.foreground_dark, "#acb2beff");
        assert_eq!(info.foreground_light, "#242529ff");
    }

    #[test]
    fn sessions_are_bounded_and_keep_the_newest() {
        let _guard = SESSION_TEST.lock().unwrap_or_else(|e| e.into_inner());
        sessions().lock().unwrap().clear();
        for i in 0..(SESSIONS + 5) {
            begin(&format!("many-{i}"), "arborium", "x.rs", "fn main() {}\n").unwrap();
        }
        // A session waiting for its first slice is not evicted.
        assert!(!slice("many-0", 0, 1).runs.is_empty());
        for i in 1..(SESSIONS + 5) {
            let _ = slice(&format!("many-{i}"), 0, 1);
        }
        begin("newer", "arborium", "x.rs", "fn main() {}\n").unwrap();
        assert!(slice("many-0", 0, 1).runs.is_empty());
        assert!(!slice("newer", 0, 1).runs.is_empty());
        sessions().lock().unwrap().clear();
    }

    #[test]
    fn begin_skips_text_over_the_utf8_budget() {
        let text = "€".repeat(MAX_HIGHLIGHT_BYTES / 3 + 1);
        assert!(text.len() > MAX_HIGHLIGHT_BYTES);
        assert!(text.encode_utf16().count() < MAX_HIGHLIGHT_BYTES);
        let info = begin("too-big", "giallo", "x.rs", &text).unwrap();
        assert!(info.skipped);
        assert_eq!(info.run_count, 0);
        assert!(slice("too-big", 0, 10).runs.is_empty());
    }

    #[test]
    fn runs_are_line_local_and_slices_cut() {
        let _guard = SESSION_TEST.lock().unwrap_or_else(|e| e.into_inner());
        let (_, runs) = arborium_highlight("rust", "fn main() {}\nlet x = 1;\n").unwrap();
        assert!(runs.iter().all(|r| r.line <= 1 && r.start < r.end));
        let mut all = sessions().lock().unwrap();
        all.clear();
        drop(all);
        let info = begin("slice-test", "arborium", "x.rs", "fn main() {}\nlet x = 1;\n").unwrap();
        assert_eq!(info.lines, 3);
        let one = slice("slice-test", 0, 0);
        assert!(one.runs.iter().all(|r| r.line == 0));
        let all = slice("slice-test", 0, 2);
        assert!(all.runs.iter().any(|r| r.line == 1));
        Highlight::finish("slice-test".into());
    }
}
