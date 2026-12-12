//! Code highlighting with giallo (TextMate grammars and VS Code themes),
//! off the engine thread. giallo is used unmodified; its registry and the
//! theme file formats live in `themes.rs`.
//!
//! A session parses one text and keeps all its runs. Opening a file parses
//! once (`begin`); scrolling asks for the runs of the visible lines only
//! (`slice`), so a 26,000-line file never crosses the JS boundary whole. An
//! edit or a theme change begins a new session for the same id. Sessions have
//! an explicit owner: the code view finishes its file's session when the file
//! changes or closes, and a Markdown fence finishes its own. The map is
//! bounded, but a full map refuses a new parse rather than evicting someone
//! else's session.

use std::{
    collections::HashMap,
    sync::{
        Mutex, OnceLock,
        atomic::{AtomicU64, Ordering},
    },
    time::Instant,
};

use nsh_core::prelude::*;

use crate::themes::{DARK_PLUS, LIGHT_PLUS, registry};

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

/// What a parse gives: the text's details and the styles its runs use.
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
    /// The text was too large or no session was free, so nothing was parsed
    /// or kept; nsh's own colors remain.
    pub skipped: bool,
}

/// A text parsed into styled ranges, for callers that need the whole text at
/// once (the diff view's future task). Unlike `begin` it keeps no session.
#[derive(Clone, Debug, JsObject)]
pub struct StyledText {
    /// The grammar used (`plain` when none matched).
    pub language: String,
    /// How many lines the text has.
    pub lines: u32,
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
    /// Every run of the text, in line and column order.
    pub runs: Vec<HighlightRun>,
}

/// A slice of the visible runs.
#[derive(Clone, Debug, JsObject)]
pub struct SliceResult {
    /// The runs in `startLine..=endLine`, in line and column order.
    pub runs: Vec<HighlightRun>,
}

/// The highlighter TSX calls.
#[module]
pub struct Highlight;

#[module]
impl Highlight {
    /// Parses `text` as `path`'s language with the two giallo themes and
    /// keeps the result under `session`, replacing an earlier parse of the
    /// same session. Resolves when parsing is done.
    pub fn begin(
        session: String,
        path: String,
        text: String,
        light_theme: String,
        dark_theme: String,
    ) -> Later<BeginResult> {
        Later::new(async move {
            blocking(move || begin(&session, &path, &text, &light_theme, &dark_theme))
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

    /// Parses `text` and gives all its styled ranges, for a view that draws
    /// the text itself (the diff view's future task).
    pub fn styled_ranges(
        path: String,
        text: String,
        light_theme: String,
        dark_theme: String,
    ) -> Later<StyledText> {
        Later::new(async move {
            blocking(move || styled_ranges(&path, &text, &light_theme, &dark_theme))
                .await
                .map_err(|e| e.to_string())?
        })
    }

    /// Forgets a session and its runs. Nothing happens for an unknown one.
    pub fn finish(session: String) {
        let mut sessions = sessions().lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        sessions.remove(&session);
    }
}

/// A session's place in the map: its parse still running, or its runs.
struct Session {
    /// Tells this reservation from an earlier or later one for the same id.
    generation: u64,
    /// The runs once parsed; `None` while the parse is running.
    runs: Option<Vec<HighlightRun>>,
}

/// The most UTF-8 bytes `begin` parses. The TSX side only has UTF-16 code
/// units, which can undercount a non-ASCII text's bytes by almost 3x; this is
/// the exact check, before any grammar is loaded or runs are kept.
const MAX_HIGHLIGHT_BYTES: usize = 4 * 1024 * 1024;

/// How many parsed sessions are kept at once. The map is an ownership map,
/// not a cache: a full map refuses a new parse instead of evicting a session
/// whose owner still needs it. The owners finish their sessions as soon as
/// they are done: the code view when the file changes or closes, a Markdown
/// fence when it unmounts or its text changes.
const MAX_SESSIONS: usize = 64;

fn sessions() -> &'static Mutex<HashMap<String, Session>> {
    static SESSIONS: OnceLock<Mutex<HashMap<String, Session>>> = OnceLock::new();
    SESSIONS.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Makes `session` this parse's, or refuses it when the map is full. A
/// reservation counts against the bound before parsing starts, so concurrent
/// parses cannot all pass the check and insert beyond it. Replacing an id's
/// earlier reservation makes that parse's result stale.
fn reserve(session: &str) -> Option<u64> {
    static NEXT_GENERATION: AtomicU64 = AtomicU64::new(1);
    let generation = NEXT_GENERATION.fetch_add(1, Ordering::Relaxed);
    let mut all = sessions().lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if !all.contains_key(session) && all.len() >= MAX_SESSIONS {
        return None;
    }
    all.insert(
        session.to_owned(),
        Session {
            generation,
            runs: None,
        },
    );
    Some(generation)
}

/// Keeps `runs` if the reservation is still current, and reports whether it
/// did. A finished or replaced session is left alone, so a parse that returns
/// after its owner closed it leaves no entry behind.
fn commit(session: &str, generation: u64, runs: Vec<HighlightRun>) -> bool {
    let mut all = sessions().lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let Some(current) = all.get(session) else {
        return false;
    };
    if current.generation != generation || current.runs.is_some() {
        return false;
    }
    all.insert(
        session.to_owned(),
        Session {
            generation,
            runs: Some(runs),
        },
    );
    true
}

fn begin(
    session: &str,
    path: &str,
    text: &str,
    light_theme: &str,
    dark_theme: &str,
) -> Result<BeginResult, String> {
    let started = Instant::now();
    if text.len() > MAX_HIGHLIGHT_BYTES {
        remove_session(session);
        return Ok(skipped(started));
    }
    let Some(generation) = reserve(session) else {
        return Ok(skipped(started));
    };
    let parsed = parse(path, text, light_theme, dark_theme);
    let (info, runs) = match parsed {
        Ok(parsed) => parsed,
        Err(error) => {
            discard(session, generation);
            return Err(error);
        }
    };
    let info = BeginResult {
        parse_ms: started.elapsed().as_secs_f64() * 1000.0,
        ..info
    };
    // The owner can finish the session while its parse runs; then this result
    // belongs to nobody, and the reservation must not come back.
    if commit(session, generation, runs) {
        Ok(info)
    } else {
        Ok(skipped(started))
    }
}

/// Drops a reservation whose parse failed, without touching a newer one.
fn discard(session: &str, generation: u64) {
    let mut all = sessions().lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if all.get(session).is_some_and(|current| current.generation == generation) {
        all.remove(session);
    }
}

fn skipped(started: Instant) -> BeginResult {
    BeginResult {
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
    }
}

fn remove_session(session: &str) {
    sessions()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .remove(session);
}

fn slice(session: &str, start_line: u32, end_line: u32) -> SliceResult {
    if start_line > end_line {
        return SliceResult { runs: Vec::new() };
    }
    let all = sessions()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let Some(session) = all.get(session) else {
        return SliceResult { runs: Vec::new() };
    };
    let Some(runs) = &session.runs else {
        return SliceResult { runs: Vec::new() };
    };
    let from = runs.partition_point(|r| r.line < start_line);
    let to = runs.partition_point(|r| r.line <= end_line);
    SliceResult {
        runs: runs[from..to].to_vec(),
    }
}

fn styled_ranges(
    path: &str,
    text: &str,
    light_theme: &str,
    dark_theme: &str,
) -> Result<StyledText, String> {
    let (info, runs) = parse(path, text, light_theme, dark_theme)?;
    Ok(StyledText {
        language: info.language,
        lines: info.lines,
        foreground_light: info.foreground_light,
        foreground_dark: info.foreground_dark,
        background_light: info.background_light,
        background_dark: info.background_dark,
        styles: info.styles,
        runs,
    })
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

fn parse(
    path: &str,
    text: &str,
    light_theme: &str,
    dark_theme: &str,
) -> Result<(BeginResult, Vec<HighlightRun>), String> {
    use giallo::{FontStyle, HighlightOptions, ThemeVariant};

    let family = language_family(path);
    let registry = registry()
        .read()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let language = if registry.contains_grammar(&family) {
        family.as_str()
    } else {
        "plain"
    };
    let light = if light_theme.is_empty() { LIGHT_PLUS } else { light_theme };
    let dark = if dark_theme.is_empty() { DARK_PLUS } else { dark_theme };
    let options = HighlightOptions::new(
        language,
        ThemeVariant::Dual { light, dark },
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
// Language names
// ===========================================================================

/// The language of `path` by its name or extension, in giallo's names;
/// `text` when it is not one the app knows.
pub(crate) fn language_family(path: &str) -> String {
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
        "sh" | "bash" | "zsh" | "shell" | "shellscript" => "shellscript",
        "toml" => "toml",
        "css" => "css",
        "html" | "htm" => "html",
        "c" | "h" => "c",
        "cc" | "cpp" | "cxx" | "hpp" => "cpp",
        "cs" | "csharp" => "csharp",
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

    /// Session tests share the process-wide map; a test that clears or
    /// counts it holds this while it does.
    static SESSION_TEST: Mutex<()> = Mutex::new(());

    fn light() -> &'static str {
        LIGHT_PLUS
    }
    fn dark() -> &'static str {
        DARK_PLUS
    }

    #[test]
    fn families_follow_extensions() {
        assert_eq!(language_family("/a/b/main.tsx"), "tsx");
        assert_eq!(language_family("x.rs"), "rust");
        assert_eq!(language_family("x.yml"), "yaml");
        assert_eq!(language_family("script.sh"), "shellscript");
        assert_eq!(language_family("README"), "text");
    }

    #[test]
    fn giallo_parses_rust_with_vscode_colors() {
        let (info, runs) = parse("x.rs", "fn main() {\n    // hi\n}\n", light(), dark()).unwrap();
        assert_eq!(info.language, "rust");
        assert!(!runs.is_empty());
        assert!(runs.iter().all(|r| r.line <= 3));
    }

    #[test]
    fn begin_and_slice_keep_runs_native() {
        let _guard = SESSION_TEST.lock().unwrap_or_else(|e| e.into_inner());
        sessions().lock().unwrap().clear();
        let info = begin("slice-test", "x.rs", "fn main() {}\nlet x = 1;\n", light(), dark()).unwrap();
        assert_eq!(info.lines, 3);
        let one = slice("slice-test", 0, 0);
        assert!(one.runs.iter().all(|r| r.line == 0));
        let all = slice("slice-test", 0, 2);
        assert!(all.runs.iter().any(|r| r.line == 1));
        // A stale scroll may ask for a window whose end is above its start.
        assert!(slice("slice-test", 2, 0).runs.is_empty());
        Highlight::finish("slice-test".into());
        assert!(slice("slice-test", 0, 2).runs.is_empty());
    }

    #[test]
    fn styled_ranges_give_the_whole_text_without_a_session() {
        let _guard = SESSION_TEST.lock().unwrap_or_else(|e| e.into_inner());
        sessions().lock().unwrap().clear();
        let styled = styled_ranges("x.rs", "fn main() {}\n", light(), dark()).unwrap();
        assert_eq!(styled.language, "rust");
        assert!(!styled.runs.is_empty());
        assert!(sessions().lock().unwrap().is_empty());
    }

    #[test]
    fn a_full_session_map_refuses_a_new_parse_instead_of_evicting() {
        let _guard = SESSION_TEST.lock().unwrap_or_else(|e| e.into_inner());
        sessions().lock().unwrap().clear();
        for i in 0..MAX_SESSIONS {
            begin(&format!("many-{i}"), "x.rs", "fn main() {}\n", light(), dark()).unwrap();
        }
        let refused = begin("one-too-many", "x.rs", "fn main() {}\n", light(), dark()).unwrap();
        assert!(refused.skipped);
        assert_eq!(sessions().lock().unwrap().len(), MAX_SESSIONS);
        assert!(!slice("many-0", 0, 1).runs.is_empty());
        assert!(slice("one-too-many", 0, 1).runs.is_empty());
        sessions().lock().unwrap().clear();
    }

    #[test]
    fn concurrent_parses_cannot_exceed_the_session_bound() {
        use std::sync::{Arc, Barrier};

        let _guard = SESSION_TEST.lock().unwrap_or_else(|e| e.into_inner());
        sessions().lock().unwrap().clear();
        let count = MAX_SESSIONS + 10;
        let barrier = Arc::new(Barrier::new(count));
        let handles: Vec<_> = (0..count)
            .map(|i| {
                let barrier = Arc::clone(&barrier);
                std::thread::spawn(move || {
                    barrier.wait();
                    begin(&format!("concurrent-{i}"), "x.rs", "fn main() {}\n", light(), dark())
                        .unwrap()
                        .skipped
                })
            })
            .collect();
        let skipped: Vec<bool> = handles.into_iter().map(|handle| handle.join().unwrap()).collect();
        assert_eq!(skipped.iter().filter(|skipped| !**skipped).count(), MAX_SESSIONS);
        assert_eq!(sessions().lock().unwrap().len(), MAX_SESSIONS);
        sessions().lock().unwrap().clear();
    }

    #[test]
    fn a_session_finished_while_its_parse_runs_is_not_inserted_afterwards() {
        let _guard = SESSION_TEST.lock().unwrap_or_else(|e| e.into_inner());
        sessions().lock().unwrap().clear();
        let generation = reserve("finished-early").unwrap();
        assert_eq!(sessions().lock().unwrap().len(), 1);
        // The owner closes the view while the blocking parse is still running.
        Highlight::finish("finished-early".into());
        assert!(!commit("finished-early", generation, Vec::new()));
        assert!(sessions().lock().unwrap().is_empty());
        assert!(slice("finished-early", 0, 1).runs.is_empty());
    }

    #[test]
    fn begin_skips_text_over_the_utf8_budget() {
        let text = "€".repeat(MAX_HIGHLIGHT_BYTES / 3 + 1);
        assert!(text.len() > MAX_HIGHLIGHT_BYTES);
        assert!(text.encode_utf16().count() < MAX_HIGHLIGHT_BYTES);
        let info = begin("too-big", "x.rs", &text, light(), dark()).unwrap();
        assert!(info.skipped);
        assert_eq!(info.run_count, 0);
        assert!(slice("too-big", 0, 10).runs.is_empty());
    }

    /// `cargo test --release --lib bench_26k -- --ignored --nocapture`: the
    /// parse stays off the UI thread; this reports the native side of it.
    #[test]
    #[ignore]
    fn bench_26k() {
        let _guard = SESSION_TEST.lock().unwrap_or_else(|e| e.into_inner());
        let sample = include_str!("../../../fixtures/highlight/showcase.rs");
        let text = sample.repeat(1600);
        sessions().lock().unwrap().clear();
        let info = begin("bench", "big.rs", &text, light(), dark()).unwrap();
        let edited = text.replace("pub retries: u32,", "pub retries: u64,");
        let again = begin("bench", "big.rs", &edited, light(), dark()).unwrap();
        println!(
            "giallo: {} lines, {} runs, {} styles, first {:.1} ms, edit {:.1} ms",
            info.lines, info.run_count, info.styles.len(), info.parse_ms, again.parse_ms
        );
        sessions().lock().unwrap().clear();
    }

    /// `cargo test --release --lib bench_slices -- --ignored --nocapture`:
    /// scrolling asks for only the visible window's runs.
    #[test]
    #[ignore]
    fn bench_slices() {
        let _guard = SESSION_TEST.lock().unwrap_or_else(|e| e.into_inner());
        let sample = include_str!("../../../fixtures/highlight/showcase.rs");
        let text = sample.repeat(1600);
        sessions().lock().unwrap().clear();
        begin("bench-slices", "big.rs", &text, light(), dark()).unwrap();
        let started = Instant::now();
        let mut runs = 0usize;
        for i in 0..1_000 {
            let top = (i * 13) % 26_000;
            runs += slice("bench-slices", top, top + 80).runs.len();
        }
        println!(
            "1000 slices of 80 lines over 26k lines: {:.1} ms ({runs} runs)",
            started.elapsed().as_secs_f64() * 1000.0
        );
        sessions().lock().unwrap().clear();
    }
}
