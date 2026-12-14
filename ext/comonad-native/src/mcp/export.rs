//! The text "Copy for agent" gives: annotations as Markdown for a coding
//! agent. A port of `src/annotations/export.ts`, kept to the same output by the
//! shared cases in `src/annotations/export-cases.json`, which both test.

use std::collections::{BTreeMap, HashSet};

use super::anchor::{Annotation, CONTEXT_LENGTH, Kind, Range};
use crate::scope::Scope;

/// The Markdown text of `annotations`, as `exportMarkdown` gives it; and the
/// number each annotation has in it, in the order of `annotations`. `scope`
/// names the branch and commit at the top, as "Copy for agent" does.
pub fn export_markdown(annotations: &[Annotation], stale: &HashSet<String>, scope: Option<&Scope>) -> (String, Vec<usize>) {
    let mut numbers = vec![0; annotations.len()];
    if annotations.is_empty() {
        return ("# Review notes\n\nNo annotations.\n".into(), numbers);
    }
    let is_stale = |a: &Annotation| stale.contains(&a.id);
    let mut by_path: BTreeMap<&str, Vec<usize>> = BTreeMap::new();
    for (i, a) in annotations.iter().enumerate() {
        if !is_stale(a) {
            by_path.entry(a.path.as_str()).or_default().push(i);
        }
    }
    let file_count = annotations.iter().map(|a| a.path.as_str()).collect::<HashSet<_>>().len();
    let mut parts = vec![ "# Review notes".to_string() ];
    if let Some(scope) = scope {
        if scope.is_repo() {
            parts.push(match &scope.branch {
                Some(branch) => format!(
                    "Branch {}, commit {}.",
                    inline_code(branch),
                    inline_code(if scope.short.is_empty() { &scope.commit } else { &scope.short })
                ),
                None => format!(
                    "Detached HEAD at commit {}.",
                    inline_code(if scope.short.is_empty() { &scope.commit } else { &scope.short })
                ),
            });
        }
    }
    parts.push(format!(
            "{} on {}. Line numbers are 1-based and refer to the files as they were when the notes were made.",
            count(annotations.len(), "note"),
            count(file_count, "file")
        ));
    // What the notes made in the diff view reviewed.
    let mut bases: Vec<&str> = annotations.iter().filter_map(|a| a.base.as_deref()).collect();
    bases.sort_by(|a, b| compare_text(a, b));
    bases.dedup();
    if !bases.is_empty() {
        let list: Vec<String> = bases.iter().map(|b| inline_code(b)).collect();
        parts.push(format!("Base: the changes against {}.", list.join(" and against ")));
    }
    let mut n = 0;
    let mut paths: Vec<(&str, Vec<usize>)> = by_path.into_iter().collect();
    paths.sort_by(|(a, _), (b, _)| compare_text(a, b));
    for (p, list) in &paths {
        parts.push(format!("## {}", inline_code(p)));
        let mut list = list.clone();
        list.sort_by_key(|&i| annotations[i].range.start);
        for i in list {
            n += 1;
            numbers[i] = n;
            parts.push(section(n, &annotations[i]));
        }
    }
    let mut stale_list: Vec<usize> = (0..annotations.len()).filter(|&i| is_stale(&annotations[i])).collect();
    stale_list.sort_by(|&x, &y| {
        let (a, b) = (&annotations[x], &annotations[y]);
        compare_text(&a.path, &b.path).then(a.range.start.cmp(&b.range.start))
    });
    if !stale_list.is_empty() {
        parts.push("## Notes on code that has changed".into());
        parts.push(
            "The text these notes quote is no longer in their files, so they have no line numbers. \
             Find where they apply now, if anywhere."
                .into(),
        );
        for i in stale_list {
            n += 1;
            numbers[i] = n;
            parts.push(stale_section(n, &annotations[i]));
        }
    }
    (parts.join("\n\n") + "\n", numbers)
}

fn count(n: usize, one: &str) -> String {
    format!("{n} {one}{}", if n == 1 { "" } else { "s" })
}

/// Compares strings as the app's `sort` does: by UTF-16 code unit, not by code
/// point (which UTF-8 byte order gives), so files are in the same order.
fn compare_text(a: &str, b: &str) -> std::cmp::Ordering {
    a.encode_utf16().cmp(b.encode_utf16())
}

fn s(units: &[u16]) -> String {
    String::from_utf16_lossy(units)
}

/// What a comment is headed as: its intent's name.
fn comment_name(a: &Annotation) -> &'static str {
    match a.intent.as_deref() {
        Some("question") => "Question",
        Some("change") => "Change request",
        _ => "Comment",
    }
}

fn section(n: usize, a: &Annotation) -> String {
    let lines = line_span(&a.range);
    let lang = language(&a.path);
    let quote = s(&a.quote);
    let mut out: Vec<String> = Vec::new();
    match a.kind {
        Kind::Comment if a.removed => {
            out.push(format!("### {n}. {} on removed code, {}", comment_name(a), removed_place(&a.range)));
            out.push(format!("{}:", removed_by(a)));
            out.push(code_block(&quote, lang));
            out.push(js_trim(&s(&a.text)).to_string());
        }
        Kind::Comment => {
            out.push(format!("### {n}. {} on {}", comment_name(a), lines.0));
            out.push(code_block(&quote, lang));
            out.push(js_trim(&s(&a.text)).to_string());
        }
        Kind::Deletion => {
            out.push(format!("### {n}. Suggested deletion, {}", lines.0));
            out.push(code_block(&quote, lang));
            out.push(format!("Delete {}.", what(a, lines.1, "this line", "these lines")));
        }
        Kind::Insertion if !a.quote.is_empty() => {
            out.push(format!("### {n}. Suggested replacement, {}", lines.0));
            out.push(code_block(&quote, lang));
            out.push(format!("Replace {} with:", what(a, lines.1, "this line", "these lines")));
            out.push(code_block(&s(&a.text), lang));
        }
        Kind::Insertion => {
            let (place, text) = insertion_place(a);
            out.push(format!("### {n}. Suggested insertion, {}", lines.0));
            out.push(format!("{place}:"));
            out.push(code_block(&text, lang));
        }
    }
    push_note(&mut out, a);
    out.join("\n\n")
}

/// "this text", or the words for whole lines.
fn what(a: &Annotation, count: usize, one: &'static str, many: &'static str) -> &'static str {
    if !whole_lines(a) {
        "this text"
    } else if count == 1 {
        one
    } else {
        many
    }
}

fn push_note(out: &mut Vec<String>, a: &Annotation) {
    if a.kind != Kind::Comment {
        if let Some(note) = &a.note {
            let note = s(note);
            let note = js_trim(&note);
            if !note.is_empty() {
                out.push(format!("Note: {note}"));
            }
        }
    }
}

fn stale_section(n: usize, a: &Annotation) -> String {
    let lang = language(&a.path);
    let file = inline_code(&a.path);
    let quote = s(&a.quote);
    let what = if whole_lines(a) { "these lines" } else { "this text" };
    let mut out: Vec<String> = Vec::new();
    match a.kind {
        Kind::Comment if a.removed => {
            out.push(format!("### {n}. {} on removed code in {file}", comment_name(a)));
            out.push(format!("{}:", removed_by(a)));
            out.push(code_block(&quote, lang));
            out.push(js_trim(&s(&a.text)).to_string());
        }
        Kind::Comment => {
            out.push(format!("### {n}. {} in {file}", comment_name(a)));
            out.push(code_block(&quote, lang));
            out.push(js_trim(&s(&a.text)).to_string());
        }
        Kind::Deletion => {
            out.push(format!("### {n}. Suggested deletion in {file}"));
            out.push(code_block(&quote, lang));
            out.push(format!("Delete {what}."));
        }
        Kind::Insertion if !a.quote.is_empty() => {
            out.push(format!("### {n}. Suggested replacement in {file}"));
            out.push(code_block(&quote, lang));
            out.push(format!("Replace {what} with:"));
            out.push(code_block(&s(&a.text), lang));
        }
        Kind::Insertion => {
            let (place, text) = stale_place(a);
            out.push(format!("### {n}. Suggested insertion in {file}"));
            out.push(format!("{place}:"));
            out.push(code_block(&text, lang));
        }
    }
    push_note(&mut out, a);
    out.join("\n\n")
}

const NL: u16 = b'\n' as u16;

fn stale_place(a: &Annotation) -> (String, String) {
    let at_line_start = a.before.is_empty() || a.before.last() == Some(&NL);
    let at_line_end = a.after.is_empty() || a.after.first() == Some(&NL);
    let mut text = s(&a.text);
    let mut new_lines = false;
    if at_line_start && text.ends_with('\n') {
        text.pop();
        new_lines = true;
    } else if at_line_end && text.starts_with('\n') {
        text.remove(0);
        new_lines = true;
    }
    if a.before.is_empty() {
        return ("Insert at the start of the file".into(), text);
    }
    let head = if at_line_start { &a.before[..a.before.len() - 1] } else { &a.before[..] };
    let start = head.iter().rposition(|&c| c == NL);
    let cut = start.is_none() && a.before.len() >= CONTEXT_LENGTH;
    let line = format!("{}{}", if cut { "…" } else { "" }, s(&head[start.map_or(0, |i| i + 1)..]));
    if !js_trim(&line).is_empty() {
        let place = if new_lines {
            format!("Insert after the line {}", inline_code(js_trim(&line)))
        } else {
            format!("Insert right after {}", inline_code(js_trim_start(&line)))
        };
        return (place, text);
    }
    let after = if a.after.first() == Some(&NL) { &a.after[1..] } else { &a.after[..] };
    let tail = s(first_line(after));
    if !js_trim(&tail).is_empty() {
        return (format!("Insert right before {}", inline_code(js_trim_end(&tail))), text);
    }
    ("Insert where the file had a blank line".into(), text)
}

/// Where removed code was, in words, from the empty range of the place in the file.
fn removed_place(range: &Range) -> String {
    let start = range.start;
    if start.column > 0 {
        format!("in line {}", start.line + 1)
    } else if start.line == 0 {
        "at the start of the file".into()
    } else {
        format!("after line {}", start.line)
    }
}

/// What removed the code a comment is on: the change against its base.
fn removed_by(a: &Annotation) -> String {
    match &a.base {
        None => "Removed by the change".into(),
        Some(base) => format!("Removed by the change against {}", inline_code(base)),
    }
}

/// The lines a range covers, 1-based, in words, and how many.
fn line_span(range: &Range) -> (String, usize) {
    let first = range.start.line + 1;
    let ends_at_line_start = range.end.column == 0 && range.end.line > range.start.line;
    let last = range.end.line + if ends_at_line_start { 0 } else { 1 };
    if first == last {
        (format!("line {first}"), 1)
    } else {
        (format!("lines {first}–{last}"), last - first + 1)
    }
}

fn whole_lines(a: &Annotation) -> bool {
    let ends_at_line_end = a.quote.last() == Some(&NL) || a.after.is_empty() || a.after.first() == Some(&NL);
    a.range.start.column == 0 && !a.quote.is_empty() && ends_at_line_end
}

fn first_line(units: &[u16]) -> &[u16] {
    &units[..units.iter().position(|&c| c == NL).unwrap_or(units.len())]
}

fn insertion_place(a: &Annotation) -> (String, String) {
    let line = a.range.start.line;
    let column = a.range.start.column;
    let at_line_end = a.after.is_empty() || a.after.first() == Some(&NL);
    let head = line_before_position(a);
    let head = js_trim_start(&head);
    let whole_tail = a.after.contains(&NL) || a.after.len() < CONTEXT_LENGTH;
    let tail = format!("{}{}", s(first_line(&a.after)), if whole_tail { "" } else { "…" });
    let text = s(&a.text);
    if column == 0 && text.ends_with('\n') {
        let text = text[..text.len() - 1].to_string();
        if line == 0 {
            return ("Insert at the start of the file".into(), text);
        }
        return (format!("Insert after line {line}{}", mention(&line_before_position(a))), text);
    }
    if at_line_end && text.starts_with('\n') {
        return (format!("Insert after line {}{}", line + 1, mention(&line_before_position(a))), text[1..].to_string());
    }
    if at_line_end {
        return (format!("Add at the end of line {}{}", line + 1, mention(&line_before_position(a))), text);
    }
    if column == 0 {
        return (format!("Insert at the start of line {}{}", line + 1, mention(&tail)), text);
    }
    (
        format!(
            "Insert in line {}, at column {}, between {} and {}",
            line + 1,
            column + 1,
            inline_code(head),
            inline_code(&tail)
        ),
        text,
    )
}

fn line_before_position(a: &Annotation) -> String {
    let text = if a.range.start.column == 0 { &a.before[..a.before.len().saturating_sub(1)] } else { &a.before[..] };
    let start = text.iter().rposition(|&c| c == NL);
    let whole = start.is_some() || a.before.len() < CONTEXT_LENGTH;
    format!("{}{}", if whole { "" } else { "…" }, s(&text[start.map_or(0, |i| i + 1)..]))
}

fn mention(line: &str) -> String {
    let t = js_trim(line);
    if t.is_empty() { String::new() } else { format!(" ({})", inline_code(t)) }
}

fn longest_backticks(text: &str) -> usize {
    text.split(|c| c != '`').map(str::len).max().unwrap_or(0)
}

fn code_block(text: &str, lang: &str) -> String {
    let body = text.strip_suffix('\n').unwrap_or(text);
    let fence = "`".repeat(3.max(longest_backticks(body) + 1));
    format!("{fence}{lang}\n{body}\n{fence}")
}

fn inline_code(text: &str) -> String {
    let ticks = "`".repeat(longest_backticks(text) + 1);
    let pad = if text.starts_with('`') || text.ends_with('`') { " " } else { "" };
    format!("{ticks}{pad}{text}{pad}{ticks}")
}

/// JavaScript's white space for `trim`: Unicode's, and U+FEFF.
fn js_space(c: char) -> bool {
    c.is_whitespace() || c == '\u{feff}'
}

fn js_trim(t: &str) -> &str {
    t.trim_matches(js_space)
}

fn js_trim_start(t: &str) -> &str {
    t.trim_start_matches(js_space)
}

fn js_trim_end(t: &str) -> &str {
    t.trim_end_matches(js_space)
}

fn language(path: &str) -> &'static str {
    let name = &path[path.rfind('/').map_or(0, |i| i + 1)..];
    let Some(dot) = name.rfind('.').filter(|&d| d > 0) else { return "" };
    match name[dot + 1..].to_lowercase().as_str() {
        "c" | "h" => "c",
        "cc" | "cpp" | "hpp" => "cpp",
        "cs" => "csharp",
        "css" => "css",
        "go" => "go",
        "html" => "html",
        "java" => "java",
        "js" => "js",
        "json" => "json",
        "jsx" => "jsx",
        "kt" => "kotlin",
        "md" => "markdown",
        "py" => "python",
        "rb" => "ruby",
        "rs" => "rust",
        "sh" => "sh",
        "sql" => "sql",
        "swift" => "swift",
        "toml" => "toml",
        "ts" => "ts",
        "tsx" => "tsx",
        "yaml" | "yml" => "yaml",
        _ => "",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mcp::json::{Json, parse};

    /// The cases `src/annotations/export.test.ts` checks the app's export against.
    const CASES: &str = include_str!("../../../../src/annotations/export-cases.json");

    #[test]
    fn gives_the_text_the_app_gives() {
        let cases = parse(CASES).unwrap();
        let cases = cases.as_array().unwrap();
        assert!(!cases.is_empty());
        for case in cases {
            let name = case.get("name").and_then(Json::as_string).unwrap();
            let annotations: Vec<Annotation> = case
                .get("annotations")
                .and_then(Json::as_array)
                .unwrap()
                .iter()
                .map(|a| Annotation::from_json(a).unwrap())
                .collect();
            let stale: HashSet<String> = case
                .get("stale")
                .and_then(Json::as_array)
                .unwrap()
                .iter()
                .map(|id| id.as_string().unwrap())
                .collect();
            let expected = case.get("expected").and_then(Json::as_string).unwrap();
            let (text, numbers) = export_markdown(&annotations, &stale, None);
            assert_eq!(text, expected, "case {name}");
            // Each annotation's number is the one its heading has.
            for (a, n) in annotations.iter().zip(numbers) {
                assert!(text.contains(&format!("### {n}. ")), "case {name}: {} has no number", a.id);
            }
        }
    }
}
