//! Search in file contents, for the Search panel (cmd+shift+F).
//!
//! The panel searches in one of two ways. Exact and regular-expression
//! searches ask `git grep` for the matching lines; outside a repository the
//! same text is read here and searched line by line. Fuzzy searches take the
//! lines `git grep` found for a prefilter term and score them with Quick
//! Open's scoring. Parsing git's NUL-separated output, matching, scoring and
//! filtering paths all run here, off the engine thread: a repository has tens
//! of thousands of lines and paths, and the TSX side runs in an interpreter.

use nsh_core::prelude::*;
use regex::{Regex, RegexBuilder};

/// The most matches a search shows (the caller asks for one more, to know
/// that there are more).
pub const HIT_LIMIT: usize = 2_000;

/// A match in a file, ready for the Search panel and the code view.
#[derive(Clone, Debug, JsObject)]
pub struct SearchHit {
    /// The file's path in the open folder, "/" separated; empty for a text.
    pub file: String,
    /// The line, from 0.
    pub line: u32,
    /// The line's text, cut to a short snippet around the match.
    pub text: String,
    /// Where the match starts in `text`, in UTF-16 units.
    pub match_start: u32,
    /// Where the match ends in `text`, not included, in UTF-16 units.
    pub match_end: u32,
    /// Where the match starts in the whole line, in UTF-16 units: where the
    /// code view selects it.
    pub column: u32,
    /// The match's length in the whole line, in UTF-16 units.
    pub length: u32,
    /// The fuzzy score: higher is better; 0 for exact and regex matches.
    pub score: f64,
}

/// A file a search read, for the replacement that may follow: the size and
/// mtime of the open file handle it read, and how many matches it found. A
/// replacement checks that stamp before it writes, so the file it checks is
/// the very file whose text the search read.
#[derive(Clone, Debug, JsObject)]
pub struct FileRead {
    pub file: String,
    /// The size and mtime (as `fs.stat`'s `mtimeMs`) of the file it read.
    /// Negative when it could not be read as text (missing, binary, over the
    /// size limit): a replacement leaves such a file alone.
    pub size: f64,
    pub mtime_ms: f64,
    /// How many matches the file has.
    pub matches: u32,
}

/// A fuzzy line's score and the places its query matched, in UTF-16 units.
#[derive(Clone, Debug, JsObject)]
pub struct FuzzyLine {
    /// Higher is better.
    pub score: f64,
    /// The matched columns, in order and without repeats.
    pub positions: Vec<u32>,
}

/// How an exact search matches.
#[derive(Clone, Copy, Debug, JsObject)]
pub struct SearchOptions {
    /// Match only text of the same case.
    pub match_case: bool,
    /// Match only whole words.
    pub whole_word: bool,
    /// The query is a regular expression.
    pub regex: bool,
}

/// The fuzzy, exact and regex search the panel needs.
#[module]
pub struct Search;

#[module]
impl Search {
    /// The exact matches in `git grep -n -I --column --no-color -z` output.
    /// `query` is fixed text unless `options.regex`, and `options` applies
    /// as in the code view's find. Rejects when a regex is invalid.
    pub fn grep_exact(output: String, query: String, options: SearchOptions, limit: u32) -> Later<Vec<SearchHit>> {
        Later::new(async move {
            blocking(move || grep_exact(&output, &query, &options, limit as usize))
                .await
                .map_err(|e| e.to_string())?
        })
    }

    /// The best fuzzy matches in `git grep -n -I --column --no-color -z`
    /// output, best first. `query`'s space-separated terms must all appear in
    /// a line, in any order; each term's characters must appear in order.
    pub fn grep_fuzzy(output: String, query: String, match_case: bool, limit: u32) -> Later<Vec<SearchHit>> {
        Later::new(async move {
            blocking(move || grep_fuzzy(&output, &query, match_case, limit as usize))
                .await
                .map_err(|e| e.to_string())?
        })
    }

    /// The exact matches in a text, with `file` left empty.
    pub fn text_exact(text: String, query: String, options: SearchOptions, limit: u32) -> Later<Vec<SearchHit>> {
        Later::new(async move {
            blocking(move || text_exact(&text, &query, &options, limit as usize))
                .await
                .map_err(|e| e.to_string())?
        })
    }

    /// The best fuzzy matches in a text, best first, with `file` left empty.
    pub fn text_fuzzy(text: String, query: String, match_case: bool, limit: u32) -> Later<Vec<SearchHit>> {
        Later::new(async move {
            blocking(move || text_fuzzy(&text, &query, match_case, limit as usize))
                .await
                .map_err(|e| e.to_string())?
        })
    }

    /// How `query` matches `line` fuzzily, or `None`; for the fuzzy matcher's
    /// tests and for callers that have a line at hand.
    pub fn fuzzy_line(query: String, line: String, match_case: bool) -> Later<Option<FuzzyLine>> {
        Later::new(async move {
            let terms = compile_terms(&query, match_case).map_err(|e| e.to_string())?;
            Ok::<_, String>(fuzzy_match(&line, &terms, match_case).map(|(score, positions)| FuzzyLine {
                score,
                positions: utf16_columns(&line, &positions),
            }))
        })
    }

    /// Keeps the best `limit` fuzzy matches, best first. The fallback walk
    /// prunes the matches it has read so far with it.
    pub fn top_hits(hits: Vec<SearchHit>, limit: u32) -> Later<Vec<SearchHit>> {
        Later::new(async move {
            let mut hits = blocking(move || {
                let mut hits = hits;
                sort_fuzzy(&mut hits);
                hits.truncate(limit as usize);
                hits
            })
            .await
            .map_err(|e| e.to_string())?;
            hits.shrink_to_fit();
            Ok::<_, String>(hits)
        })
    }

    /// The files of `paths` that `include` keeps and `exclude` drops. A
    /// pattern without "/" matches a file's name anywhere in the folder; one
    /// with "/" matches the path from the folder. `*` and `?` do not cross
    /// "/", `**` does, and `[abc]`, `[a-z]` and `[!a-z]` are classes.
    pub fn filter_paths(paths: Vec<String>, include: Vec<String>, exclude: Vec<String>) -> Later<Vec<String>> {
        Later::new(async move {
            let paths = blocking(move || {
                paths
                    .into_iter()
                    .filter(|path| {
                        (include.is_empty() || include.iter().any(|p| glob_path(p, path)))
                            && !exclude.iter().any(|p| glob_path(p, path))
                    })
                    .collect::<Vec<_>>()
            })
            .await
            .map_err(|e| e.to_string())?;
            Ok::<_, String>(paths)
        })
    }

    /// How many files `git grep -l -z` output names, for choosing the rarest
    /// prefilter term.
    pub fn grep_path_count(output: String) -> Later<u32> {
        Later::new(async move {
            Ok::<_, String>(output.split('\0').filter(|part| !part.is_empty()).count() as u32)
        })
    }

    /// The files `git grep -l -z` output names, in order.
    pub fn grep_paths(output: String) -> Later<Vec<String>> {
        Later::new(async move {
            Ok::<_, String>(
                output
                    .split('\0')
                    .filter(|part| !part.is_empty())
                    .map(|path| path.replace('\\', "/"))
                    .collect(),
            )
        })
    }

    /// Reads `files` under `root` here, rather than by `git grep`, and counts
    /// each one's matches of `query`: the size and mtime come from the open
    /// file handle the text is read through, so a replacement can tell that the
    /// file did not change since the search read it. A file that cannot be read
    /// as text (missing, binary, over `max_bytes`) has a negative stamp and no
    /// matches.
    pub fn file_reads(
        root: String,
        files: Vec<String>,
        query: String,
        options: SearchOptions,
        max_bytes: f64,
    ) -> Later<Vec<FileRead>> {
        Later::new(async move {
            blocking(move || file_reads_in(&root, &files, &query, &options, max_bytes))
                .await
                .map_err(|e| e.to_string())?
        })
    }

    /// The files of `paths` at most `max_bytes` large, for skipping large files
    /// before a git grep's output reaches the result cap.
    pub fn small_paths(root: String, paths: Vec<String>, max_bytes: f64) -> Later<Vec<String>> {
        Later::new(async move {
            let kept = blocking(move || {
                paths
                    .into_iter()
                    .filter(|path| {
                        std::fs::metadata(std::path::Path::new(&root).join(path)).is_ok_and(|meta| {
                            meta.is_file() && meta.len() as f64 <= max_bytes
                        })
                    })
                    .collect::<Vec<_>>()
            })
            .await
            .map_err(|e| e.to_string())?;
            Ok::<_, String>(kept)
        })
    }
}

/// A line of parsed `git grep -z --column` output.
struct GrepLine {
    file: String,
    line: u32,
    /// The 1-based byte offset git reported.
    column: usize,
    text: String,
}

/// Parses `git grep -n --column -z` output. Git ends a path, line number and
/// column with NUL, then prints the matching line and a newline; the next
/// record's path follows that newline directly.
fn parse_grep(output: &str) -> Vec<GrepLine> {
    let parts: Vec<&str> = output.split('\0').collect();
    let mut lines = Vec::new();
    let mut i = 0;
    let mut file: Option<String> = None;
    while i < parts.len() {
        let current = match file.take() {
            Some(path) => path,
            None => {
                let path = parts[i];
                i += 1;
                path.to_owned()
            }
        };
        if current.is_empty() {
            i += 1;
            continue;
        }
        let (Some(number), Some(column), Some(rest)) = (parts.get(i), parts.get(i + 1), parts.get(i + 2)) else {
            break;
        };
        i += 3;
        let (text, next) = match rest.rfind('\n') {
            Some(at) => (&rest[..at], &rest[at + 1..]),
            None => (*rest, ""),
        };
        let number = number.parse::<u32>().unwrap_or(1).saturating_sub(1);
        let column = column.parse::<usize>().unwrap_or(1).saturating_sub(1);
        lines.push(GrepLine {
            file: current.replace('\\', "/"),
            line: number,
            column,
            text: text.strip_suffix('\r').unwrap_or(text).to_owned(),
        });
        if !next.is_empty() {
            file = Some(next.replace('\\', "/"));
        }
    }
    lines
}

/// A term of a fuzzy query, as its characters.
struct FuzzyTerm {
    chars: Vec<char>,
    lower: String,
}

fn compile_terms(query: &str, _match_case: bool) -> Result<Vec<FuzzyTerm>, String> {
    Ok(query
        .split_whitespace()
        .map(|term| FuzzyTerm {
            chars: term.chars().collect(),
            lower: term.to_lowercase(),
        })
        .collect())
}

/// Whether `line` holds `term`'s characters in order, and where: the first
/// possible place for each, as Quick Open's matcher does.
fn subsequence(line: &[char], term: &[char], match_case: bool) -> Option<Vec<usize>> {
    let mut positions = Vec::with_capacity(term.len());
    let mut at = 0;
    for wanted in term {
        let mut found = None;
        for (i, c) in line.iter().enumerate().skip(at) {
            let same = if match_case {
                c == wanted
            } else if c.is_ascii() && wanted.is_ascii() {
                c.eq_ignore_ascii_case(wanted)
            } else {
                c.to_lowercase().eq(wanted.to_lowercase())
            };
            if same {
                found = Some(i);
                break;
            }
        }
        let found = found?;
        positions.push(found);
        at = found + 1;
    }
    Some(positions)
}

/// The exact matcher of a query.
fn exact_regex(query: &str, options: &SearchOptions) -> Result<Regex, String> {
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
        .build()
        .map_err(|e| e.to_string())
}

/// Every match of `regex` in `line`, from byte `column` when it has one
/// (else from the start), as byte ranges. A match that starts before git's
/// column is found again from the line's start, as the first one is there.
fn find_all_from(regex: &Regex, line: &str, column: Option<usize>) -> Vec<(usize, usize)> {
    fn collect(regex: &Regex, line: &str, from: usize) -> Vec<(usize, usize)> {
        let mut out = Vec::new();
        let mut at = from.min(line.len());
        while at <= line.len() {
            let Some(found) = regex.find(&line[at..]) else { break };
            let start = at + found.start();
            let end = at + found.end();
            out.push((start, end));
            if end == start {
                // An empty match: step past its character.
                let next = line[start..].chars().next().map(char::len_utf8).unwrap_or(1);
                at = start + next;
            } else {
                at = end;
            }
        }
        out
    }
    let start = column.unwrap_or(0).min(line.len());
    let start = (0..=start).rev().find(|&i| line.is_char_boundary(i)).unwrap_or(0);
    let mut found = collect(regex, line, start);
    if found.is_empty() && start > 0 {
        found = collect(regex, line, 0);
    }
    found
}

fn grep_exact(output: &str, query: &str, options: &SearchOptions, limit: usize) -> Result<Vec<SearchHit>, String> {
    let regex = exact_regex(query, options)?;
    let mut hits = Vec::new();
    'records: for record in parse_grep(output) {
        for (start, end) in find_all_from(&regex, &record.text, Some(record.column)) {
            if hits.len() >= limit {
                break 'records;
            }
            hits.push(hit(&record.file, record.line, &record.text, start, end, 0.0));
        }
    }
    hits.sort_by(|a, b| {
        a.file
            .cmp(&b.file)
            .then(a.line.cmp(&b.line))
            .then(a.column.cmp(&b.column))
    });
    hits.truncate(limit);
    Ok(hits)
}

fn text_exact(text: &str, query: &str, options: &SearchOptions, limit: usize) -> Result<Vec<SearchHit>, String> {
    let regex = exact_regex(query, options)?;
    let mut hits = Vec::new();
    'lines: for (line_number, line) in text.split('\n').enumerate() {
        for (start, end) in find_all_from(&regex, line, None) {
            if hits.len() >= limit {
                break 'lines;
            }
            hits.push(hit("", line_number as u32, line, start, end, 0.0));
        }
    }
    Ok(hits)
}

/// `meta`'s mtime in milliseconds since the epoch, as `fs.stat`'s `mtimeMs`.
fn mtime_ms(meta: &std::fs::Metadata) -> f64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs_f64() * 1000.0)
        .unwrap_or_default()
}

/// Reads `files` under `root` and counts each one's matches of `query`, with
/// the stamp of the handle it read them through.
fn file_reads_in(
    root: &str,
    files: &[String],
    query: &str,
    options: &SearchOptions,
    max_bytes: f64,
) -> Result<Vec<FileRead>, String> {
    let regex = exact_regex(query, options)?;
    Ok(files
        .iter()
        .map(|file| file_read(root, file, &regex, max_bytes))
        .collect())
}

/// One file, read through one open handle whose stamp and text give its
/// matches; a file that cannot be read as text has a negative stamp.
fn file_read(root: &str, file: &str, regex: &Regex, max_bytes: f64) -> FileRead {
    let mut found = FileRead {
        file: file.to_owned(),
        size: -1.0,
        mtime_ms: -1.0,
        matches: 0,
    };
    let path = std::path::Path::new(root).join(file);
    let Ok(mut handle) = std::fs::File::open(&path) else {
        return found;
    };
    // The stamp comes from the handle the text is read through, before the
    // read: what a replacement checks is the file this search read.
    let Ok(meta) = handle.metadata() else {
        return found;
    };
    if !meta.is_file() || (max_bytes >= 0.0 && meta.len() as f64 > max_bytes) {
        return found;
    }
    let mut text = String::new();
    if std::io::Read::read_to_string(&mut handle, &mut text).is_err() || text.contains('\0') {
        return found;
    }
    found.size = meta.len() as f64;
    found.mtime_ms = mtime_ms(&meta);
    for line in text.split('\n') {
        found.matches = found
            .matches
            .saturating_add(find_all_from(regex, line, None).len() as u32);
    }
    found
}

fn grep_fuzzy(output: &str, query: &str, match_case: bool, limit: usize) -> Result<Vec<SearchHit>, String> {
    let terms = compile_terms(query, match_case)?;
    if terms.is_empty() {
        return Ok(Vec::new());
    }
    let mut hits = Vec::new();
    for record in parse_grep(output) {
        if let Some((score, positions)) = fuzzy_match(&record.text, &terms, match_case) {
            let first = positions.first().copied().unwrap_or(0);
            let last = positions.last().copied().unwrap_or(first);
            let start = byte_at_char(&record.text, first);
            let end = byte_at_char(&record.text, last + 1);
            hits.push(hit(&record.file, record.line, &record.text, start, end, score));
        }
    }
    sort_fuzzy(&mut hits);
    hits.truncate(limit);
    Ok(hits)
}

fn text_fuzzy(text: &str, query: &str, match_case: bool, limit: usize) -> Result<Vec<SearchHit>, String> {
    let terms = compile_terms(query, match_case)?;
    if terms.is_empty() {
        return Ok(Vec::new());
    }
    let mut hits = Vec::new();
    for (line_number, line) in text.split('\n').enumerate() {
        if let Some((score, positions)) = fuzzy_match(line, &terms, match_case) {
            let first = positions.first().copied().unwrap_or(0);
            let last = positions.last().copied().unwrap_or(first);
            let start = byte_at_char(line, first);
            let end = byte_at_char(line, last + 1);
            hits.push(hit("", line_number as u32, line, start, end, score));
        }
    }
    sort_fuzzy(&mut hits);
    hits.truncate(limit);
    Ok(hits)
}

/// The fuzzy score and matched character positions of `line`, when every term
/// is in it. Terms may match in any order; a term's characters in order.
fn fuzzy_match(line: &str, terms: &[FuzzyTerm], match_case: bool) -> Option<(f64, Vec<usize>)> {
    if terms.is_empty() {
        return None;
    }
    let chars: Vec<char> = line.chars().collect();
    let lower = line.to_lowercase();
    let mut score = 0.0;
    let mut all = Vec::new();
    for term in terms {
        let positions = subsequence(&chars, &term.chars, match_case)?;
        score += score_positions(&chars, term, &positions);
        score += finish_term(&lower, term);
        all.extend(positions);
    }
    all.sort_unstable();
    all.dedup();
    Some((score, all))
}

// Quick Open's scoring constants (`src/search/fuzzy.ts`). A line has no file
// name of its own, so every matched character is in the "name".
const EXACT_PATH: f64 = 2_000_000.0;
const NAME_PREFIX: f64 = 250.0;
const NAME_CLOSENESS: f64 = 20.0;
const ALL_IN_NAME: f64 = 80.0;
const NAME_START: f64 = 60.0;
const BOUNDARY_NAME: f64 = 30.0;
const CAMEL_NAME: f64 = 25.0;
const NAME_CHAR: f64 = 4.0;
const CONSECUTIVE: f64 = 10.0;
const RUN_STEP: f64 = 2.0;
const MAX_RUN_BONUS: i32 = 4;
const MAX_GAP_PENALTY: i32 = 10;

fn is_lower(c: char) -> bool {
    c.is_ascii_lowercase()
}

fn is_digit(c: char) -> bool {
    c.is_ascii_digit()
}

fn is_upper(c: char) -> bool {
    c.is_ascii_uppercase()
}

/// Quick Open's `scorePositions`, with the line as the path.
fn score_positions(line: &[char], term: &FuzzyTerm, positions: &[usize]) -> f64 {
    let query = &term.chars;
    let mut score = 0.0;
    let mut previous: Option<usize> = None;
    let mut run = 0;
    for (i, &p) in positions.iter().enumerate() {
        if p >= line.len() {
            continue;
        }
        score += 1.0;
        if p == 0 {
            score += NAME_START;
        } else {
            let before = line[p - 1];
            if matches!(before, '/' | '\\' | '_' | '-' | '.' | ' ') {
                score += BOUNDARY_NAME;
            }
        }
        let c = line[p];
        if is_upper(c) {
            let camel = if p == 0 {
                false
            } else {
                let before = line[p - 1];
                is_lower(before)
                    || is_digit(before)
                    || (is_upper(before) && line.get(p + 1).is_some_and(|next| is_lower(*next)))
            };
            if camel {
                score += CAMEL_NAME;
            }
        }
        score += NAME_CHAR;
        if query.get(i) == Some(&c) {
            score += 1.0;
        }
        if let Some(previous) = previous {
            let gap = p.saturating_sub(previous + 1);
            if gap == 0 {
                run += 1;
                score += CONSECUTIVE + f64::from(run.min(MAX_RUN_BONUS)) * RUN_STEP;
            } else {
                run = 0;
                score -= f64::from(gap.min(MAX_GAP_PENALTY as usize) as i32);
            }
        }
        previous = Some(p);
    }
    score
}

/// Quick Open's `finish`: an exact or prefix line match scores higher.
fn finish_term(lower_line: &str, term: &FuzzyTerm) -> f64 {
    if lower_line == term.lower {
        return EXACT_PATH;
    }
    if lower_line.starts_with(&term.lower) {
        let line_len = lower_line.chars().count() as f64;
        let term_len = term.lower.chars().count() as f64;
        return NAME_PREFIX + (NAME_CLOSENESS - (line_len - term_len)).max(0.0);
    }
    // Every position is in the line, which is a line's whole "file name".
    ALL_IN_NAME
}

fn sort_fuzzy(hits: &mut [SearchHit]) {
    hits.sort_by(|a, b| {
        b.score
            .partial_cmp(&a.score)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then(a.file.cmp(&b.file))
            .then(a.line.cmp(&b.line))
            .then(a.column.cmp(&b.column))
    });
}

/// The byte offset of character `index` (or the end).
fn byte_at_char(text: &str, index: usize) -> usize {
    text.char_indices()
        .nth(index)
        .map(|(byte, _)| byte)
        .unwrap_or(text.len())
}

fn utf16_columns(line: &str, positions: &[usize]) -> Vec<u32> {
    let mut columns = Vec::with_capacity(positions.len());
    let mut char_index = 0;
    let mut column = 0u32;
    let mut at = 0;
    for (byte, c) in line.char_indices() {
        while positions.get(at) == Some(&char_index) {
            columns.push(column);
            at += 1;
        }
        char_index += 1;
        column += c.len_utf16() as u32;
        if at >= positions.len() {
            break;
        }
        let _ = byte;
    }
    while positions.get(at) == Some(&char_index) {
        columns.push(column);
        at += 1;
    }
    columns
}

/// A hit for the match `start..end` (byte offsets) in `line`, with a snippet
/// around it.
fn hit(file: &str, line_number: u32, line: &str, start: usize, end: usize, score: f64) -> SearchHit {
    const SNIPPET_CHARS: usize = 240;
    let chars: Vec<char> = line.chars().collect();
    let start_char = line[..start.min(line.len())].chars().count();
    let end_char = line[..end.min(line.len())].chars().count().max(start_char);
    let match_len = end_char.saturating_sub(start_char);
    let mut from = if match_len > SNIPPET_CHARS {
        start_char
    } else {
        start_char.saturating_sub(80)
    };
    let mut to = (from + SNIPPET_CHARS).min(chars.len());
    if start_char >= to {
        from = start_char;
        to = (from + SNIPPET_CHARS).min(chars.len());
    }
    let prefix = from > 0;
    let suffix = to < chars.len();
    let prefix_units = usize::from(prefix);
    let mut text = String::new();
    if prefix {
        text.push('…');
    }
    text.extend(chars[from..to].iter());
    if suffix {
        text.push('…');
    }
    let clipped_start = start_char.max(from).min(to);
    let clipped_end = end_char.max(clipped_start).min(to);
    SearchHit {
        file: file.to_owned(),
        line: line_number,
        text,
        match_start: (prefix_units + utf16_len(&chars[from..clipped_start])) as u32,
        match_end: (prefix_units + utf16_len(&chars[from..clipped_end])) as u32,
        column: utf16_len(&chars[..start_char]) as u32,
        length: utf16_len(&chars[start_char..end_char]) as u32,
        score,
    }
}

/// The number of UTF-16 units `chars` takes, as TSX strings count their offsets.
fn utf16_len(chars: &[char]) -> usize {
    chars.iter().map(|c| c.len_utf16()).sum()
}

/// `pattern` against `path`; see `Search.filter_paths`.
fn glob_path(pattern: &str, path: &str) -> bool {
    let pattern_owned = pattern.contains('\\').then(|| pattern.replace('\\', "/"));
    let pattern = pattern_owned.as_deref().unwrap_or(pattern);
    let pattern = pattern.strip_prefix("./").unwrap_or(pattern);
    let path_owned = path.contains('\\').then(|| path.replace('\\', "/"));
    let path = path_owned.as_deref().unwrap_or(path);
    if pattern.is_empty() {
        return false;
    }
    let has_slash = pattern.contains('/');
    let has_magic = pattern.contains(['*', '?', '[']);
    if !has_slash {
        if !has_magic {
            // A bare name keeps the file of that name, or everything under a
            // folder of that name, wherever it is.
            return path == pattern
                || path.ends_with(&format!("/{pattern}"))
                || path.starts_with(&format!("{pattern}/"))
                || path.contains(&format!("/{pattern}/"));
        }
        let name = path.rsplit('/').next().unwrap_or(path);
        return glob(pattern.as_bytes(), name.as_bytes());
    }
    let pattern_owned = pattern.ends_with('/').then(|| format!("{pattern}**"));
    let pattern = pattern_owned.as_deref().unwrap_or(pattern);
    glob(pattern.as_bytes(), path.as_bytes())
}

/// A wildcard match: `*` and `?` stay within a path component, `**` crosses
/// them, and `[...]` is a class (`[!...]` or `[^...]` negates it).
fn glob(pattern: &[u8], text: &[u8]) -> bool {
    // `**/` may stand for no directories at all, as it does in git's globs.
    if let Some(rest) = pattern.strip_prefix(b"**/") {
        if glob(rest, text) {
            return true;
        }
    }
    let (mut p, mut t) = (0, 0);
    let mut star: Option<(usize, usize, bool)> = None;
    while t < text.len() {
        if p < pattern.len() {
            match pattern[p] {
                b'*' => {
                    let double = pattern.get(p + 1) == Some(&b'*');
                    let next = if double { p + 2 } else { p + 1 };
                    star = Some((next, t, double));
                    p = next;
                    continue;
                }
                b'?' if text[t] != b'/' => {
                    p += 1;
                    t += 1;
                    continue;
                }
                b'[' => {
                    if let Some((end, matched)) = class(pattern, p, text[t]) {
                        if matched {
                            p = end;
                            t += 1;
                            continue;
                        }
                    }
                }
                b'\\' if p + 1 < pattern.len() && pattern[p + 1] == text[t] => {
                    p += 2;
                    t += 1;
                    continue;
                }
                literal if literal == text[t] => {
                    p += 1;
                    t += 1;
                    continue;
                }
                _ => {}
            }
        }
        if let Some((next, at, double)) = star {
            if !double && text[at] == b'/' {
                return false;
            }
            star = Some((next, at + 1, double));
            p = next;
            t = at + 1;
            continue;
        }
        return false;
    }
    while p < pattern.len() && pattern[p] == b'*' {
        p += 1;
    }
    p == pattern.len()
}

/// The end and result of a character class at `start`, if it is one.
fn class(pattern: &[u8], start: usize, c: u8) -> Option<(usize, bool)> {
    let mut i = start + 1;
    let negated = matches!(pattern.get(i), Some(b'!') | Some(b'^'));
    if negated {
        i += 1;
    }
    let mut matched = false;
    let mut first = true;
    while i < pattern.len() {
        if pattern[i] == b']' && !first {
            return Some((i + 1, matched != negated));
        }
        first = false;
        if i + 2 < pattern.len() && pattern[i + 1] == b'-' && pattern[i + 2] != b']' {
            if pattern[i] <= c && c <= pattern[i + 2] {
                matched = true;
            }
            i += 3;
        } else {
            if pattern[i] == c {
                matched = true;
            }
            i += 1;
        }
    }
    None
}
