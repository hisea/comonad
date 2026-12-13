//! What vim mode does over a whole file: search (`/`, `?`, `n`, `*`),
//! `:s`, `:g`, `:sort` and `=`. All of it runs off the UI thread. The app
//! hands a session the editor's text once after each change, and every
//! question after it is answered from that copy. Nothing here touches a file:
//! the app takes a result as an unsaved edit of the open one.

use nsh_core::prelude::*;
use regex::{Regex, RegexBuilder};
use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};

/// The most matches handed back at once.
const MATCH_LIMIT: usize = 100_000;

/// A file's text and where its lines start (bytes).
struct Doc {
    text: String,
    starts: Vec<usize>,
}

impl Doc {
    fn new(text: String) -> Doc {
        let mut starts = vec![0];
        starts.extend(text.bytes().enumerate().filter(|&(_, b)| b == b'\n').map(|(i, _)| i + 1));
        Doc { text, starts }
    }

    /// The line of byte `at`.
    fn line_of(&self, at: usize) -> usize {
        self.starts.partition_point(|&start| start <= at).saturating_sub(1)
    }

    /// The bytes of line `line`, without its newline.
    fn line(&self, line: usize) -> (usize, usize) {
        let from = self.starts[line];
        let to = self.starts.get(line + 1).map_or(self.text.len(), |next| next - 1);
        (from, to)
    }

    /// The line and UTF-16 column of byte `at`.
    fn place(&self, at: usize) -> (u32, u32) {
        let line = self.line_of(at);
        let column = self.text[self.starts[line]..at].encode_utf16().count();
        (line as u32, column as u32)
    }

    /// The byte of UTF-16 `column` in `line`, both clamped to the text.
    fn byte(&self, line: usize, column: usize) -> usize {
        let (from, to) = self.line(line.min(self.starts.len() - 1));
        let mut units = 0;
        for (i, c) in self.text[from..to].char_indices() {
            if units >= column {
                return from + i;
            }
            units += c.len_utf16();
        }
        to
    }

    /// The last line holding text: a final newline's empty line is not one.
    fn last_line(&self) -> usize {
        let n = self.starts.len();
        if n > 1 && self.starts[n - 1] == self.text.len() { n - 2 } else { n - 1 }
    }
}

fn sessions() -> MutexGuard<'static, HashMap<String, Arc<Doc>>> {
    static SESSIONS: OnceLock<Mutex<HashMap<String, Arc<Doc>>>> = OnceLock::new();
    SESSIONS
        .get_or_init(Default::default)
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn doc(session: &str) -> Result<Arc<Doc>, String> {
    sessions().get(session).cloned().ok_or_else(|| "no text loaded".to_owned())
}

fn compile(pattern: &str, ignore_case: bool) -> Result<Regex, String> {
    RegexBuilder::new(pattern)
        .case_insensitive(ignore_case)
        .multi_line(true)
        .build()
        .map_err(|e| match e {
            regex::Error::Syntax(message) => message
                .lines()
                .last()
                .unwrap_or("invalid pattern")
                .trim_start_matches("error: ")
                .to_owned(),
            other => other.to_string(),
        })
}

/// A match, from its start to its end (not included), in lines and UTF-16
/// columns.
#[derive(Clone, Copy, Debug, PartialEq, JsObject)]
pub struct VimMatch {
    pub start_line: u32,
    pub start_column: u32,
    pub end_line: u32,
    pub end_column: u32,
    /// The search went past the end of the text (or its start) to reach it.
    pub wrapped: bool,
}

fn matched(doc: &Doc, start: usize, end: usize, wrapped: bool) -> VimMatch {
    let (start_line, start_column) = doc.place(start);
    let (end_line, end_column) = doc.place(end);
    VimMatch { start_line, start_column, end_line, end_column, wrapped }
}

/// The `count`th match after (or before) the position, wrapping around.
fn search(doc: &Doc, regex: &Regex, line: usize, column: usize, forward: bool, count: usize) -> Option<VimMatch> {
    let from = doc.byte(line, column);
    let mut at = from;
    let mut wrapped = false;
    let mut found = None;
    if forward {
        for _ in 0..count.max(1) {
            // After the cursor's character, else from the start of the text.
            let after = doc.text[at..].chars().next().map_or(at + 1, |c| at + c.len_utf8());
            let next = (after <= doc.text.len()).then(|| regex.find_at(&doc.text, after)).flatten();
            let next = match next {
                // An empty match at the very end is the next line that is not there.
                Some(m) if m.start() < doc.text.len() => m,
                _ => {
                    wrapped = true;
                    regex.find(&doc.text)?
                }
            };
            at = next.start();
            found = Some(matched(doc, next.start(), next.end(), wrapped));
        }
    } else {
        // Backwards is one pass over the text, keeping the matches' starts.
        let all: Vec<(usize, usize)> = regex
            .find_iter(&doc.text)
            .filter(|m| m.start() < doc.text.len() || doc.text.is_empty())
            .map(|m| (m.start(), m.end()))
            .collect();
        if all.is_empty() {
            return None;
        }
        let before = all.partition_point(|&(start, _)| start < from);
        let steps = count.max(1);
        let index = (before as isize - steps as isize).rem_euclid(all.len() as isize) as usize;
        wrapped = steps > before;
        found = Some(matched(doc, all[index].0, all[index].1, wrapped));
    }
    found
}

/// The matches that start in lines `from`..=`to`, in order.
fn matches(doc: &Doc, regex: &Regex, from: usize, to: usize) -> Vec<VimMatch> {
    let to = to.min(doc.starts.len() - 1);
    if from > to {
        return Vec::new();
    }
    let end = doc.line(to).1;
    let mut out = Vec::new();
    let mut at = doc.starts[from];
    while let Some(m) = regex.find_at(&doc.text, at) {
        if m.start() > end || out.len() >= MATCH_LIMIT {
            break;
        }
        if m.start() < doc.text.len() || doc.text.is_empty() {
            out.push(matched(doc, m.start(), m.end(), false));
        }
        at = if m.end() > m.start() {
            m.end()
        } else {
            match doc.text[m.end()..].chars().next() {
                Some(c) => m.end() + c.len_utf8(),
                None => break,
            }
        };
    }
    out
}

/// Vim's replacement text as a list of parts: `&` and `\0`–`\9` are groups,
/// `$1` and `${name}` are too, `\r` and `\n` break the line.
fn translate(replacement: &str) -> String {
    let mut out = String::with_capacity(replacement.len());
    let mut chars = replacement.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '&' => out.push_str("${0}"),
            '\\' => match chars.next() {
                Some(d @ '0'..='9') => {
                    out.push_str("${");
                    out.push(d);
                    out.push('}');
                }
                Some('r' | 'n') => out.push('\n'),
                Some('t') => out.push('\t'),
                Some('$') => out.push_str("$$"),
                Some(other) => out.push(other),
                None => out.push('\\'),
            },
            other => out.push(other),
        }
    }
    out
}

/// One replacement of `:s///c`, waiting for the user's answer.
#[derive(Clone, Debug, JsObject)]
pub struct VimReplacement {
    pub start_line: u32,
    pub start_column: u32,
    pub end_line: u32,
    pub end_column: u32,
    pub text: String,
}

/// The matches `:s` replaces in lines `from`..=`to`: every one with `global`,
/// else the first of each line.
fn chosen<'t>(doc: &'t Doc, regex: &Regex, from: usize, to: usize, global: bool) -> Vec<regex::Captures<'t>> {
    if crosses_lines(regex.as_str()) {
        return chosen_across(doc, regex, from, to, global);
    }
    let mut out = Vec::new();
    for line in from..=to.min(doc.last_line()) {
        let (start, end) = doc.line(line);
        let text = &doc.text[start..end];
        for captures in regex.captures_iter(text) {
            // The captures are of the line, offset back into the text below.
            let at = captures.get(0).map_or(0, |m| m.start());
            if let Some(full) = regex.captures_at(&doc.text[..end], start + at) {
                out.push(full);
            }
            if !global {
                break;
            }
        }
    }
    out
}

/// Whether `pattern` asks to match a newline: `\n`, or `(?s)`. Any other is
/// matched line by line, so that `\s` and `[^x]` stay within one, as in vim.
fn crosses_lines(pattern: &str) -> bool {
    let mut escaped = false;
    for c in pattern.chars() {
        if escaped && c == 'n' {
            return true;
        }
        escaped = !escaped && c == '\\';
    }
    pattern.contains("(?s")
}

/// `chosen` for a pattern that crosses lines: the matches that start in lines
/// `from`..=`to`. The final newline is not there to match.
fn chosen_across<'t>(doc: &'t Doc, regex: &Regex, from: usize, to: usize, global: bool) -> Vec<regex::Captures<'t>> {
    let mut out = Vec::new();
    let text = &doc.text[..doc.line(doc.last_line()).1];
    let to = to.min(doc.last_line());
    if from > to {
        return out;
    }
    let mut at = doc.starts[from];
    let mut ended = None;
    while at <= text.len() {
        let Some(captures) = regex.captures_at(text, at) else { break };
        let Some(whole) = captures.get(0) else { break };
        let (start, end) = (whole.start(), whole.end());
        if doc.line_of(start) > to {
            break;
        }
        let after = || text[end..].chars().next().map_or(text.len() + 1, |c| end + c.len_utf8());
        // An empty match where the last one ended is not another.
        if start == end && ended == Some(end) {
            at = after();
            continue;
        }
        out.push(captures);
        ended = Some(end);
        at = if global {
            if start == end { after() } else { end }
        } else if start < end && text[..end].ends_with('\n') {
            end
        } else {
            doc.starts.get(doc.line_of(end) + 1).copied().unwrap_or(text.len() + 1)
        };
    }
    out
}

/// The result of `:s`: lines `from`..=`to` as they were, replaced by `text`.
#[derive(Clone, Debug, JsObject)]
pub struct VimSubstituted {
    pub from: u32,
    pub to: u32,
    pub text: String,
    /// How many matches were replaced, and in how many lines.
    pub count: u32,
    pub lines: u32,
    /// The line (in the new text) of the last replacement.
    pub last_line: u32,
}

fn substitute(doc: &Doc, regex: &Regex, replacement: &str, from: usize, to: usize, global: bool) -> VimSubstituted {
    let mut to = to.min(doc.last_line());
    let start_line = from.min(to);
    let first = doc.starts[start_line];
    let replacement = translate(replacement);
    let mut out = String::new();
    let mut at = first;
    let mut count = 0;
    let mut lines = 0;
    let mut previous = None;
    let mut last_line = from;
    let mut added = 0;
    let mut removed = 0;
    for captures in chosen(doc, regex, from, to, global) {
        let Some(whole) = captures.get(0) else { continue };
        if whole.start() < at {
            continue;
        }
        out.push_str(&doc.text[at..whole.start()]);
        let before = out.len();
        captures.expand(&replacement, &mut out);
        let line = doc.line_of(whole.start());
        if previous != Some(line) {
            lines += 1;
            previous = Some(line);
        }
        let breaks = out[before..].matches('\n').count();
        last_line = line + added + breaks - removed;
        added += breaks;
        removed += whole.as_str().matches('\n').count();
        at = whole.end();
        count += 1;
    }
    // A match may end below the range.
    to = to.max(doc.line_of(at));
    let end = doc.line(to).1;
    out.push_str(&doc.text[at..end.max(at)]);
    VimSubstituted {
        from: start_line as u32,
        to: to as u32,
        text: out,
        count,
        lines,
        last_line: last_line as u32,
    }
}

/// `:sort`'s flags: `i` ignores case, `n` sorts by the first number, `u`
/// keeps one of equal lines; `reverse` is `:sort!`.
fn sort(text: &str, flags: &str, reverse: bool) -> String {
    let ignore = flags.contains('i');
    let numeric = flags.contains('n');
    let unique = flags.contains('u');
    let mut lines: Vec<&str> = text.split('\n').collect();
    let number = |line: &str| -> Option<i128> {
        let at = line.find(|c: char| c.is_ascii_digit())?;
        let start = if line[..at].ends_with('-') { at - 1 } else { at };
        let end = line[at..].find(|c: char| !c.is_ascii_digit()).map_or(line.len(), |i| at + i);
        line[start..end].parse().ok()
    };
    if numeric {
        lines.sort_by_cached_key(|line| number(line));
    } else if ignore {
        lines.sort_by_cached_key(|line| line.to_lowercase());
    } else {
        lines.sort_unstable();
    }
    if unique {
        lines.dedup_by(|a, b| if ignore { a.to_lowercase() == b.to_lowercase() } else { a == b });
    }
    if reverse {
        lines.reverse();
    }
    lines.join("\n")
}

/// The indentation at the start of `line`.
fn indentation(line: &str) -> &str {
    &line[..line.len() - line.trim_start_matches([' ', '\t']).len()]
}

/// `=`: lines `from`..=`to` indented by their brackets, from the line above.
fn reindent(doc: &Doc, from: usize, to: usize, unit: &str) -> String {
    let line = |i: usize| {
        let (a, b) = doc.line(i);
        &doc.text[a..b]
    };
    let to = to.min(doc.starts.len() - 1);
    // How many brackets a line leaves open, not counting those it closes first.
    let opens = |text: &str| {
        let mut depth: i32 = 0;
        let code = text.split("//").next().unwrap_or(text);
        for c in code.chars() {
            match c {
                '{' | '(' | '[' => depth += 1,
                '}' | ')' | ']' => depth -= 1,
                _ => {}
            }
        }
        let leading = code.trim_start().chars().take_while(|c| matches!(c, '}' | ')' | ']')).count() as i32;
        depth + leading > 0 || code.trim_end().ends_with(':')
    };
    let closes = |text: &str| text.trim_start().starts_with(['}', ')', ']']);
    let mut previous: Option<(String, bool)> = (0..from)
        .rev()
        .find(|&i| !line(i).trim().is_empty())
        .map(|i| (indentation(line(i)).to_owned(), opens(line(i))));
    let mut out = Vec::with_capacity(to + 1 - from.min(to));
    for i in from..=to {
        let text = line(i);
        let body = text.trim_start_matches([' ', '\t']);
        if body.is_empty() {
            out.push(String::new());
            continue;
        }
        let mut indent = match &previous {
            Some((indent, true)) => format!("{indent}{unit}"),
            Some((indent, false)) => indent.clone(),
            None => String::new(),
        };
        if closes(body) {
            let cut = indent.len().saturating_sub(unit.len());
            indent.truncate(cut);
        }
        previous = Some((indent.clone(), opens(body)));
        out.push(format!("{indent}{body}"));
    }
    out.join("\n")
}

/// Vim mode's work over a whole file.
#[module]
pub struct Vim;

#[module]
impl Vim {
    /// Takes `text` as `session`'s copy of the open file.
    pub fn load(session: String, text: String) -> Later<()> {
        Later::new(async move {
            let loaded = blocking(move || Doc::new(text)).await.map_err(|e| e.to_string())?;
            sessions().insert(session, Arc::new(loaded));
            Ok::<_, String>(())
        })
    }

    /// Forgets `session`'s copy.
    pub fn finish(session: String) {
        sessions().remove(&session);
    }

    /// The `count`th match of `pattern` after the position (before it when
    /// `forward` is false), wrapping around; `null` when there is none.
    /// Rejects an invalid pattern.
    pub fn search(
        session: String,
        pattern: String,
        ignore_case: bool,
        line: u32,
        column: u32,
        forward: bool,
        count: u32,
    ) -> Later<Option<VimMatch>> {
        Later::new(async move {
            blocking(move || {
                let regex = compile(&pattern, ignore_case)?;
                Ok::<_, String>(search(&*doc(&session)?, &regex, line as usize, column as usize, forward, count as usize))
            })
            .await
            .map_err(|e| e.to_string())?
        })
    }

    /// The matches that start in lines `from`..=`to`.
    pub fn matches(session: String, pattern: String, ignore_case: bool, from: u32, to: u32) -> Later<Vec<VimMatch>> {
        Later::new(async move {
            blocking(move || {
                let regex = compile(&pattern, ignore_case)?;
                Ok::<_, String>(matches(&*doc(&session)?, &regex, from as usize, to as usize))
            })
            .await
            .map_err(|e| e.to_string())?
        })
    }

    /// `:s` over lines `from`..=`to`.
    pub fn substitute(
        session: String,
        pattern: String,
        replacement: String,
        ignore_case: bool,
        global: bool,
        from: u32,
        to: u32,
    ) -> Later<VimSubstituted> {
        Later::new(async move {
            blocking(move || {
                let regex = compile(&pattern, ignore_case)?;
                let doc = doc(&session)?;
                Ok::<_, String>(substitute(&doc, &regex, &replacement, from as usize, to as usize, global))
            })
            .await
            .map_err(|e| e.to_string())?
        })
    }

    /// What `:s///c` would replace, each with its new text.
    pub fn replacements(
        session: String,
        pattern: String,
        replacement: String,
        ignore_case: bool,
        global: bool,
        from: u32,
        to: u32,
    ) -> Later<Vec<VimReplacement>> {
        Later::new(async move {
            blocking(move || {
                let regex = compile(&pattern, ignore_case)?;
                let doc = doc(&session)?;
                let replacement = translate(&replacement);
                Ok::<_, String>(
                    chosen(&doc, &regex, from as usize, to as usize, global)
                        .into_iter()
                        .take(MATCH_LIMIT)
                        .filter_map(|captures| {
                            let whole = captures.get(0)?;
                            let mut text = String::new();
                            captures.expand(&replacement, &mut text);
                            let (start_line, start_column) = doc.place(whole.start());
                            let (end_line, end_column) = doc.place(whole.end());
                            Some(VimReplacement { start_line, start_column, end_line, end_column, text })
                        })
                        .collect::<Vec<_>>(),
                )
            })
            .await
            .map_err(|e| e.to_string())?
        })
    }

    /// The lines in `from`..=`to` that match `pattern` (`:g`), or do not (`:v`).
    pub fn matching_lines(
        session: String,
        pattern: String,
        ignore_case: bool,
        from: u32,
        to: u32,
        invert: bool,
    ) -> Later<Vec<u32>> {
        Later::new(async move {
            blocking(move || {
                let regex = compile(&pattern, ignore_case)?;
                let doc = doc(&session)?;
                Ok::<_, String>(
                    (from as usize..=(to as usize).min(doc.last_line()))
                        .filter(|&i| {
                            let (a, b) = doc.line(i);
                            regex.is_match(&doc.text[a..b]) != invert
                        })
                        .map(|i| i as u32)
                        .collect::<Vec<_>>(),
                )
            })
            .await
            .map_err(|e| e.to_string())?
        })
    }

    /// `:sort`: the lines of `text` in order.
    pub fn sort(text: String, flags: String, reverse: bool) -> Later<String> {
        Later::new(async move {
            blocking(move || sort(&text, &flags, reverse))
                .await
                .map_err(|e| e.to_string())
        })
    }

    /// `=`: lines `from`..=`to` as they should be indented, by their brackets.
    pub fn reindent(session: String, from: u32, to: u32, unit: String) -> Later<String> {
        Later::new(async move {
            blocking(move || Ok::<_, String>(reindent(&*doc(&session)?, from as usize, to as usize, &unit)))
                .await
                .map_err(|e| e.to_string())?
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn loaded(text: &str) -> Doc {
        Doc::new(text.to_owned())
    }

    #[test]
    fn search_goes_both_ways_and_wraps() {
        let doc = loaded("one two\ntwo one\n");
        let one = compile("one", false).unwrap();
        let at = |m: Option<VimMatch>| m.map(|m| (m.start_line, m.start_column, m.wrapped));
        assert_eq!(at(search(&doc, &one, 0, 0, true, 1)), Some((1, 4, false)));
        assert_eq!(at(search(&doc, &one, 1, 4, true, 1)), Some((0, 0, true)));
        assert_eq!(at(search(&doc, &one, 1, 4, false, 1)), Some((0, 0, false)));
        assert_eq!(at(search(&doc, &one, 0, 0, false, 1)), Some((1, 4, true)));
    }

    #[test]
    fn substitute_takes_vim_groups_and_line_breaks() {
        let doc = loaded("a=1, b=2\nc=3\n");
        let pair = compile(r"(\w)=(\d)", false).unwrap();
        let out = substitute(&doc, &pair, r"\2=&", 0, 1, false);
        assert_eq!(out.text, "1=a=1, b=2\n3=c=3");
        assert_eq!((out.count, out.lines), (2, 2));
        let out = substitute(&doc, &compile(", ", false).unwrap(), r"\r", 0, 0, true);
        assert_eq!((out.text.as_str(), out.last_line), ("a=1\nb=2", 1));
    }

    #[test]
    fn substitute_matches_across_lines_when_the_pattern_says_so() {
        let run = |text: &str, pattern: &str, with: &str, to: usize, global: bool| {
            let out = substitute(&loaded(text), &compile(pattern, false).unwrap(), with, 0, to, global);
            (out.text, out.to, out.count, out.last_line)
        };
        let is = |text: &str, to, count, last| (text.to_owned(), to, count, last);
        // The final newline stays.
        assert_eq!(run("a\nb\nc\n", r"\n", " ", 2, false), is("a b c", 2, 2, 0));
        // A match that starts in the range may end below it.
        assert_eq!(run("a\nb\nc\n", r"\n", " ", 0, false), is("a b", 1, 1, 0));
        assert_eq!(run("a,\nb,\n", r",\n", r";\r", 1, false), is("a;\nb,", 1, 1, 1));
        // Without `g`, one match a line.
        assert_eq!(run("ab\ncd\n", r"b\n|d", "-", 1, false), is("a-c-", 1, 2, 0));
        // Otherwise `\s` stays within its line.
        assert_eq!(run("a \n\nb\n", r"\s+$", "", 2, false), is("a\n\nb", 2, 1, 0));
        assert!(!crosses_lines(r"a\\n"));
    }

    #[test]
    fn sort_and_reindent() {
        assert_eq!(sort("b10\nb9\na1\nb9", "nu", false), "a1\nb9\nb10");
        let doc = loaded("fn a() {\nif x {\ny();\n}\n}\n");
        assert_eq!(reindent(&doc, 0, 4, "  "), "fn a() {\n  if x {\n    y();\n  }\n}");
    }
}
