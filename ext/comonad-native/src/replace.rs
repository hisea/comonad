//! Replace in one text: the open file's find bar. The matcher is Rust's
//! `regex`, the same syntax and replacement groups as the editor's find
//! (`$1`, `${name}`); preserve case follows the matched text, and a scope
//! (find in selection) keeps the replacement there. Matching and building
//! the new text run here, off the UI thread; the file itself is never
//! written: the code view takes the new text as an unsaved edit.

use nsh_core::prelude::*;
use regex::{Regex, RegexBuilder};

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

/// Where a replacement's matches must lie: from the start of a line and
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

/// Replacing in one text, for the open file.
#[module]
pub struct Replace;

#[module]
impl Replace {
    /// `text` with every match of `query` replaced, and only matches inside
    /// `scope` when it is given. `$1` and `${name}` refer to a regular
    /// expression's groups. Rejects when the regex is invalid.
    pub fn text(
        text: String,
        query: String,
        replacement: String,
        options: ReplaceOptions,
        scope: Option<ReplaceScope>,
    ) -> Later<ReplacedText> {
        Later::new(async move {
            blocking(move || replace_text(&text, &query, &replacement, &options, scope))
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

fn utf16_len(text: &str) -> usize {
    text.chars().map(char::len_utf16).sum()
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
fn replaced_match(caps: &regex::Captures, replacement: &str, options: &ReplaceOptions) -> String {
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

/// `text` with the matches of `regex` replaced: the scope and an optional
/// single match (at `only`) left alone.
fn replace_matches(
    text: &str,
    regex: &Regex,
    replacement: &str,
    options: &ReplaceOptions,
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
    scope: Option<ReplaceScope>,
) -> Result<ReplacedText, String> {
    let Some(regex) = regex_for(query, options)? else {
        return Ok(ReplacedText {
            text: text.to_owned(),
            count: 0,
        });
    };
    Ok(replace_matches(text, &regex, replacement, options, scope, None))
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
        None,
        Some((at_line, at_column)),
    ))
}
