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
//! same changes to the source as `obsidian.ts` makes. An embedded note is read
//! and written as `NoteEmbed` (`ObsidianView.tsx`) draws it.

use std::collections::HashMap;
use std::sync::LazyLock;

use markdown::mdast::Node;

use nsh_base::text_view::{Block, Inline, MarkdownExtension, Parser};
use nsh_core::prelude::*;
use regex::Regex;

use crate::markdown_blocks::{closes_fence, fence_open, split};
use crate::vault::Vault;

/// The preview's copy text.
#[module]
pub struct MarkdownCopy;

#[module]
impl MarkdownCopy {
    /// The copy of blocks `first` to `last` of `text` (from 0, as the preview
    /// splits the file), from UTF-16 unit `from` of the first to unit `to` of
    /// the last (negative: all of it), units counted as a copy of the block
    /// counts them. `front` is what the preview shows of the first block when
    /// it is front matter. `definitions` are the file's link definitions.
    /// Embeds resolve from `file` in the vault index `vault` (empty: none yet).
    #[allow(clippy::too_many_arguments)]
    pub fn text(
        text: String,
        first: u32,
        last: u32,
        front: Option<String>,
        definitions: String,
        from: u32,
        to: f64,
        vault: String,
        file: String,
    ) -> Later<String> {
        Later::new(async move {
            crate::blocking(move || {
                let to = (to >= 0.0).then_some(to as usize);
                let blocks = blocks_of(&text, first as usize, last as usize, front);
                let mut notes = Notes::new(vault, file);
                copy_text(&blocks, &definitions, from as usize, to, &mut notes)
            })
            .await
            .map_err(|e| e.to_string())
        })
    }

    /// The blocks `text` splits into, each as `"kind first last"`: what a test
    /// compares with the preview's own split.
    pub fn blocks(text: String) -> Later<Vec<String>> {
        Later::new(async move {
            crate::blocking(move || {
                let stripped = strip_obsidian(&text);
                split(&stripped.split('\n').collect::<Vec<_>>())
                    .iter()
                    .map(|b| format!("{} {} {}", b.kind, b.start, b.end))
                    .collect()
            })
            .await
            .map_err(|e| e.to_string())
        })
    }
}

/// A block of the preview: what it is (`"text"` is shown as it is given,
/// `"code"` is a code block, any other is Markdown) and its source.
type Source = (&'static str, String);

/// Blocks `first` to `last` of `text`, each as the preview shows it: front
/// matter as `front`, a diagram as its source.
fn blocks_of(text: &str, first: usize, last: usize, front: Option<String>) -> Vec<Source> {
    let stripped = strip_obsidian(text);
    let lines: Vec<&str> = stripped.split('\n').collect();
    let mut front = front;
    split(&lines)
        .iter()
        .take(last.saturating_add(1))
        .skip(first)
        .map(|block| {
            if let Some(shown) = front.take() {
                return ("text", shown);
            }
            let source = lines[block.start..=block.end].join("\n");
            match block.kind {
                "code" => match mermaid_source(&source) {
                    Some(diagram) => ("text", diagram),
                    None => ("code", source),
                },
                _ => ("markdown", source),
            }
        })
        .collect()
}

/// `mermaidSource` (diagrams.ts) of a fenced block.
fn mermaid_source(source: &str) -> Option<String> {
    let mut lines: Vec<&str> = source.split('\n').collect();
    let first = lines.remove(0);
    let fence = fence_open(first)?;
    let info = first.trim_start_matches(' ').trim_start_matches(['`', '~']);
    let language = info.split_whitespace().next().unwrap_or("");
    if !language.eq_ignore_ascii_case("mermaid") {
        return None;
    }
    let indent = source.len() - source.trim_start_matches(' ').len();
    if lines.last().is_some_and(|line| closes_fence(line, fence)) {
        lines.pop();
    }
    let body: Vec<&str> = lines
        .iter()
        .map(|line| {
            let spaces = line.len() - line.trim_start_matches(' ').len();
            &line[spaces.min(indent)..]
        })
        .collect();
    Some(body.join("\n"))
}

fn copy_text(
    blocks: &[Source],
    definitions: &str,
    from: usize,
    to: Option<usize>,
    notes: &mut Notes,
) -> String {
    let mut rows = Rows::default();
    let count = blocks.len();
    for (i, (kind, source)) in blocks.iter().enumerate() {
        rows.gap = true;
        let head = (i == 0 && from > 0).then_some(from);
        let tail = to.filter(|_| i + 1 == count);
        if head.is_none() && tail.is_none() {
            write_block(&mut rows, notes, kind, source, definitions);
            continue;
        }
        // An end inside a block: the block's own copy, cut there.
        let mut own = Rows::default();
        write_block(&mut own, notes, kind, source, definitions);
        own.cut(head.unwrap_or(0), tail);
        rows.append(own);
    }
    rows.text()
}

fn write_block(rows: &mut Rows, notes: &mut Notes, kind: &str, source: &str, definitions: &str) {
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
    let seen = vec![notes.file.clone()];
    write_document(rows, notes, &seen, &input);
}

/// The notes embeds name.
struct Notes {
    parser: Parser,
    /// The vault index names resolve in.
    vault: String,
    /// The open note.
    file: String,
    /// The notes read so far.
    texts: HashMap<String, Option<String>>,
}

impl Notes {
    fn new(vault: String, file: String) -> Self {
        Notes {
            parser: parser(),
            vault,
            file,
            texts: HashMap::new(),
        }
    }

    /// The blocks of the note at `path` that `anchor` names, if it can be read.
    fn embedded(&mut self, path: &str, anchor: &str) -> Option<String> {
        self.texts
            .entry(path.to_string())
            .or_insert_with(|| {
                let bytes = std::fs::read(path).ok()?;
                Some(String::from_utf8_lossy(&bytes).into_owned())
            })
            .as_deref()
            .map(|text| embed_source(text, anchor))
    }
}

/// Writes the Markdown `input`: its blocks, then its footnotes. `seen` is the
/// note it is of and those that one is embedded in, the open note first.
fn write_document(rows: &mut Rows, notes: &mut Notes, seen: &[String], input: &str) {
    let document = notes.parser.markdown(input);
    let mut writer = Writer {
        rows,
        notes,
        seen,
        lifted: None,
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

/// The blocks of an embedded note, or of the section its anchor names, as
/// `embedDocument` (ObsidianView.tsx) takes them.
fn embed_source(text: &str, anchor: &str) -> String {
    let stripped = strip_obsidian(text);
    let options = markdown::ParseOptions {
        constructs: markdown::Constructs {
            frontmatter: true,
            ..markdown::Constructs::gfm()
        },
        ..markdown::ParseOptions::gfm()
    };
    let Ok(Node::Root(root)) = markdown::to_mdast(&stripped, &options) else {
        return stripped;
    };
    let lines: Vec<&str> = stripped.split('\n').collect();
    // Each top-level block: its node and its lines.
    let blocks: Vec<(&Node, usize, usize)> = root
        .children
        .iter()
        .filter_map(|node| {
            let at = node.position()?;
            Some((node, at.start.line - 1, at.end.line.min(lines.len())))
        })
        .collect();
    let level = |&(node, start, _): &(&Node, usize, usize)| match node {
        // An underlined heading ends no section.
        Node::Heading(heading) if lines[start].trim_start().starts_with('#') => heading.depth,
        _ => 7,
    };
    let chosen: &[(&Node, usize, usize)] = if anchor.is_empty() {
        &blocks
    } else if let Some(id) = anchor.strip_prefix('^') {
        let id = regex(&format!(r"(?:^|\s)\^{}\s*$", regex::escape(id)));
        match text.lines().position(|line| id.is_match(line)) {
            Some(at) => blocks
                .iter()
                .position(|&(_, start, end)| start <= at && at < end)
                .map_or(&[][..], |i| &blocks[i..=i]),
            None => &[],
        }
    } else {
        let want = normalize_heading(anchor);
        let slug = heading_slug(anchor);
        let start = blocks.iter().position(|&(node, start, end)| {
            if !matches!(node, Node::Heading(_)) {
                return false;
            }
            let source = lines[start..end].join("\n");
            normalize_heading(&source) == want
                || heading_slug(source.trim_start_matches('#').trim_start()) == slug
        });
        match start {
            Some(i) => {
                let top = level(&blocks[i]);
                let end = blocks[i + 1..]
                    .iter()
                    .position(|b| matches!(b.0, Node::Heading(_)) && level(b) <= top)
                    .map_or(blocks.len(), |n| i + 1 + n);
                &blocks[i..end]
            }
            None => &[],
        }
    };
    chosen
        .iter()
        .filter(|(node, ..)| !matches!(node, Node::Yaml(_) | Node::Toml(_)))
        .map(|&(_, start, end)| lines[start..end].join("\n"))
        .collect::<Vec<_>>()
        .join("\n\n")
}

fn normalize_heading(text: &str) -> String {
    let text = text.trim_start_matches('#').trim_start();
    let text = text.trim_end().trim_end_matches('#');
    text.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}

/// `headingSlug` (obsidian.ts).
fn heading_slug(text: &str) -> String {
    let lower = text.trim().to_lowercase();
    let kept = NOT_SLUG.replace_all(&lower, "");
    SPACES.replace_all(&kept, "-").into_owned()
}

/// The rows of a copy.
#[derive(Default)]
struct Rows {
    /// Each row's cells, and whether it is far below the one before.
    rows: Vec<(bool, Vec<String>)>,
    /// Whether the next row is far below the last.
    gap: bool,
    /// The last thing written is in an embed's box: the next row is far below
    /// it, whatever it is in.
    below_view: bool,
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
        self.rows.push((self.gap || self.below_view, vec![text]));
        self.gap = false;
        self.below_view = false;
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
            first.0 = self.gap || self.below_view;
            self.gap = false;
            self.below_view = other.below_view;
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

/// Where the text of some inlines goes. A view in the line (an embed) takes
/// rows of its own, and the text before and after it is written apart.
struct Line {
    /// The next text is beside the last one (a table's later cell).
    cell: bool,
    /// An embed starts beside the text before it (a table cell), not below it.
    beside: bool,
    /// A view was written.
    split: bool,
    /// The line is a table cell's.
    table: bool,
}

impl Line {
    fn new(beside: bool) -> Self {
        Line {
            cell: false,
            beside,
            split: false,
            table: false,
        }
    }
}

struct Writer<'a> {
    rows: &'a mut Rows,
    notes: &'a mut Notes,
    seen: &'a [String],
    /// In a heading: the note embeds, by name and anchor, to write below it.
    lifted: Option<Vec<(String, String)>>,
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
                // The embeds of a heading are a paragraph below it (obsidian.ts).
                self.lifted = Some(Vec::new());
                let text = self.line(content, &mut Line::new(false));
                let embeds = self.lifted.take().unwrap_or_default();
                // Empty, when it held nothing but embeds, it is still a line.
                self.rows.row(text);
                if !embeds.is_empty() {
                    self.rows.gap = true;
                    let mut line = Line::new(false);
                    for (name, anchor) in embeds {
                        self.embed(&name, &anchor, &mut String::new(), Some(&mut line));
                    }
                }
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
                    let mut embedded = false;
                    for (c, cell) in row.iter().enumerate() {
                        let mut line = Line::new(true);
                        line.table = true;
                        // After an embed, the next cells are below it.
                        line.cell = c > 0 && !embedded;
                        let text = self.line(&cell.content, &mut line);
                        embedded |= line.split;
                        match line {
                            Line { split: true, .. } if text.trim().is_empty() => {}
                            Line { cell: true, .. } => self.rows.cell(text),
                            _ => self.rows.row(text),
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
        let mut line = Line::new(false);
        let text = self.line(content, &mut line);
        if !text.trim().is_empty() {
            self.rows.row(text);
        } else if !line.split {
            // Images with nothing around them are views of their own, without text.
            self.rows.gap = true;
        }
    }

    /// The text of `content` after the last view in it, the text and views
    /// before that written.
    fn line(&mut self, content: &[Inline], line: &mut Line) -> String {
        let mut out = String::new();
        self.inline_text(content, &mut out, Some(line));
        out
    }

    /// The text of `content` where nothing is drawn but text (a callout's or a
    /// disclosure's title): an embed is its name.
    fn inlines(&mut self, content: &[Inline]) -> String {
        let mut out = String::new();
        self.inline_text(content, &mut out, None);
        out
    }

    /// Writes the text before a view and the view's first text, and leaves
    /// `out` for the text after the view.
    fn view_start(&mut self, first: String, out: &mut String, line: &mut Line) {
        let before = std::mem::take(out);
        if line.cell {
            self.rows.cell(before);
        } else if !before.trim().is_empty() || (line.beside && !line.split) {
            self.rows.row(before);
        }
        if line.beside {
            self.rows.cell(first);
        } else {
            self.rows.row(first);
        }
        line.cell = false;
        line.split = true;
    }

    /// An embed: of a note, the note as `NoteEmbed` draws it. A picture has no
    /// text; a file that is not there, and any other, is its name in the line.
    fn embed(&mut self, name: &str, anchor: &str, out: &mut String, line: Option<&mut Line>) {
        let shown = match (name.is_empty(), anchor.is_empty()) {
            (false, _) => name,
            (true, false) => anchor,
            (true, true) => "file",
        };
        let from = self.seen.last().cloned().unwrap_or_default();
        let target = Vault::resolve_attachment(self.notes.vault.clone(), name.to_string(), from);
        let (Some(path), true, Some(line)) = (&target.path, target.note, line) else {
            if target.path.as_deref().is_none_or(|path| !is_image(path)) {
                out.push_str(shown);
            }
            return;
        };
        let path = path.clone();
        if let Some(lifted) = &mut self.lifted {
            lifted.push((name.to_string(), anchor.to_string()));
            return;
        }
        self.view_start("↪ ".to_string(), out, line);
        self.rows.cell(shown.to_string());
        let circular = self.seen.contains(&path);
        // The open note is at depth 0: three notes are shown inside it.
        let too_deep = self.seen.len() > 3;
        self.rows.gap = false;
        if circular {
            self.rows
                .row("This embed would contain itself.".to_string());
        }
        if too_deep {
            self.rows.row("Too many embedded notes deep.".to_string());
        }
        if !circular
            && !too_deep
            && let Some(source) = self.notes.embedded(&path, anchor)
        {
            let mut seen = self.seen.to_vec();
            seen.push(path);
            write_document(self.rows, self.notes, &seen, &source);
        }
        // The next text is far below the box, but for a table's next cell.
        self.rows.below_view = !line.table;
        self.rows.gap = false;
    }

    fn inline_text(&mut self, content: &[Inline], out: &mut String, mut line: Option<&mut Line>) {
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
                | Inline::Link { content, .. } => {
                    self.inline_text(content, out, line.as_deref_mut())
                }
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
                        "obsidian-embed" => {
                            let (name, anchor) = (attribute("1"), attribute("2"));
                            self.embed(&name, &anchor, out, line.as_deref_mut());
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
    [
        "png", "jpg", "jpeg", "jpe", "gif", "bmp", "ico", "svg", "webp",
    ]
    .contains(&extension.as_str())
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

static NOT_SLUG: LazyLock<Regex> = LazyLock::new(|| regex(r"[^\p{L}\p{N}\s_-]"));
static SPACES: LazyLock<Regex> = LazyLock::new(|| regex(r"\s+"));
static TASK_STATUS: LazyLock<Regex> =
    LazyLock::new(|| regex(r"^([ \t]*(?:[-+*]|\d{1,9}[.)])[ \t]+)\[([^ \]xX])\]([ \t]+)"));
static BLOCK_ID: LazyLock<Regex> = LazyLock::new(|| regex(r"(?:^|[ \t]+)\^[A-Za-z0-9_-]+[ \t]*$"));
static CALLOUT_START: LazyLock<Regex> =
    LazyLock::new(|| regex(r"^\[!([^\]\n]+)\]([+-]?)(?:[ \t]+(.*))?$"));
static QUOTE: LazyLock<Regex> = LazyLock::new(|| regex(r"^ {0,3}> ?"));

/// `taskStatusSource`: Obsidian's other task statuses as unchecked tasks.
fn task_status_source(source: &str) -> String {
    source
        .split('\n')
        .map(|line| TASK_STATUS.replace(line, "${1}[ ]${3}${2} "))
        .collect::<Vec<_>>()
        .join("\n")
}

/// `stripObsidian`: comments and block ids blanked with spaces.
fn strip_obsidian(source: &str) -> String {
    let source = source.replace("\r\n", "\n").replace('\r', "\n");
    if !source.contains("%%") && !source.contains('^') {
        return source;
    }
    let mut fence = None;
    let mut comment = false;
    let mut out = Vec::new();
    for line in source.split('\n') {
        if let Some(open) = fence {
            if closes_fence(line, open) {
                fence = None;
            }
            out.push(line.to_string());
            continue;
        }
        if !comment && let Some(open) = fence_open(line) {
            fence = Some(open);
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
        // A blanked character is as many spaces as its UTF-16 units.
        let mut blanked = String::with_capacity(line.len());
        for (at, c) in line.char_indices() {
            if bytes[at] == b' ' && c != ' ' {
                blanked.extend(std::iter::repeat_n(' ', c.len_utf16()));
            } else {
                blanked.push(c);
            }
        }
        if !comment && let Some(id) = BLOCK_ID.find(&blanked) {
            // Spaces, as `stripObsidian` leaves: two at a line's end break it.
            let start = id.start();
            let spaces = " ".repeat(blanked.len() - start);
            blanked.replace_range(start.., &spaces);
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

    fn copy(blocks: &[Source], from: usize, to: Option<usize>) -> String {
        let mut notes = Notes::new(String::new(), "/note.md".to_string());
        copy_text(blocks, "", from, to, &mut notes)
    }

    fn markdown(sources: &[&str], from: usize, to: Option<usize>) -> String {
        let blocks: Vec<Source> = sources
            .iter()
            .map(|s| ("markdown", s.to_string()))
            .collect();
        copy(&blocks, from, to)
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
        assert_eq!(markdown(&["one ^id\ntwo"], 0, None), "one\ntwo");
    }

    #[test]
    fn blocks_are_taken_from_their_lines_as_the_preview_shows_them() {
        let text = "---\na: 1\n---\n\n```mermaid\n  A-->B\n```\n\n    code\n\n%%\nhidden\n%%\nlast";
        let blocks = blocks_of(text, 0, 9, Some("a\t1".to_string()));
        assert_eq!(copy(&blocks, 0, None), "a\t1\n  A-->B\n\ncode\n\nlast");
    }

    #[test]
    fn an_embed_takes_the_section_its_anchor_names() {
        let text =
            "---\nk: v\n---\n# A\n\none ^x\n\n## B b\n\ntwo\n\n```\n## no\n```\n\n## C\n\nthree";
        assert_eq!(
            embed_source(text, "b b"),
            "## B b\n\ntwo\n\n```\n## no\n```"
        );
        assert_eq!(embed_source(text, "^x"), "one   ");
        assert_eq!(embed_source(text, "missing"), "");
        assert!(embed_source(text, "").starts_with("# A\n\none"));
    }

    /// Timed at the size the app promises: 26,000 lines of a note.
    #[test]
    fn a_26_000_line_note_is_built_within_budget() {
        let text: String = (0..13_000)
            .map(|i| format!("Paragraph {i}: **中文** 😀 [text](a.md).\n\n"))
            .collect();
        let _alone = crate::testing::alone();
        let (taken, copied) =
            crate::testing::timed(|| copy(&blocks_of(&text, 0, 12_999, None), 0, None));
        assert!(copied.ends_with("Paragraph 12999: 中文 😀 text."));
        crate::testing::expect_within_budget(
            "copy text of 13,000 blocks",
            taken,
            std::time::Duration::from_millis(1000),
        );
    }
}
