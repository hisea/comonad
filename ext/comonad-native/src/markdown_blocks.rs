//! `splitMarkdown` (`src/markdown/blocks.ts`) again, so a copy finds its blocks
//! off the UI thread: the preview names them by index only. The two must give
//! the same blocks, which `src/markdown/copyBlocks.test.ts` checks; change them
//! together.

use std::sync::LazyLock;

use regex::Regex;

/// A top-level block: its kind, as `BlockKind` names it, and its first and
/// last line, from 0.
#[derive(Debug, PartialEq)]
pub(crate) struct Block {
    pub kind: &'static str,
    pub start: usize,
    pub end: usize,
}

fn regex(pattern: &str) -> Regex {
    Regex::new(pattern).expect("a valid pattern")
}

macro_rules! patterns {
    ($($name:ident = $pattern:expr;)*) => {
        $(static $name: LazyLock<Regex> = LazyLock::new(|| regex($pattern));)*
    };
}

patterns! {
    ATX = r"^ {0,3}#{1,6}(?:[ \t]|$)";
    // JavaScript's `.` also stops at a carriage return and the line separators.
    FENCE_OPEN = r"^( {0,3})(`{3,}|~{3,})([^\n\r\x{2028}\x{2029}]*)$";
    RULE = r"^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$";
    SETEXT = r"^ {0,3}(?:=+|-+)[ \t]*$";
    QUOTE = r"^ {0,3}>";
    QUOTE_MARKER = r"^ {0,3}> ?";
    BULLET = r"^( {0,3})([-+*])([ \t]+|$)";
    ORDERED = r"^( {0,3})([0-9]{1,9})([.)])([ \t]+|$)";
    HTML_TAG_LINE = r"^ {0,3}(?:<[a-zA-Z][A-Za-z0-9_-]*(?:\s+[^<>]*)?/?>|</[a-zA-Z][A-Za-z0-9_-]*\s*>)\s*$";
    HTML_RAW = r"(?i)^ {0,3}<(script|pre|style|textarea)(?:[\s>]|$)";
    HTML_NAME = r"^ {0,3}</?([a-zA-Z][A-Za-z0-9_-]*)";
    HTML_DECLARATION = r"^ {0,3}<(?:!--|\?|![A-Za-z]|!\[CDATA\[)";
    HTML_OPENER = r"^ {0,3}<(?:!--|\?|!)";
    DELIMITER_ROW = r"^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$";
    FENCE_RUN = r"^(`{3,}|~{3,})";
}

const BLOCK_TAGS: &str = " address article aside base basefont blockquote body caption center col colgroup dd details \
dialog dir div dl dt fieldset figcaption figure footer form frame frameset h1 h2 h3 h4 h5 h6 head header hr html \
iframe legend li link main menu menuitem nav noframes ol optgroup option p param search section summary table tbody \
td tfoot th thead title tr track ul ";

/// White space as JavaScript's `trim` reads it.
fn space(c: char) -> bool {
    (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}'
}

fn is_blank(line: &str) -> bool {
    line.chars().all(space)
}

/// The width of the leading white space, tabs to the next multiple of 4.
fn indent_of(line: &str) -> usize {
    let mut width = 0;
    for c in line.chars() {
        match c {
            ' ' => width += 1,
            '\t' => width += 4 - width % 4,
            _ => break,
        }
    }
    width
}

#[derive(Clone, Copy)]
pub(crate) struct Fence {
    mark: char,
    length: usize,
    /// How far the list item holding it is indented.
    indent: usize,
}

/// `fenceOpen`: the fence `line` opens.
pub(crate) fn fence_open(line: &str) -> Option<Fence> {
    let m = FENCE_OPEN.captures(line)?;
    let mark = m[2].chars().next()?;
    // A backtick fence's info string has no backticks.
    if mark == '`' && m[3].contains('`') {
        return None;
    }
    Some(Fence {
        mark,
        length: m[2].len(),
        indent: 0,
    })
}

/// `closesFence`.
pub(crate) fn closes_fence(line: &str, fence: Fence) -> bool {
    let indent = line.len() - line.trim_start_matches(' ').len();
    let text = &line[indent.min(3)..];
    let rest = text.trim_start_matches(fence.mark);
    text.len() - rest.len() >= fence.length && is_blank(rest)
}

struct Marker {
    kind: char,
    ordered: bool,
    start: u64,
    content_indent: usize,
    empty: bool,
}

fn list_marker(line: &str) -> Option<Marker> {
    if RULE.is_match(line) {
        return None;
    }
    let bullet = BULLET.captures(line);
    let ordered = bullet.is_none();
    let m = bullet.or_else(|| ORDERED.captures(line))?;
    let (width, kind, start, spaces) = if ordered {
        let width = m[1].len() + m[2].len() + 1;
        (width, &m[3], m[2].parse().unwrap_or(0), &m[4])
    } else {
        (m[1].len() + 1, &m[2], 1, &m[3])
    };
    let spaces = spaces.replace('\t', "    ").len();
    let empty = is_blank(&line[m[0].len()..]);
    // Content after 5 or more spaces is indented code.
    let content_indent = if empty || spaces > 4 {
        width + 1
    } else {
        width + spaces
    };
    Some(Marker {
        kind: kind.chars().next()?,
        ordered,
        start,
        content_indent,
        empty,
    })
}

fn cell_count(line: &str) -> usize {
    let mut text = line.trim_matches(space);
    text = text.strip_prefix('|').unwrap_or(text);
    if !text.ends_with("\\|") {
        text = text.strip_suffix('|').unwrap_or(text);
    }
    let mut escaped = false;
    let mut cells = 1;
    for c in text.chars() {
        cells += usize::from(c == '|' && !escaped);
        escaped = c == '\\';
    }
    cells
}

fn table_start(lines: &[&str], i: usize) -> bool {
    let head = lines[i];
    let Some(delimiter) = lines.get(i + 1) else {
        return false;
    };
    indent_of(head) <= 3
        && head.contains('|')
        && delimiter.contains('|')
        && DELIMITER_ROW.is_match(delimiter)
        && cell_count(head) == cell_count(delimiter)
}

fn is_block_tag(line: &str) -> bool {
    let named = HTML_NAME
        .captures(line)
        .is_some_and(|m| BLOCK_TAGS.contains(&format!(" {} ", m[1].to_ascii_lowercase())));
    named || HTML_DECLARATION.is_match(line) || HTML_RAW.is_match(line)
}

fn interrupts_paragraph(lines: &[&str], i: usize) -> bool {
    let line = lines[i];
    if indent_of(line) > 3 {
        return false;
    }
    if ATX.is_match(line)
        || fence_open(line).is_some()
        || QUOTE.is_match(line)
        || RULE.is_match(line)
        || is_block_tag(line)
    {
        return true;
    }
    // An empty item, or a numbered one not starting at 1, does not end a paragraph.
    if list_marker(line).is_some_and(|m| !m.empty && (!m.ordered || m.start == 1)) {
        return true;
    }
    table_start(lines, i)
}

fn html_end(lines: &[&str], i: usize) -> usize {
    let line = lines[i];
    let ender = if let Some(raw) = HTML_RAW.captures(line) {
        Some(regex(&format!("(?i)</{}>", &raw[1])))
    } else {
        let after = |pattern: &str| regex(pattern).is_match(line);
        if after(r"^ {0,3}<!--") {
            Some(regex("-->"))
        } else if after(r"^ {0,3}<\?") {
            Some(regex(r"\?>"))
        } else if after(r"^ {0,3}<!\[CDATA\[") {
            Some(regex(r"\]\]>"))
        } else if after(r"^ {0,3}<![A-Za-z]") {
            Some(regex(">"))
        } else {
            None
        }
    };
    if let Some(ender) = ender {
        let first = HTML_OPENER.replace(line, "");
        return (i..lines.len())
            .find(|&j| ender.is_match(if j == i { &first } else { lines[j] }))
            .unwrap_or(lines.len() - 1);
    }
    let mut j = i;
    while j + 1 < lines.len() && !is_blank(lines[j + 1]) {
        j += 1;
    }
    j
}

fn fence_end(lines: &[&str], i: usize, fence: Fence) -> usize {
    (i + 1..lines.len())
        .find(|&j| closes_fence(lines[j], fence))
        .unwrap_or(lines.len() - 1)
}

/// `line` with up to `n` columns of indent taken off.
fn strip_indent(line: &str, n: usize) -> &str {
    let mut width = 0;
    let mut k = 0;
    for c in line.chars() {
        if width >= n {
            break;
        }
        match c {
            ' ' => width += 1,
            '\t' => width += 4 - width % 4,
            _ => break,
        }
        k += 1;
    }
    &line[k..]
}

fn last_is_paragraph(line: &str) -> bool {
    let text = strip_indent(line, 64);
    if text.is_empty() || FENCE_RUN.is_match(text) || ATX.is_match(text) || RULE.is_match(text) {
        return false;
    }
    list_marker(line).is_none_or(|m| !m.empty)
}

fn list_end(lines: &[&str], i: usize, first: &Marker) -> usize {
    let mut content = first.content_indent;
    let mut end = i;
    let mut blank = false;
    let mut empty_item = first.empty;
    let open_fence = |line: &str, content: usize| {
        fence_open(strip_indent(line, content)).map(|fence| Fence {
            indent: content,
            ..fence
        })
    };
    let mut fence = if first.empty {
        None
    } else {
        open_fence(lines[i], content)
    };
    for (j, &line) in lines.iter().enumerate().skip(i + 1) {
        if let Some(open) = fence {
            if is_blank(line) {
                continue;
            }
            if indent_of(line) >= open.indent {
                if closes_fence(strip_indent(line, open.indent), open) {
                    fence = None;
                }
                end = j;
                blank = false;
                continue;
            }
            // Less indented than the item: the fence and the item end.
            fence = None;
        }
        if is_blank(line) {
            blank = true;
            continue;
        }
        let indent = indent_of(line);
        if indent >= content && !(empty_item && blank) {
            end = j;
            blank = false;
            empty_item = false;
            fence = open_fence(line, content);
            continue;
        }
        let marker = if indent < content {
            list_marker(line)
        } else {
            None
        };
        if let Some(m) = marker {
            // An item of another kind starts another list.
            if m.kind != first.kind {
                break;
            }
            content = m.content_indent;
            empty_item = m.empty;
            end = j;
            blank = false;
            fence = if m.empty {
                None
            } else {
                open_fence(line, content)
            };
            continue;
        }
        if !blank
            && !interrupts_paragraph(lines, j)
            && !SETEXT.is_match(line)
            && last_is_paragraph(lines[end])
        {
            end = j;
            continue;
        }
        break;
    }
    end
}

fn quote_end(lines: &[&str], i: usize) -> usize {
    let inner = |line: &str| QUOTE_MARKER.replace(line, "").into_owned();
    let mut end = i;
    let mut fence = fence_open(&inner(lines[i]));
    for (j, &line) in lines.iter().enumerate().skip(i + 1) {
        if QUOTE.is_match(line) {
            let body = inner(line);
            match fence {
                Some(open) if closes_fence(&body, open) => fence = None,
                Some(_) => {}
                None => fence = fence_open(&body),
            }
            end = j;
            continue;
        }
        // A lazy continuation of a paragraph in the quote.
        if !is_blank(line) && fence.is_none() && !interrupts_paragraph(lines, j) {
            let last = inner(lines[end]);
            if !is_blank(&last) && last_is_paragraph(&last) {
                end = j;
                continue;
            }
        }
        break;
    }
    end
}

fn front_matter_end(lines: &[&str]) -> Option<usize> {
    let open = lines.first()?.trim_end_matches(space);
    if open != "---" && open != "+++" {
        return None;
    }
    (1..lines.len()).find(|&j| {
        let line = lines[j].trim_end_matches(space);
        line == open || (open == "---" && line == "...")
    })
}

/// The top-level blocks of `lines`.
pub(crate) fn split(lines: &[&str]) -> Vec<Block> {
    let mut blocks = Vec::new();
    let mut i = 0;
    if let Some(end) = front_matter_end(lines) {
        blocks.push(Block {
            kind: "frontMatter",
            start: 0,
            end,
        });
        i = end + 1;
    }
    while i < lines.len() {
        let line = lines[i];
        if is_blank(line) {
            i += 1;
            continue;
        }
        let (kind, end) = if indent_of(line) >= 4 {
            let mut end = i;
            for (j, next) in lines.iter().enumerate().skip(i + 1) {
                if is_blank(next) {
                    continue;
                }
                if indent_of(next) < 4 {
                    break;
                }
                end = j;
            }
            ("code", end)
        } else if let Some(fence) = fence_open(line) {
            ("code", fence_end(lines, i, fence))
        } else if ATX.is_match(line) {
            ("heading", i)
        } else if RULE.is_match(line) {
            ("rule", i)
        } else if QUOTE.is_match(line) {
            ("blockquote", quote_end(lines, i))
        } else if is_block_tag(line) || HTML_TAG_LINE.is_match(line) {
            ("html", html_end(lines, i))
        } else if let Some(marker) = list_marker(line) {
            ("list", list_end(lines, i, &marker))
        } else if table_start(lines, i) {
            let mut end = i + 1;
            while end + 1 < lines.len()
                && !is_blank(lines[end + 1])
                && !interrupts_paragraph(lines, end + 1)
            {
                end += 1;
            }
            ("table", end)
        } else {
            // A paragraph, or a setext heading if an underline ends it.
            let mut end = i;
            let mut kind = "paragraph";
            for (j, next) in lines.iter().enumerate().skip(i + 1) {
                if is_blank(next) {
                    break;
                }
                if SETEXT.is_match(next) {
                    end = j;
                    kind = "heading";
                    break;
                }
                if interrupts_paragraph(lines, j) {
                    break;
                }
                end = j;
            }
            (kind, end)
        };
        blocks.push(Block {
            kind,
            start: i,
            end,
        });
        i = end + 1;
    }
    blocks
}
