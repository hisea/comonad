//! The text of a copy in the Markdown preview, built from the blocks' source
//! off the UI thread, for a selection the platform cannot copy whole: the
//! preview draws only what is on screen (docs/nsh-issues/selection-virtualized.md).
//!
//! It gives what nsh's copy of the drawn blocks would give
//! (`nsh-core` `SelectionModel::text`): the texts in rows, a row's cells apart
//! by tabs, rows by a line break, or by a blank line when both rows are single
//! texts and the views are far enough apart; a text's generated marker (a
//! bullet, a number) before it. Which views are far apart, and which rows and
//! markers there are, follows nsh's `TextView` and the app's own views
//! (`src/markdown/`). The blocks are read with nsh's own parser, after the
//! same changes to the source as `obsidian.ts` makes.

use std::sync::LazyLock;

use nsh_base::text_view::{Block, Inline, MarkdownExtension, Parser};
use nsh_core::prelude::*;
use regex::Regex;

/// The preview's copy text.
#[module]
pub struct MarkdownCopy;

#[module]
impl MarkdownCopy {
    /// The text of the blocks `sources` from UTF-16 unit `from` of the first
    /// to unit `to` of the last (negative: all of it), units counted as a
    /// copy of the block counts them. `kinds` says what each block is:
    /// `"text"` is shown as it is given (front matter, a diagram), `"code"`
    /// is a code block, any other is Markdown. `definitions` are the file's
    /// link definitions.
    pub fn text(
        kinds: Vec<String>,
        sources: Vec<String>,
        definitions: String,
        from: u32,
        to: f64,
    ) -> Later<String> {
        Later::new(async move {
            crate::blocking(move || {
                let to = (to >= 0.0).then_some(to as usize);
                copy_text(&kinds, &sources, &definitions, from as usize, to)
            })
            .await
            .map_err(|e| e.to_string())
        })
    }
}

fn copy_text(
    kinds: &[String],
    sources: &[String],
    definitions: &str,
    from: usize,
    to: Option<usize>,
) -> String {
    let parser = parser();
    let mut rows = Rows::default();
    let count = sources.len();
    for (i, (kind, source)) in kinds.iter().zip(sources).enumerate() {
        rows.gap = true;
        let head = (i == 0 && from > 0).then_some(from);
        let tail = to.filter(|_| i + 1 == count);
        if head.is_none() && tail.is_none() {
            write_block(&mut rows, &parser, kind, source, definitions);
            continue;
        }
        // An end inside a block: the block's own copy, cut there.
        let mut own = Rows::default();
        write_block(&mut own, &parser, kind, source, definitions);
        own.cut(head.unwrap_or(0), tail);
        rows.append(own);
    }
    rows.text()
}

fn write_block(rows: &mut Rows, parser: &Parser, kind: &str, source: &str, definitions: &str) {
    if kind == "text" {
        for (n, line) in source.split('\n').enumerate() {
            rows.gap &= n == 0;
            for (c, cell) in line.split('\t').enumerate() {
                match c {
                    0 => rows.row(cell.to_string()),
                    _ => rows.cell(cell.to_string()),
                }
            }
        }
        return;
    }
    let mut input = if kind == "code" {
        source.to_string()
    } else {
        task_status_source(&callout_source(&strip_obsidian(source)))
    };
    if !definitions.is_empty() && kind != "code" && source.contains('[') {
        input = format!("{input}\n\n{definitions}");
    }
    let document = parser.markdown(&input);
    let mut writer = Writer {
        rows,
        footnotes: document.footnotes.len(),
        inline_notes: Vec::new(),
    };
    for (i, block) in document.blocks.iter().enumerate() {
        writer.rows.gap |= i > 0;
        writer.block(block, 0);
    }
    let inline_notes = std::mem::take(&mut writer.inline_notes);
    let first = document
        .footnotes
        .iter()
        .map(|note| (note.index as usize, Some(&note.children), None));
    let later = inline_notes
        .iter()
        .map(|(index, text)| (*index, None, Some(text)));
    for (n, (index, children, text)) in first.chain(later).enumerate() {
        // The notes are a column after the blocks, closer to each other.
        writer.rows.gap = n == 0;
        writer.rows.marker = Some(format!("{index}."));
        for (i, block) in children.into_iter().flatten().enumerate() {
            writer.rows.gap &= i == 0;
            writer.block(block, 0);
        }
        if let Some(text) = text {
            writer.rows.row(text.clone());
        }
    }
}

/// The rows of a copy.
#[derive(Default)]
struct Rows {
    /// Each row's cells, and whether it is far below the one before.
    rows: Vec<(bool, Vec<String>)>,
    /// Whether the next row is far below the last.
    gap: bool,
    /// The marker the next text starts with.
    marker: Option<String>,
}

impl Rows {
    fn marked(&mut self, text: String) -> String {
        match self.marker.take() {
            Some(marker) if !text.is_empty() => format!("{marker} {text}"),
            _ => text,
        }
    }

    fn row(&mut self, text: String) {
        let text = self.marked(text);
        self.rows.push((self.gap, vec![text]));
        self.gap = false;
    }

    /// A text beside the last one.
    fn cell(&mut self, text: String) {
        let text = self.marked(text);
        match self.rows.last_mut() {
            Some(row) => row.1.push(text),
            None => self.rows.push((false, vec![text])),
        }
    }

    fn append(&mut self, mut other: Rows) {
        if let Some(first) = other.rows.first_mut() {
            first.0 = self.gap;
            self.gap = false;
        }
        self.rows.append(&mut other.rows);
    }

    fn text(&self) -> String {
        let mut out = String::new();
        for (n, (gap, cells)) in self.rows.iter().enumerate() {
            if n > 0 {
                out.push('\n');
                if *gap && cells.len() == 1 && self.rows[n - 1].1.len() == 1 {
                    out.push('\n');
                }
            }
            out.push_str(&cells.join("\t"));
        }
        out
    }

    /// Keeps the UTF-16 units `from..to` of the text, its rows and cells.
    fn cut(&mut self, from: usize, to: Option<usize>) {
        let to = to.unwrap_or(usize::MAX);
        let mut at = 0;
        let mut kept = Vec::new();
        for n in 0..self.rows.len() {
            let (gap, cells) = &self.rows[n];
            if n > 0 {
                at += 1;
                if *gap && cells.len() == 1 && self.rows[n - 1].1.len() == 1 {
                    at += 1;
                }
            }
            let mut row = Vec::new();
            for (c, cell) in cells.iter().enumerate() {
                at += usize::from(c > 0);
                let start = at;
                at += cell.encode_utf16().count();
                if at > from && start < to {
                    row.push(slice_utf16(cell, from.saturating_sub(start), to - start));
                }
            }
            if !row.is_empty() {
                kept.push((*gap, row));
            }
        }
        self.rows = kept;
    }
}

fn slice_utf16(text: &str, from: usize, to: usize) -> String {
    let mut at = 0;
    text.chars()
        .filter(|c| {
            let start = at;
            at += c.len_utf16();
            start >= from && at <= to
        })
        .collect()
}

struct Writer<'a> {
    rows: &'a mut Rows,
    /// How many footnotes the block has: inline ones are numbered after them.
    footnotes: usize,
    inline_notes: Vec<(usize, String)>,
}

impl Writer<'_> {
    /// Writes `block`, `depth` lists deep.
    fn block(&mut self, block: &Block, depth: usize) {
        match block {
            Block::Paragraph { content, .. } => self.paragraph(content),
            Block::Heading { content, .. } => {
                let text = self.inlines(content);
                self.rows.row(text);
            }
            Block::Blockquote { children, .. } => self.apart(children, depth),
            Block::List {
                ordered,
                start,
                loose,
                items,
            } => {
                for (i, item) in items.iter().enumerate() {
                    self.rows.gap &= i == 0;
                    self.rows.marker = match item.checked {
                        Some(true) => Some("✓".to_string()),
                        Some(false) => None,
                        None if *ordered => Some(format!("{}.", *start as usize + i)),
                        None => Some(["•", "◦", "▪"][depth.min(2)].to_string()),
                    };
                    for (j, child) in item.children.iter().enumerate() {
                        if j > 0 {
                            self.rows.gap = *loose;
                        }
                        self.block(child, depth + 1);
                    }
                    self.rows.marker = None;
                }
            }
            Block::CodeBlock(code) => {
                self.rows.row(code.code.trim_end_matches('\n').to_string());
            }
            Block::Math { tex } => self.rows.row(tex.clone()),
            Block::Table(table) => {
                let head = (!table.head.is_empty()).then_some(&table.head);
                for (r, row) in head.into_iter().chain(&table.rows).enumerate() {
                    // Rows of one column are far enough apart for a blank line.
                    self.rows.gap |= r > 0;
                    for (c, cell) in row.iter().enumerate() {
                        let text = self.inlines(&cell.content);
                        match c {
                            0 => self.rows.row(text),
                            _ => self.rows.cell(text),
                        }
                    }
                }
            }
            Block::Rule => self.rows.gap = true,
            Block::Details {
                open,
                summary,
                children,
            } => {
                self.rows.marker = Some(if *open { "▾" } else { "▸" }.to_string());
                let summary = self.inlines(summary);
                self.rows.row(summary);
                if *open {
                    for child in children {
                        // The summary's row is taller than its text: a blank line
                        // comes before the first block too.
                        self.rows.gap = true;
                        self.block(child, depth);
                    }
                }
            }
            Block::Custom(node) if node.name == "obsidian-callout" => {
                let attribute = |name: &str| {
                    node.attributes
                        .iter()
                        .find(|(key, _)| AsRef::<str>::as_ref(*key) == name)
                        .map(|(_, value)| AsRef::<str>::as_ref(value).to_string())
                };
                let kind = attribute("type")
                    .or_else(|| attribute("kind"))
                    .unwrap_or_else(|| "note".to_string());
                self.rows.row(callout_label(&kind));
                let mut body = &node.children[..];
                if attribute("title").as_deref() == Some("1") && !body.is_empty() {
                    if let Block::Paragraph { content, .. } = &body[0] {
                        let title = self.inlines(content);
                        self.rows.cell(title);
                    }
                    body = &body[1..];
                }
                let fold = attribute("fold").unwrap_or_default();
                if !fold.is_empty() {
                    self.rows
                        .cell(if fold == "closed" { "▸" } else { "▾" }.to_string());
                }
                if fold != "closed" {
                    for (i, child) in body.iter().enumerate() {
                        self.rows.gap = i > 0;
                        self.block(child, 0);
                    }
                }
            }
            Block::Custom(node) => {
                if !node.children.is_empty() {
                    self.apart(&node.children, depth);
                } else if !node.content.is_empty() {
                    self.paragraph(&node.content);
                } else {
                    let text: &str = node.text.as_ref();
                    self.rows.row(text.trim_end_matches('\n').to_string());
                }
            }
            // A kind of block nsh adds later.
            _ => self.rows.row(block.plain_text()),
        }
    }

    /// Blocks a block's gap apart, as a quote's are.
    fn apart(&mut self, blocks: &[Block], depth: usize) {
        for (i, block) in blocks.iter().enumerate() {
            self.rows.gap |= i > 0;
            self.block(block, depth);
        }
    }

    fn paragraph(&mut self, content: &[Inline]) {
        let text = self.inlines(content);
        // Images with nothing around them are views of their own, without text.
        if text.trim().is_empty() {
            self.rows.gap = true;
        } else {
            self.rows.row(text);
        }
    }

    fn inlines(&mut self, content: &[Inline]) -> String {
        let mut out = String::new();
        self.inline_text(content, &mut out);
        out
    }

    fn inline_text(&mut self, content: &[Inline], out: &mut String) {
        for inline in content {
            match inline {
                Inline::Text { text } | Inline::Keyboard { text } => out.push_str(text),
                Inline::Code { code } => out.push_str(code),
                Inline::Math { tex } => out.push_str(tex),
                Inline::Strong { content }
                | Inline::Emphasis { content }
                | Inline::Strikethrough { content }
                | Inline::Underline { content }
                | Inline::Highlight { content, .. }
                | Inline::SearchMatch { content, .. }
                | Inline::TextStyle { content, .. }
                | Inline::Superscript { content }
                | Inline::Subscript { content }
                | Inline::Small { content }
                | Inline::Link { content, .. } => self.inline_text(content, out),
                Inline::Image(_) => {}
                Inline::Break => out.push('\n'),
                Inline::FootnoteReference { index, .. } => out.push_str(&index.to_string()),
                Inline::Custom(node) => {
                    let attribute = |name: &str| {
                        node.attributes
                            .iter()
                            .find(|(key, _)| AsRef::<str>::as_ref(*key) == name)
                            .map(|(_, value)| AsRef::<str>::as_ref(value).to_string())
                            .unwrap_or_default()
                    };
                    let body: &str = node.text.as_ref();
                    match AsRef::<str>::as_ref(&node.name) {
                        "obsidian-highlight" => out.push_str(&attribute("1")),
                        "obsidian-inline-footnote" => {
                            let index = self.footnotes + self.inline_notes.len() + 1;
                            self.inline_notes.push((index, attribute("1")));
                            out.push_str(&index.to_string());
                        }
                        "obsidian-wiki" => out.push_str(&wiki_text(
                            &attribute("1"),
                            &attribute("2"),
                            &attribute("3"),
                        )),
                        // A picture has no text; another file shows its name.
                        "obsidian-embed" => {
                            let name = attribute("1");
                            if !is_image(&name) {
                                out.push_str(&name);
                            }
                        }
                        _ => out.push_str(body),
                    }
                }
                // A kind of inline nsh adds later.
                _ => out.push_str(&inline.plain_text()),
            }
        }
    }
}

fn parser() -> Parser {
    let pattern = |name: &'static str, pattern: &'static str| MarkdownExtension {
        name: name.into(),
        pattern: Some(pattern.into()),
        ..Default::default()
    };
    let mermaid = MarkdownExtension {
        name: "mermaid".into(),
        language: Some("mermaid".into()),
        ..Default::default()
    };
    let callout = MarkdownExtension {
        name: "obsidian-callout".into(),
        container: Some("callout".into()),
        ..Default::default()
    };
    // The same extensions as `OBSIDIAN_EXTENSIONS` (obsidian.ts).
    Parser::new().extensions([
        mermaid,
        pattern(
            "obsidian-embed",
            r"!\[\[([^\]|#\n]*)(?:#([^\]|\n]*))?(?:\|([^\]\n]*))?\]\]",
        ),
        pattern(
            "obsidian-wiki",
            r"\[\[([^\]|#\n]*)(?:#([^\]|\n]*))?(?:\|([^\]\n]*))?\]\]",
        ),
        pattern("obsidian-highlight", r"==([^=\n]+)=="),
        pattern("obsidian-inline-footnote", r"\^\[([^\]\n]+)\]"),
        pattern("obsidian-tag", r"#[\p{L}\p{N}_/-]+"),
        callout,
    ])
}

fn wiki_text(name: &str, anchor: &str, alias: &str) -> String {
    if !alias.is_empty() {
        return alias.to_string();
    }
    let stem = name.strip_suffix(".md").unwrap_or(name);
    match (stem.is_empty(), anchor.is_empty()) {
        (true, false) => format!("#{anchor}"),
        (true, true) => String::new(),
        (false, false) => format!("{stem}#{anchor}"),
        (false, true) => stem.to_string(),
    }
}

fn is_image(name: &str) -> bool {
    let extension = name.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    ["png", "jpg", "jpeg", "gif", "bmp", "svg", "webp", "avif"].contains(&extension.as_str())
}

/// The name a callout without a title has (`calloutLabel`, `calloutKind`).
fn callout_label(kind: &str) -> String {
    let label = match kind.trim().to_ascii_lowercase().as_str() {
        "abstract" | "summary" | "tldr" => "Abstract",
        "info" => "Info",
        "todo" => "Todo",
        "tip" | "hint" | "important" => "Tip",
        "success" | "check" | "done" => "Success",
        "question" | "help" | "faq" => "Question",
        "warning" | "caution" | "attention" => "Warning",
        "failure" | "fail" | "missing" => "Failure",
        "danger" | "error" => "Danger",
        "bug" => "Bug",
        "example" => "Example",
        "quote" | "cite" => "Quote",
        _ => "Note",
    };
    label.to_string()
}

fn regex(pattern: &str) -> Regex {
    Regex::new(pattern).expect("a valid pattern")
}

static TASK_STATUS: LazyLock<Regex> =
    LazyLock::new(|| regex(r"^([ \t]*(?:[-+*]|\d{1,9}[.)])[ \t]+)\[([^ \]xX])\]([ \t]+)"));
static BLOCK_ID: LazyLock<Regex> = LazyLock::new(|| regex(r"(?:^|[ \t]+)\^[A-Za-z0-9_-]+[ \t]*$"));
static CALLOUT_START: LazyLock<Regex> =
    LazyLock::new(|| regex(r"^\[!([^\]\n]+)\]([+-]?)(?:[ \t]+(.*))?$"));
static QUOTE: LazyLock<Regex> = LazyLock::new(|| regex(r"^ {0,3}> ?"));
static FENCE: LazyLock<Regex> = LazyLock::new(|| regex(r"^ {0,3}(`{3,}|~{3,})(.*)$"));

/// `taskStatusSource`: Obsidian's other task statuses as unchecked tasks.
fn task_status_source(source: &str) -> String {
    source
        .split('\n')
        .map(|line| TASK_STATUS.replace(line, "${1}[ ]${3}${2} "))
        .collect::<Vec<_>>()
        .join("\n")
}

/// `stripObsidian`: comments and block ids blanked.
fn strip_obsidian(source: &str) -> String {
    let source = source.replace("\r\n", "\n").replace('\r', "\n");
    if !source.contains("%%") && !source.contains('^') {
        return source;
    }
    let mut fence: Option<(char, usize)> = None;
    let mut comment = false;
    let mut out = Vec::new();
    for line in source.split('\n') {
        if let Some((mark, length)) = fence {
            let close = line.trim_start_matches(' ').trim_end();
            if close.len() >= length && close.chars().all(|c| c == mark) {
                fence = None;
            }
            out.push(line.to_string());
            continue;
        }
        if !comment
            && let Some(open) = FENCE.captures(line)
            && !(open[1].starts_with('`') && open[2].contains('`'))
        {
            fence = Some((open[1].chars().next().unwrap_or('`'), open[1].len()));
            out.push(line.to_string());
            continue;
        }
        let mut bytes = line.as_bytes().to_vec();
        let mut k = 0;
        while k < line.len() {
            let rest = &line.as_bytes()[k..];
            if comment {
                let close = line.get(k..).and_then(|rest| rest.find("%%"));
                let end = close.map_or(line.len(), |at| k + at + 2);
                bytes[k..end].fill(b' ');
                k = end;
                comment = close.is_none();
            } else if rest.starts_with(b"%%") {
                bytes[k..k + 2].fill(b' ');
                k += 2;
                comment = true;
            } else if rest[0] == b'`' {
                let n = rest.iter().take_while(|&&b| b == b'`').count();
                let close = line[k + n..].find(&line[k..k + n]);
                k = close.map_or(line.len(), |at| k + n + at + n);
            } else {
                k += 1;
            }
        }
        // Whole characters are blanked: what is left is UTF-8.
        let mut blanked = String::from_utf8_lossy(&bytes).into_owned();
        if !comment && let Some(id) = BLOCK_ID.find(&blanked) {
            blanked.truncate(id.start());
        }
        out.push(blanked);
    }
    out.join("\n")
}

/// `calloutSource`: blockquote callouts as `:::callout` containers.
fn callout_source(source: &str) -> String {
    let lines: Vec<String> = source.split('\n').map(str::to_string).collect();
    if !QUOTE.is_match(&lines[0]) {
        return source.to_string();
    }
    callout_lines(&lines, 0).join("\n")
}

fn callout_lines(lines: &[String], depth: usize) -> Vec<String> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < lines.len() {
        if !QUOTE.is_match(&lines[i]) {
            out.push(lines[i].clone());
            i += 1;
            continue;
        }
        let start = i;
        while i < lines.len() && QUOTE.is_match(&lines[i]) {
            i += 1;
        }
        out.extend(callout_run(&lines[start..i], depth));
    }
    out
}

fn callout_run(lines: &[String], depth: usize) -> Vec<String> {
    let body: Vec<String> = lines
        .iter()
        .map(|line| QUOTE.replace(line, "").into_owned())
        .collect();
    let Some(first) = body.iter().position(|line| !line.trim().is_empty()) else {
        return lines.to_vec();
    };
    // A quote deeper than any note has is left as it is, not recursed into.
    if depth > 32 {
        return lines.to_vec();
    }
    let Some(start) = CALLOUT_START.captures(body[first].trim()) else {
        return callout_lines(&body, depth + 1)
            .iter()
            .map(|line| format!("> {line}"))
            .collect();
    };
    let kind = start[1].trim();
    let fold = match &start[2] {
        "-" => "closed",
        "+" => "open",
        _ => "none",
    };
    let title = start.get(3).map_or("", |title| title.as_str().trim());
    let mut out = vec![format!(
        ":::callout{{type={kind} fold={fold} title={}}}",
        u8::from(!title.is_empty())
    )];
    if !title.is_empty() {
        out.push(title.to_string());
        out.push(String::new());
    }
    out.extend(callout_lines(&body[first + 1..], depth + 1));
    out.push(":::".to_string());
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn markdown(sources: &[&str], from: usize, to: Option<usize>) -> String {
        let kinds = vec!["paragraph".to_string(); sources.len()];
        let sources: Vec<String> = sources.iter().map(|s| s.to_string()).collect();
        copy_text(&kinds, &sources, "", from, to)
    }

    #[test]
    fn lists_keep_their_markers_and_tables_their_tabs() {
        assert_eq!(
            markdown(
                &["- one\n- two\n  - three\n- [x] done", "2. b\n3. c"],
                0,
                None
            ),
            "• one\n• two\n◦ three\n✓ done\n\n2. b\n3. c"
        );
        assert_eq!(
            markdown(&["text", "| a | b |\n|---|---|\n| 中 | 😀 |"], 0, None),
            "text\na\tb\n中\t😀"
        );
    }

    #[test]
    fn the_ends_are_cut_in_utf16_units_of_the_copy() {
        assert_eq!(markdown(&["a 😀 b", "- x\n- y"], 2, Some(3)), "😀 b\n\n• x");
    }

    #[test]
    fn hidden_syntax_is_left_out() {
        assert_eq!(
            markdown(&["say %%not this%% [[Note|it]] #tag ^id1"], 0, None),
            "say              it #tag"
        );
    }

    /// Timed at the size the app promises: 26,000 lines of a note.
    #[test]
    fn a_26_000_line_note_is_built_within_budget() {
        let sources: Vec<String> = (0..13_000)
            .map(|i| format!("Paragraph {i}: **中文** 😀 [text](a.md)."))
            .collect();
        let kinds = vec!["paragraph".to_string(); sources.len()];
        let _alone = crate::testing::alone();
        let (taken, text) = crate::testing::timed(|| copy_text(&kinds, &sources, "", 0, None));
        assert!(text.ends_with("Paragraph 12999: 中文 😀 text."));
        crate::testing::expect_within_budget(
            "copy text of 13,000 blocks",
            taken,
            std::time::Duration::from_millis(1000),
        );
    }
}
