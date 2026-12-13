//! The open files' parses, as TSX uses them. A session keeps one file's tree
//! and re-parses it as the text is edited, off the UI thread. Positions are
//! the editor's: lines from 0, columns in UTF-16 code units.

use std::{
    collections::HashMap,
    sync::{Arc, Mutex, OnceLock},
    time::Instant,
};

use nsh_core::prelude::*;

use crate::quick_open::rank_texts;

use super::{
    document::{Document, Symbol},
    lang,
    navigate::{self, Locals, Move},
};

/// How a text was parsed.
#[derive(Clone, Debug, JsObject)]
pub struct ParseInfo {
    /// The file's language has structure features and the text was parsed.
    pub supported: bool,
    /// The language; empty when there is none.
    pub language: String,
    /// How long the parse took, in milliseconds.
    pub parse_ms: f64,
}

/// A definition, for the outline, Go to Symbol and the sticky header.
#[derive(Clone, Debug, JsObject)]
pub struct OutlineSymbol {
    pub name: String,
    pub kind: String,
    /// Where its name starts.
    pub line: u32,
    pub column: u32,
    /// Where its name ends, on the same line (or the line's end).
    pub end_column: u32,
    /// The first and last line of the whole definition.
    pub start_line: u32,
    pub end_line: u32,
    /// How many definitions enclose it.
    pub depth: u32,
}

/// A definition a filter or a search matched, by its place in the outline.
#[derive(Clone, Debug, JsObject)]
pub struct SymbolMatch {
    pub index: u32,
    /// The matched characters of its name, in UTF-16 units.
    pub positions: Vec<u32>,
}

/// The kinds in the order Go to Symbol groups them.
const GROUPS: &[&str] = &[
    "module", "class", "struct", "enum", "interface", "trait", "impl", "type", "function", "method", "macro",
    "constant", "variable", "field", "heading", "selector", "element", "key",
];

/// The definitions that match `query`, together by kind: without a query the
/// kinds come in a set order and their members as in the file; with one, the
/// kind holding the best match first, and its members best first.
fn find(symbols: &[Symbol], query: &str, limit: usize) -> Vec<SymbolMatch> {
    let mut matches: Vec<SymbolMatch> = if query.is_empty() {
        let mut all: Vec<SymbolMatch> = (0..symbols.len() as u32)
            .map(|index| SymbolMatch { index, positions: Vec::new() })
            .collect();
        all.sort_by_key(|m| GROUPS.iter().position(|&k| k == symbols[m.index as usize].kind));
        all.truncate(limit);
        return all;
    } else {
        let names: Vec<String> = symbols.iter().map(|s| s.name.clone()).collect();
        rank_texts(&names, query, limit)
            .into_iter()
            .map(|r| SymbolMatch {
                index: r.index as u32,
                positions: r.positions,
            })
            .collect()
    };
    let mut order: Vec<&str> = Vec::new();
    for m in &matches {
        let kind = symbols[m.index as usize].kind;
        if !order.contains(&kind) {
            order.push(kind);
        }
    }
    matches.sort_by_key(|m| order.iter().position(|&k| k == symbols[m.index as usize].kind));
    matches
}

/// The definitions whose names match `query` and those that hold them, in the
/// outline's order: the tree a filtered outline shows.
fn filtered(symbols: &[Symbol], query: &str) -> Vec<u32> {
    let mut shown = vec![false; symbols.len()];
    let matched: std::collections::HashSet<usize> = find(symbols, query, symbols.len())
        .into_iter()
        .map(|m| m.index as usize)
        .collect();
    // Walking backwards, a definition is wanted by the matches under it.
    let mut wanted = u32::MAX;
    for i in (0..symbols.len()).rev() {
        let depth = symbols[i].depth;
        if matched.contains(&i) || depth < wanted && wanted != u32::MAX {
            shown[i] = true;
            wanted = depth;
        }
        if depth == 0 {
            wanted = u32::MAX;
        }
    }
    (0..symbols.len() as u32).filter(|&i| shown[i as usize]).collect()
}

/// Lines that fold under `start_line`.
#[derive(Clone, Copy, Debug, JsObject)]
pub struct FoldLines {
    pub start_line: u32,
    pub end_line: u32,
}

/// A range of the text.
#[derive(Clone, Copy, Debug, Default, JsObject)]
pub struct Span {
    pub start_line: u32,
    pub start_column: u32,
    pub end_line: u32,
    pub end_column: u32,
}

/// The name at a place, and what the file alone knows about it.
#[derive(Clone, Debug, JsObject)]
pub struct Lookup {
    pub name: String,
    /// The name's range.
    pub span: Span,
    /// The local definition it refers to; `null` when the file does not
    /// define it locally.
    pub local: Option<Span>,
    /// The places that name the same local, the definition among them; empty
    /// without `local`.
    pub local_references: Vec<Span>,
}

pub(crate) struct Session {
    pub(crate) path: String,
    pub(crate) document: Option<Document>,
    version: u32,
}

pub(crate) type Shared = Arc<Mutex<Session>>;

fn sessions() -> &'static Mutex<HashMap<String, Shared>> {
    static SESSIONS: OnceLock<Mutex<HashMap<String, Shared>>> = OnceLock::new();
    SESSIONS.get_or_init(Default::default)
}

pub(crate) fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

pub(crate) fn session(id: &str) -> Option<Shared> {
    lock(sessions()).get(id).cloned()
}

/// Parses `text` for `session`, incrementally when it already has this file.
/// A `version` older than the one parsed is ignored.
fn open(id: &str, path: &str, version: u32, text: String) -> ParseInfo {
    let started = Instant::now();
    let shared = lock(sessions())
        .entry(id.to_owned())
        .or_insert_with(|| {
            Arc::new(Mutex::new(Session {
                path: String::new(),
                document: None,
                version: 0,
            }))
        })
        .clone();
    let mut session = lock(&shared);
    if session.path != path {
        session.path = path.to_owned();
        session.document = None;
    } else if version < session.version {
        return info(&session, started);
    }
    session.version = version;
    let parsed = match (session.document.take(), lang::for_path(path)) {
        (Some(mut document), Some(_)) => document.update(text).map(|()| Some(document)),
        (None, Some(lang)) => Document::parse(lang, text).map(Some),
        (_, None) => Ok(None),
    };
    session.document = parsed.unwrap_or_default();
    info(&session, started)
}

fn info(session: &Session, started: Instant) -> ParseInfo {
    ParseInfo {
        supported: session.document.is_some(),
        language: session.document.as_ref().map_or(String::new(), |d| d.lang.id.to_owned()),
        parse_ms: started.elapsed().as_secs_f64() * 1000.0,
    }
}

/// Runs `read` on the session's document; `None` without one.
fn with<T>(id: &str, read: impl FnOnce(&Document) -> T) -> Option<T> {
    let shared = session(id)?;
    let session = lock(&shared);
    session.document.as_ref().map(read)
}

pub(crate) fn outline_of(doc: &Document) -> Vec<OutlineSymbol> {
    doc.symbols().into_iter().map(|s| outline_symbol(doc, s)).collect()
}

pub(crate) fn outline_symbol(doc: &Document, s: Symbol) -> OutlineSymbol {
    let (line, column) = doc.position(s.name_start);
    let (end_line, end_column) = doc.position(s.name_end);
    let end_column = if end_line == line {
        end_column
    } else {
        doc.line(line as usize).encode_utf16().count() as u32
    };
    OutlineSymbol {
        line,
        column,
        end_column,
        start_line: doc.position(s.start).0,
        end_line: doc.end_line(s.start, s.end),
        depth: s.depth,
        kind: s.kind.to_owned(),
        name: s.name,
    }
}

pub(crate) fn span(doc: &Document, start: usize, end: usize) -> Span {
    let (start_line, start_column) = doc.position(start);
    let (end_line, end_column) = doc.position(end);
    Span {
        start_line,
        start_column,
        end_line,
        end_column,
    }
}

/// Each selection moved; one with nowhere to go stays.
fn moved(doc: &Document, movement: Move, selections: &[u32]) -> Vec<Span> {
    selections
        .as_chunks::<4>()
        .0
        .iter()
        .map(|s| {
            let start = doc.offset(s[0], s[1]);
            let end = doc.offset(s[2], s[3]);
            let (start, end) = (start.min(end), start.max(end));
            let (start, end) = navigate::select(doc, start, end, movement).unwrap_or((start, end));
            span(doc, start, end)
        })
        .collect()
}

fn lookup(doc: &Document, line: u32, column: u32) -> Option<Lookup> {
    let node = navigate::name_at(doc, doc.offset(line, column))?;
    let name = doc.text[node.byte_range()].to_owned();
    let locals = Locals::of(doc);
    let resolved = locals.resolve(doc, node);
    let mut local_references = Vec::new();
    if let Some((definition, (from, to))) = resolved {
        for at in navigate::occurrences(doc, &name) {
            if at.start_byte() < from || at.start_byte() >= to {
                continue;
            }
            let same = at.start_byte() == definition.start_byte()
                || locals
                    .resolve(doc, at)
                    .is_some_and(|(other, _)| other.start_byte() == definition.start_byte());
            if same {
                local_references.push(span(doc, at.start_byte(), at.end_byte()));
            }
        }
    }
    Some(Lookup {
        span: span(doc, node.start_byte(), node.end_byte()),
        local: resolved.map(|(d, _)| span(doc, d.start_byte(), d.end_byte())),
        local_references,
        name,
    })
}

/// A vim text object's range, and whether it is whole lines.
#[derive(Clone, Copy, Debug, JsObject)]
pub struct TextObject {
    pub start_line: u32,
    pub start_column: u32,
    pub end_line: u32,
    pub end_column: u32,
    pub linewise: bool,
}

fn object_at(doc: &Document, kind: &str, around: bool, line: u32, column: u32) -> Option<TextObject> {
    let (start, end, linewise) = navigate::text_object(doc, kind, around, doc.offset(line, column))?;
    let (start_line, start_column) = doc.position(start);
    let (end_line, end_column) = doc.position(end);
    Some(TextObject { start_line, start_column, end_line, end_column, linewise })
}

/// The structure of the open files.
#[module]
pub struct Structure;

#[module]
impl Structure {
    /// Parses `text` of the file at `path` under `session`; called again after
    /// each edit, with a rising `version`, it re-parses only what changed.
    pub fn parse(session: String, path: String, version: u32, text: String) -> Later<ParseInfo> {
        Later::new(async move {
            blocking(move || open(&session, &path, version, text))
                .await
                .map_err(|e| e.to_string())
        })
    }

    /// The file's definitions in order, each with its depth; empty for a file
    /// without structure.
    pub fn outline(session: String) -> Later<Vec<OutlineSymbol>> {
        Later::new(async move {
            blocking(move || with(&session, outline_of).unwrap_or_default())
                .await
                .map_err(|e| e.to_string())
        })
    }

    /// The definitions whose names match `query`, grouped by kind (Go to
    /// Symbol in File). The indexes are into `outline`'s list.
    pub fn find_symbols(session: String, query: String, limit: u32) -> Later<Vec<SymbolMatch>> {
        Later::new(async move {
            blocking(move || with(&session, |doc| find(&doc.symbols(), &query, limit as usize)).unwrap_or_default())
                .await
                .map_err(|e| e.to_string())
        })
    }

    /// The indexes into `outline`'s list that an outline filtered by `query`
    /// shows: the matches and what holds them.
    pub fn filter_outline(session: String, query: String) -> Later<Vec<u32>> {
        Later::new(async move {
            blocking(move || with(&session, |doc| filtered(&doc.symbols(), &query)).unwrap_or_default())
                .await
                .map_err(|e| e.to_string())
        })
    }

    /// Where the file folds, by syntax.
    pub fn folds(session: String) -> Later<Vec<FoldLines>> {
        Later::new(async move {
            blocking(move || {
                with(&session, |doc| {
                    navigate::folds(doc)
                        .into_iter()
                        .map(|(start_line, end_line)| FoldLines { start_line, end_line })
                        .collect::<Vec<_>>()
                })
                .unwrap_or_default()
            })
            .await
            .map_err(|e| e.to_string())
        })
    }

    /// Moves each selection (four numbers each: start line and column, end
    /// line and column) over the syntax tree: `expand`, `parent`, `next`,
    /// `previous`, `child`, `function` or `class`. Empty for a file without
    /// structure.
    pub fn select(session: String, movement: String, selections: Vec<u32>) -> Later<Vec<Span>> {
        Later::new(async move {
            let movement = Move::parse(&movement).ok_or_else(|| format!("unknown movement {movement}"))?;
            blocking(move || with(&session, |doc| moved(doc, movement, &selections)).unwrap_or_default())
                .await
                .map_err(|e| e.to_string())
        })
    }

    /// Vim's `function`, `class` or `argument` text object at `line` and
    /// `column`, around or inside; `null` when there is none.
    pub fn text_object(session: String, kind: String, around: bool, line: u32, column: u32) -> Later<Option<TextObject>> {
        Later::new(async move {
            blocking(move || with(&session, |doc| object_at(doc, &kind, around, line, column)).flatten())
                .await
                .map_err(|e| e.to_string())
        })
    }

    /// The name at `line` and `column`, and the local definition and uses of
    /// it; `null` when there is no name there.
    pub fn lookup(session: String, line: u32, column: u32) -> Later<Option<Lookup>> {
        Later::new(async move {
            blocking(move || with(&session, |doc| lookup(doc, line, column)).flatten())
                .await
                .map_err(|e| e.to_string())
        })
    }

    /// The text of each of `lines`, trimmed, as a list of places shows it.
    pub fn lines(session: String, lines: Vec<u32>) -> Later<Vec<String>> {
        Later::new(async move {
            let shown = with(&session, |doc| {
                lines
                    .iter()
                    .map(|&line| doc.line(line as usize).trim().chars().take(200).collect())
                    .collect()
            });
            Ok::<_, String>(shown.unwrap_or_default())
        })
    }

    /// Forgets a session and its tree.
    pub fn finish(session: String) {
        lock(sessions()).remove(&session);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::structure::document::tests::parse;

    #[test]
    fn symbols_are_found_grouped_by_kind_and_filtered_as_a_tree() {
        let doc = parse(
            "x.rs",
            "fn alpha() {}\nstruct Beta;\nimpl Beta {\n    fn alpha_two(&self) {}\n    fn other(&self) {}\n}\nfn gamma() {}\n",
        );
        let symbols = doc.symbols();
        let names = |found: &[SymbolMatch]| found.iter().map(|m| symbols[m.index as usize].name.clone()).collect::<Vec<_>>();
        assert_eq!(names(&find(&symbols, "", 10)), ["Beta", "Beta", "alpha", "gamma", "alpha_two", "other"]);
        assert_eq!(names(&find(&symbols, "alpha", 10)), ["alpha", "alpha_two"]);
        let tree: Vec<_> = filtered(&symbols, "alpha_t").iter().map(|&i| symbols[i as usize].name.clone()).collect();
        assert_eq!(tree, ["Beta", "alpha_two"]);
    }

    #[test]
    fn vim_text_objects() {
        let take = |path: &str, text: &str, kind: &str, around: bool, needle: &str| {
            let session = format!("objects-{path}-{kind}-{around}-{needle}");
            open(&session, path, 1, text.to_owned());
            let at = text.find(needle).unwrap();
            let found = with(&session, |doc| {
                navigate::text_object(doc, kind, around, at).map(|(a, b, lines)| (doc.text[a..b].to_owned(), lines))
            })
            .flatten();
            lock(sessions()).remove(&session);
            found
        };
        let rust = "struct S {\n    a: u32,\n}\nfn add(a: u32, b: Vec<u32>) -> u32 {\n    let x = (|y| { y })(a);\n    x\n}\n";
        let got = |kind: &str, around: bool, needle: &str| take("a.rs", rust, kind, around, needle).unwrap();
        assert_eq!(got("function", false, "let").0, "let x = (|y| { y })(a);\n    x");
        assert!(got("function", false, "let").1);
        assert!(got("function", true, "let").0.starts_with("fn add"));
        assert_eq!(got("function", true, "y }").0, "|y| { y }");
        assert_eq!(got("class", false, "a: u32").0, "a: u32,");
        assert_eq!(got("class", true, "a: u32").0, "struct S {\n    a: u32,\n}");
        assert_eq!(got("argument", false, "a: u32, b").0, "a: u32");
        assert_eq!(got("argument", true, "a: u32, b").0, "a: u32, ");
        assert_eq!(got("argument", true, "b: Vec").0, ", b: Vec<u32>");
        assert_eq!(got("argument", false, "u32>)").0, "u32");
        let python = "def f(one, two=2):\n    return g(one, [two])\n";
        let got = |kind: &str, around: bool, needle: &str| take("a.py", python, kind, around, needle).unwrap();
        assert_eq!(got("function", false, "return").0, "return g(one, [two])");
        assert_eq!(got("argument", false, "two=").0, "two=2");
        assert_eq!(got("argument", true, "one, [").0, "one, ");
        let ts = "const add = (a: number, b = { c: 1 }) => {\n  return a;\n};\n";
        let got = |kind: &str, around: bool, needle: &str| take("a.ts", ts, kind, around, needle).unwrap();
        assert_eq!(got("function", false, "return").0, "return a;");
        assert_eq!(got("argument", false, "b =").0, "b = { c: 1 }");
    }

}
