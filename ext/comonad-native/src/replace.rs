//! Find and replace: in one text (the open file), and across a folder's
//! files (the Search panel). The matcher is Rust's `regex`, the same syntax
//! and replacement groups as the editor's find (`$1`, `${name}`); preserve
//! case follows the matched text. Matching, building the previews, reading
//! and writing the files all run here, off the UI thread: a search can reach
//! tens of thousands of matches in thousands of files.
//!
//! Files not open in the app are written here, with the size and mtime they
//! had when the search read them as the guard: a file that changed since is
//! skipped and reported, never written over. A replace all keeps the
//! originals of the files it wrote under an id, so one call can put them all
//! back while none changed since.

use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, OnceLock};

use nsh_core::prelude::*;
use regex::{Regex, RegexBuilder};

use crate::Expected;

/// How replacement matches: the find options and whether the replacement
/// keeps the matched text's case.
#[derive(Clone, Debug, JsObject)]
pub struct ReplaceOptions {
    /// Match only text of the same case.
    pub match_case: bool,
    /// Match only whole words.
    pub whole_word: bool,
    /// The query is a regular expression.
    pub regex: bool,
    /// A replacement in all lowercase takes the matched text's case: lower,
    /// upper, or title (matching `foo`, `FOO` and `Foo`).
    pub preserve_case: bool,
}

/// A match to leave out, by line (from 0) and column in UTF-16 units.
#[derive(Clone, Copy, Debug, JsObject)]
pub struct MatchAt {
    pub line: u32,
    pub column: u32,
}

/// Where a replace all's matches must lie: from the start of a line and
/// column to the end of another, in UTF-16 units, both included. Find in
/// selection.
#[derive(Clone, Copy, Debug, JsObject)]
pub struct ReplaceScope {
    pub start_line: u32,
    pub start_column: u32,
    pub end_line: u32,
    pub end_column: u32,
}

/// A text after replacement, and how many matches it replaced.
#[derive(Clone, Debug, JsObject)]
pub struct ReplacedText {
    pub text: String,
    pub count: u32,
}

/// A file for a folder replacement: its path relative to the root, the size
/// and mtime the search read it with, and the matches left out.
#[derive(Clone, Debug, JsObject)]
pub struct ReplaceTarget {
    pub file: String,
    /// The size the search read the file with, or a negative number when it
    /// could not read it then: such a file is skipped, never written.
    pub size: f64,
    /// The mtime (as `fs.stat`'s `mtimeMs`) the search read the file with, or
    /// a negative number when it could not read it then.
    pub mtime_ms: f64,
    pub dismissed: Vec<MatchAt>,
}

/// A file a replacement left alone, and why.
#[derive(Clone, Debug, JsObject)]
pub struct ReplaceSkip {
    pub file: String,
    pub reason: String,
}

/// What replacing across files would do, for the confirmation.
#[derive(Clone, Debug, JsObject)]
pub struct ReplacePlan {
    /// The matches that would be replaced.
    pub matches: u32,
    /// The files they are in.
    pub files: u32,
    /// Files left alone: changed since the search, too large, or unreadable.
    pub skipped: Vec<ReplaceSkip>,
}

/// What replacing across files did.
#[derive(Clone, Debug, JsObject)]
pub struct ReplaceCommit {
    pub matches: u32,
    pub files: u32,
    pub skipped: Vec<ReplaceSkip>,
    /// The files written, and the ones that could not be written.
    pub written: u32,
    pub failed: Vec<ReplaceSkip>,
}

/// What putting a replace all back did.
#[derive(Clone, Debug, JsObject)]
pub struct ReplaceUndo {
    /// The files put back.
    pub undone: u32,
    /// Files that changed since the replacement; nothing was written then.
    pub changed: Vec<String>,
}

/// A file the replace all wrote, and what to put back.
struct UndoFile {
    path: String,
    /// The text read before the replacement, its BOM noted.
    original: String,
    bom: bool,
    /// The size and mtime the replacement wrote.
    size: f64,
    mtime_ms: f64,
}

/// One replace all's files, kept until its undo.
struct UndoBatch {
    files: Vec<UndoFile>,
}

fn undos() -> &'static Mutex<HashMap<String, UndoBatch>> {
    static UNDOS: OnceLock<Mutex<HashMap<String, UndoBatch>>> = OnceLock::new();
    UNDOS.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Replacing in a text, and across a folder's files.
#[module]
pub struct Replace;

#[module]
impl Replace {
    /// `text` with every match of `query` replaced, skipping `dismissed`
    /// matches and, with `scope`, the matches outside it. `$1` and `${name}`
    /// refer to a regular expression's groups. Rejects when the regex is
    /// invalid.
    pub fn text(
        text: String,
        query: String,
        replacement: String,
        options: ReplaceOptions,
        dismissed: Vec<MatchAt>,
        scope: Option<ReplaceScope>,
    ) -> Later<ReplacedText> {
        Later::new(async move {
            blocking(move || replace_text(&text, &query, &replacement, &options, &dismissed, scope))
                .await
                .map_err(|e| e.to_string())?
        })
    }

    /// `text` with the match at `line` and UTF-16 `column` replaced; the
    /// match there only (a caret on it, or the selection it makes).
    pub fn at(
        text: String,
        line: u32,
        column: u32,
        query: String,
        replacement: String,
        options: ReplaceOptions,
    ) -> Later<ReplacedText> {
        Later::new(async move {
            blocking(move || replace_at(&text, line, column, &query, &replacement, &options))
                .await
                .map_err(|e| e.to_string())?
        })
    }

    /// The replacement text for each of `hits`, in the same order: what the
    /// Search panel previews in a result.
    pub fn preview(
        hits: Vec<crate::search::SearchHit>,
        query: String,
        replacement: String,
        options: ReplaceOptions,
    ) -> Later<Vec<String>> {
        Later::new(async move {
            blocking(move || previews(&hits, &query, &replacement, &options))
                .await
                .map_err(|e| e.to_string())?
        })
    }

    /// What replacing every match in `files` would do, to name the counts
    /// before the user confirms. Reads each file now, so a file that changed
    /// since the search is skipped and reported.
    pub fn plan(
        root: String,
        files: Vec<ReplaceTarget>,
        query: String,
        replacement: String,
        options: ReplaceOptions,
        max_bytes: f64,
    ) -> Later<ReplacePlan> {
        Later::new(async move {
            blocking(move || plan_files(&root, &files, &query, &replacement, &options, max_bytes))
                .await
                .map_err(|e| e.to_string())?
        })
    }

    /// Replaces every match in `files` and writes the files not open in the
    /// app, keeping their originals under `id` for `undo`. Rejects when the
    /// regex is invalid.
    pub fn commit(
        id: String,
        root: String,
        files: Vec<ReplaceTarget>,
        query: String,
        replacement: String,
        options: ReplaceOptions,
        max_bytes: f64,
    ) -> Later<ReplaceCommit> {
        Later::new(async move {
            blocking(move || {
                commit_files(&id, &root, &files, &query, &replacement, &options, max_bytes)
            })
            .await
            .map_err(|e| e.to_string())?
        })
    }

    /// Puts back the files of replace all `id`, while none changed since.
    pub fn undo(id: String) -> Later<ReplaceUndo> {
        Later::new(async move {
            blocking(move || undo_files(&id))
                .await
                .map_err(|e| e.to_string())?
        })
    }

    /// Forgets replace all `id`'s originals: a replace in one file keeps none.
    pub fn discard(id: String) {
        undos().lock().unwrap().remove(&id);
    }
}

fn regex_for(query: &str, options: &ReplaceOptions) -> Result<Option<Regex>, String> {
    if query.is_empty() {
        return Ok(None);
    }
    let mut pattern = if options.regex {
        query.to_owned()
    } else {
        regex::escape(query)
    };
    if options.whole_word {
        pattern = format!(r"\b(?:{pattern})\b");
    }
    RegexBuilder::new(&pattern)
        .case_insensitive(!options.match_case)
        .multi_line(true)
        .build()
        .map(Some)
        .map_err(|e| e.to_string())
}

/// The bytes at UTF-16 unit `unit` in `line`, or its end.
fn byte_at_utf16(line: &str, unit: usize) -> usize {
    let mut seen = 0;
    for (byte, c) in line.char_indices() {
        if seen >= unit {
            return byte;
        }
        seen += c.len_utf16();
    }
    line.len()
}

fn utf16_len(text: &str) -> usize {
    text.chars().map(char::len_utf16).sum()
}

/// `text`'s characters from UTF-16 units `start` to `end`.
fn slice_utf16(text: &str, start: usize, end: usize) -> &str {
    let from = byte_at_utf16(text, start);
    let to = byte_at_utf16(text, end.max(start));
    &text[from..to.max(from)]
}

/// `replacement` with the case of `matched`: all lowercase follows the
/// match's lower, UPPER or Title form.
fn preserve_case(replacement: &str, matched: &str) -> String {
    let has_cased = replacement.chars().any(|c| c.is_alphabetic());
    if !has_cased {
        return replacement.to_owned();
    }
    let lower = replacement.to_lowercase();
    if replacement != lower {
        // Mixed case in the replacement is the user's own: keep it.
        return replacement.to_owned();
    }
    let match_lower = matched.to_lowercase();
    let match_upper = matched.to_uppercase();
    if matched == match_upper && matched != match_lower {
        return replacement.to_uppercase();
    }
    let mut chars = matched.chars();
    let title = chars
        .next()
        .is_some_and(|first| first.is_uppercase())
        && chars.all(|c| !c.is_uppercase());
    if title {
        let mut out = String::with_capacity(replacement.len());
        for (i, c) in replacement.chars().enumerate() {
            if i == 0 {
                out.extend(c.to_uppercase());
            } else {
                out.push(c);
            }
        }
        return out;
    }
    replacement.to_owned()
}

/// Whether a match from (`start_line`, `start_column`) to (`end_line`,
/// `end_column`), all from 0, is inside `scope`.
fn in_scope(
    scope: Option<ReplaceScope>,
    start_line: u32,
    start_column: usize,
    end_line: u32,
    end_column: usize,
) -> bool {
    let Some(scope) = scope else {
        return true;
    };
    let after_start = start_line > scope.start_line
        || (start_line == scope.start_line && start_column >= scope.start_column as usize);
    let before_end = end_line < scope.end_line
        || (end_line == scope.end_line && end_column <= scope.end_column as usize);
    after_start && before_end
}

/// The start byte of every line of `text` (a line starts after each `\n`).
fn line_starts(text: &str) -> Vec<usize> {
    let mut starts = vec![0];
    for (i, b) in text.bytes().enumerate() {
        if b == b'\n' {
            starts.push(i + 1);
        }
    }
    starts
}

/// The line (from 0) and UTF-16 column of byte `at` in `text`.
fn line_column(text: &str, starts: &[usize], at: usize) -> (u32, u32) {
    let line = starts.partition_point(|&start| start <= at).saturating_sub(1);
    let from = starts[line];
    (line as u32, utf16_len(&text[from..at.min(text.len())]) as u32)
}

/// The replacement of one match of `regex`: its groups expanded, its case
/// kept when asked.
fn replaced_match(
    caps: &regex::Captures,
    replacement: &str,
    options: &ReplaceOptions,
) -> String {
    let expanded = if options.regex {
        let mut out = String::new();
        caps.expand(replacement, &mut out);
        out
    } else {
        replacement.to_owned()
    };
    if options.preserve_case {
        let whole = caps.get(0).map(|m| m.as_str()).unwrap_or("");
        preserve_case(&expanded, whole)
    } else {
        expanded
    }
}

/// `text` with the matches of `regex` replaced: dismissed matches, the scope
/// and an optional single match (at `only`) left alone.
fn replace_matches(
    text: &str,
    regex: &Regex,
    replacement: &str,
    options: &ReplaceOptions,
    dismissed: &HashSet<(u32, u32)>,
    scope: Option<ReplaceScope>,
    only: Option<(u32, u32)>,
) -> ReplacedText {
    let starts = line_starts(text);
    let mut out = String::with_capacity(text.len());
    let mut last = 0;
    let mut count = 0;
    for caps in regex.captures_iter(text) {
        let Some(whole) = caps.get(0) else { continue };
        if whole.start() == whole.end() {
            continue;
        }
        let (line, column) = line_column(text, &starts, whole.start());
        let (end_line, end_column) = line_column(text, &starts, whole.end());
        if !in_scope(scope, line, column as usize, end_line, end_column as usize) {
            continue;
        }
        if dismissed.contains(&(line, column)) {
            continue;
        }
        if let Some((at_line, at_column)) = only {
            if line != at_line || column != at_column {
                continue;
            }
        }
        out.push_str(&text[last..whole.start()]);
        out.push_str(&replaced_match(&caps, replacement, options));
        last = whole.end();
        count += 1;
        if only.is_some() {
            break;
        }
    }
    out.push_str(&text[last..]);
    ReplacedText { text: out, count }
}

fn replace_text(
    text: &str,
    query: &str,
    replacement: &str,
    options: &ReplaceOptions,
    dismissed: &[MatchAt],
    scope: Option<ReplaceScope>,
) -> Result<ReplacedText, String> {
    let Some(regex) = regex_for(query, options)? else {
        return Ok(ReplacedText {
            text: text.to_owned(),
            count: 0,
        });
    };
    let dismissed: HashSet<(u32, u32)> = dismissed.iter().map(|m| (m.line, m.column)).collect();
    Ok(replace_matches(
        text,
        &regex,
        replacement,
        options,
        &dismissed,
        scope,
        None,
    ))
}

fn replace_at(
    text: &str,
    at_line: u32,
    at_column: u32,
    query: &str,
    replacement: &str,
    options: &ReplaceOptions,
) -> Result<ReplacedText, String> {
    let Some(regex) = regex_for(query, options)? else {
        return Ok(ReplacedText {
            text: text.to_owned(),
            count: 0,
        });
    };
    Ok(replace_matches(
        text,
        &regex,
        replacement,
        options,
        &HashSet::new(),
        None,
        Some((at_line, at_column)),
    ))
}

fn previews(
    hits: &[crate::search::SearchHit],
    query: &str,
    replacement: &str,
    options: &ReplaceOptions,
) -> Result<Vec<String>, String> {
    let Some(regex) = regex_for(query, options)? else {
        return Ok(vec![String::new(); hits.len()]);
    };
    Ok(hits
        .iter()
        .map(|hit| {
            let matched = slice_utf16(&hit.text, hit.match_start as usize, hit.match_end as usize);
            let expanded = if options.regex {
                // The hit holds the whole match; its groups are all in it.
                regex
                    .captures(matched)
                    .map(|caps| {
                        let mut out = String::new();
                        caps.expand(replacement, &mut out);
                        out
                    })
                    .unwrap_or_else(|| matched.to_owned())
            } else {
                replacement.to_owned()
            };
            if options.preserve_case {
                preserve_case(&expanded, matched)
            } else {
                expanded
            }
        })
        .collect())
}

/// `meta`'s size and mtime as the search reports them.
fn stamp(meta: &std::fs::Metadata) -> (f64, f64) {
    let mtime_ms = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs_f64() * 1000.0)
        .unwrap_or_default();
    (meta.len() as f64, mtime_ms)
}

fn unchanged(meta: &std::fs::Metadata, size: f64, mtime_ms: f64) -> bool {
    if size < 0.0 || mtime_ms < 0.0 {
        // The search could not read the file, so there is no stamp to check
        // against: it is skipped and reported, never written.
        return false;
    }
    let (now_size, now_mtime) = stamp(meta);
    now_size == size && (now_mtime - mtime_ms).abs() < 1.0
}

/// Why a target has no stamp to check, if it has none.
fn unstamped(target: &ReplaceTarget) -> Option<&'static str> {
    (target.size < 0.0 || target.mtime_ms < 0.0)
        .then_some("could not be read when the search ran")
}

/// A file's identity on disk: the file a rename replaces is still the file
/// whose text was checked only while all of these are the same.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
struct Fingerprint {
    #[cfg(unix)]
    device: u64,
    #[cfg(unix)]
    inode: u64,
    size: u64,
    /// The mtime in nanoseconds: finer than `fs.stat`'s `mtimeMs`.
    mtime_ns: u128,
}

fn fingerprint(meta: &std::fs::Metadata) -> Fingerprint {
    let mtime_ns = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_nanos())
        .unwrap_or_default();
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        Fingerprint {
            device: meta.dev(),
            inode: meta.ino(),
            size: meta.len(),
            mtime_ns,
        }
    }
    #[cfg(not(unix))]
    {
        Fingerprint {
            size: meta.len(),
            mtime_ns,
        }
    }
}

/// `path`'s text without a BOM, and whether it had one.
fn read_text(path: &std::path::Path) -> Result<(String, bool), String> {
    let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
    let bom = bytes.starts_with(&[0xef, 0xbb, 0xbf]);
    let body = if bom { &bytes[3..] } else { &bytes };
    if body.contains(&0) {
        return Err("not a text file".to_owned());
    }
    let text = std::str::from_utf8(body)
        .map_err(|_| "not UTF-8 text".to_owned())?
        .to_owned();
    Ok((text, bom))
}

fn joined(_path: &str, text: &str, bom: bool) -> String {
    if bom {
        format!("\u{feff}{text}")
    } else {
        text.to_owned()
    }
}

fn plan_files(
    root: &str,
    files: &[ReplaceTarget],
    query: &str,
    replacement: &str,
    options: &ReplaceOptions,
    max_bytes: f64,
) -> Result<ReplacePlan, String> {
    if regex_for(query, options)?.is_none() {
        return Ok(ReplacePlan {
            matches: 0,
            files: 0,
            skipped: Vec::new(),
        });
    }
    let mut matches = 0;
    let mut count_files = 0;
    let mut skipped = Vec::new();
    for target in files {
        if let Some(reason) = unstamped(target) {
            skipped.push(ReplaceSkip {
                file: target.file.clone(),
                reason: reason.to_owned(),
            });
            continue;
        }
        let path = std::path::Path::new(root).join(&target.file);
        let meta = match std::fs::metadata(&path) {
            Ok(meta) if meta.is_file() => meta,
            Ok(_) => {
                skipped.push(ReplaceSkip {
                    file: target.file.clone(),
                    reason: "not a file".to_owned(),
                });
                continue;
            }
            Err(e) => {
                skipped.push(ReplaceSkip {
                    file: target.file.clone(),
                    reason: e.to_string(),
                });
                continue;
            }
        };
        if max_bytes >= 0.0 && meta.len() as f64 > max_bytes {
            skipped.push(ReplaceSkip {
                file: target.file.clone(),
                reason: "larger than the search's size limit".to_owned(),
            });
            continue;
        }
        if !unchanged(&meta, target.size, target.mtime_ms) {
            skipped.push(ReplaceSkip {
                file: target.file.clone(),
                reason: "changed on disk since the search".to_owned(),
            });
            continue;
        }
        let Ok((text, _)) = read_text(&path) else {
            skipped.push(ReplaceSkip {
                file: target.file.clone(),
                reason: "not a readable text file".to_owned(),
            });
            continue;
        };
        let replaced = replace_text(&text, query, replacement, options, &target.dismissed, None)?;
        if replaced.count > 0 {
            matches += replaced.count;
            count_files += 1;
        }
    }
    Ok(ReplacePlan {
        matches,
        files: count_files,
        skipped,
    })
}

fn commit_files(
    id: &str,
    root: &str,
    files: &[ReplaceTarget],
    query: &str,
    replacement: &str,
    options: &ReplaceOptions,
    max_bytes: f64,
) -> Result<ReplaceCommit, String> {
    if regex_for(query, options)?.is_none() {
        return Ok(ReplaceCommit {
            matches: 0,
            files: 0,
            skipped: Vec::new(),
            written: 0,
            failed: Vec::new(),
        });
    }
    // Files are independent: write them a few at a time, so thousands of
    // saves do not run one after the other.
    let workers = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4)
        .clamp(1, 8)
        .min(files.len().max(1));
    let chunk = files.len().div_ceil(workers).max(1);
    let mut results: Vec<OneCommit> = Vec::new();
    std::thread::scope(|scope| {
        let mut handles = Vec::new();
        for part in files.chunks(chunk) {
            handles.push(scope.spawn(move || {
                part.iter()
                    .map(|target| commit_one(root, target, query, replacement, options, max_bytes))
                    .collect::<Vec<_>>()
            }));
        }
        for handle in handles {
            match handle.join() {
                Ok(mut part) => results.append(&mut part),
                Err(_) => results.push(OneCommit::Failed(ReplaceSkip {
                    file: String::new(),
                    reason: "a replacement thread stopped".to_owned(),
                })),
            }
        }
    });
    let mut undo = UndoBatch { files: Vec::new() };
    let mut matches = 0;
    let mut count_files = 0;
    let mut skipped = Vec::new();
    let mut failed = Vec::new();
    for result in results {
        match result {
            OneCommit::Written { count, file } => {
                matches += count;
                count_files += 1;
                undo.files.push(file);
            }
            OneCommit::Skipped(skip) => skipped.push(skip),
            OneCommit::Failed(skip) => failed.push(skip),
        }
    }
    let written = undo.files.len() as u32;
    if written > 0 {
        undos().lock().unwrap().insert(id.to_owned(), undo);
    }
    Ok(ReplaceCommit {
        matches,
        files: count_files,
        skipped,
        written,
        failed,
    })
}

/// Writes `text` over `path` when the file still has `expected`'s size and
/// mtime, as a temporary file renamed over it. Unlike a manual save it does
/// not wait for the disk: a replace all writes many files, and the check
/// right before the rename keeps a file another program changed.
fn write_replacement(path: &str, text: &str, expected: Expected) -> Result<Option<(f64, f64)>, String> {
    use std::io::Write;
    let target = std::fs::canonicalize(path).map_err(|e| e.to_string())?;
    let meta = std::fs::metadata(&target).map_err(|e| e.to_string())?;
    if !meta.is_file() {
        return Err(format!("{path} is not a file"));
    }
    if !expected.matches(&meta) {
        return Ok(None);
    }
    // What the file is at this point: the rename may replace this and nothing
    // else.
    let before = fingerprint(&meta);
    let dir = target
        .parent()
        .ok_or_else(|| format!("{path} has no directory"))?;
    let name = target
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let unique = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or_default();
    let temp = dir.join(format!(".{name}.comonad-{}-{unique}.tmp", std::process::id()));
    let written = (|| -> std::io::Result<()> {
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)?;
        file.write_all(text.as_bytes())?;
        drop(file);
        std::fs::set_permissions(&temp, meta.permissions())
    })();
    if let Err(e) = written {
        let _ = std::fs::remove_file(&temp);
        return Err(e.to_string());
    }
    // The file may have changed while the new text was written: stat it again
    // right before the rename, and compare device, inode, size and nanosecond
    // mtime with what was checked above. This is as close to the rename as a
    // plain rename allows; the instant between this stat and the rename is an
    // accepted window, as it is for a manual save (docs/decisions.md).
    let after = std::fs::metadata(&target).is_ok_and(|now| fingerprint(&now) == before);
    if !after {
        let _ = std::fs::remove_file(&temp);
        return Ok(None);
    }
    if let Err(e) = std::fs::rename(&temp, &target) {
        let _ = std::fs::remove_file(&temp);
        return Err(e.to_string());
    }
    let meta = std::fs::metadata(&target).map_err(|e| e.to_string())?;
    Ok(Some(stamp(&meta)))
}

enum OneCommit {
    Written { count: u32, file: UndoFile },
    Skipped(ReplaceSkip),
    Failed(ReplaceSkip),
}

fn commit_one(
    root: &str,
    target: &ReplaceTarget,
    query: &str,
    replacement: &str,
    options: &ReplaceOptions,
    max_bytes: f64,
) -> OneCommit {
    let path = std::path::Path::new(root).join(&target.file);
    let path_text = path.to_string_lossy().into_owned();
    if let Some(reason) = unstamped(target) {
        return OneCommit::Skipped(ReplaceSkip {
            file: target.file.clone(),
            reason: reason.to_owned(),
        });
    }
    let meta = match std::fs::metadata(&path) {
        Ok(meta) if meta.is_file() => meta,
        Ok(_) => {
            return OneCommit::Skipped(ReplaceSkip {
                file: target.file.clone(),
                reason: "not a file".to_owned(),
            });
        }
        Err(e) => {
            return OneCommit::Skipped(ReplaceSkip {
                file: target.file.clone(),
                reason: e.to_string(),
            });
        }
    };
    if max_bytes >= 0.0 && meta.len() as f64 > max_bytes {
        return OneCommit::Skipped(ReplaceSkip {
            file: target.file.clone(),
            reason: "larger than the search's size limit".to_owned(),
        });
    }
    if !unchanged(&meta, target.size, target.mtime_ms) {
        return OneCommit::Skipped(ReplaceSkip {
            file: target.file.clone(),
            reason: "changed on disk since the search".to_owned(),
        });
    }
    let (text, bom) = match read_text(&path) {
        Ok(found) => found,
        Err(reason) => {
            return OneCommit::Skipped(ReplaceSkip {
                file: target.file.clone(),
                reason,
            });
        }
    };
    let replaced = match replace_text(&text, query, replacement, options, &target.dismissed, None) {
        Ok(replaced) => replaced,
        Err(reason) => {
            return OneCommit::Failed(ReplaceSkip {
                file: target.file.clone(),
                reason,
            });
        }
    };
    if replaced.count == 0 {
        return OneCommit::Skipped(ReplaceSkip {
            file: target.file.clone(),
            reason: "no matches left".to_owned(),
        });
    }
    let written = joined(&path_text, &replaced.text, bom);
    let (size, mtime_ms) = stamp(&meta);
    match write_replacement(&path_text, &written, Expected { size, mtime_ms }) {
        Ok(Some((new_size, new_mtime))) => OneCommit::Written {
            count: replaced.count,
            file: UndoFile {
                path: path_text,
                original: text,
                bom,
                size: new_size,
                mtime_ms: new_mtime,
            },
        },
        Ok(None) => OneCommit::Skipped(ReplaceSkip {
            file: target.file.clone(),
            reason: "changed on disk while it was replaced".to_owned(),
        }),
        Err(reason) => OneCommit::Failed(ReplaceSkip {
            file: target.file.clone(),
            reason,
        }),
    }
}

fn undo_files(id: &str) -> Result<ReplaceUndo, String> {
    let mut map = undos().lock().unwrap();
    let Some(batch) = map.remove(id) else {
        return Ok(ReplaceUndo {
            undone: 0,
            changed: Vec::new(),
        });
    };
    // Check every file before writing any: one changed since, and "Undo
    // replace all" leaves them all as they are and says which changed.
    let mut changed = Vec::new();
    for file in &batch.files {
        let path = std::path::Path::new(&file.path);
        let meta = match std::fs::metadata(path) {
            Ok(meta) if meta.is_file() => meta,
            _ => {
                changed.push(file.path.clone());
                continue;
            }
        };
        if !unchanged(&meta, file.size, file.mtime_ms) {
            changed.push(file.path.clone());
        }
    }
    if !changed.is_empty() {
        map.insert(id.to_owned(), batch);
        return Ok(ReplaceUndo { undone: 0, changed });
    }
    let mut undone = 0;
    let mut changed = Vec::new();
    for file in &batch.files {
        let text = joined(&file.path, &file.original, file.bom);
        match write_replacement(
            &file.path,
            &text,
            Expected {
                size: file.size,
                mtime_ms: file.mtime_ms,
            },
        ) {
            Ok(Some(_)) => undone += 1,
            _ => changed.push(file.path.clone()),
        }
    }
    if !changed.is_empty() {
        map.insert(id.to_owned(), batch);
    }
    Ok(ReplaceUndo { undone, changed })
}
