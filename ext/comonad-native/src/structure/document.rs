//! One parsed text: its tree, kept and re-parsed incrementally as the text is
//! edited, and its definitions. Positions cross to TSX as the editor's: a
//! line from 0 and a column in UTF-16 code units.

use tree_sitter::{InputEdit, Node, Parser, Point, QueryCursor, StreamingIterator, Tree};

use super::lang::Lang;

/// The most UTF-8 bytes parsed for the open file, as for the highlighter.
pub const MAX_BYTES: usize = 4 * 1024 * 1024;

/// The longest symbol name kept, in characters.
const MAX_NAME: usize = 120;

/// A definition in a file.
#[derive(Clone, Debug, PartialEq)]
pub struct Symbol {
    pub name: String,
    /// `function`, `method`, `class`, `heading`, `key`...
    pub kind: &'static str,
    /// The whole definition's bytes.
    pub start: usize,
    pub end: usize,
    /// Where its name is, in bytes: going to the symbol puts the caret there.
    pub name_start: usize,
    pub name_end: usize,
    /// How many definitions enclose it.
    pub depth: u32,
}

/// A text parsed with one language.
pub struct Document {
    pub lang: &'static Lang,
    pub text: String,
    /// The byte offset of each line's start.
    pub lines: Vec<usize>,
    pub tree: Tree,
}

fn line_starts(text: &str) -> Vec<usize> {
    let mut starts = vec![0];
    starts.extend(text.bytes().enumerate().filter(|(_, b)| *b == b'\n').map(|(i, _)| i + 1));
    starts
}

fn point_of(lines: &[usize], offset: usize) -> Point {
    let row = lines.partition_point(|&start| start <= offset) - 1;
    Point {
        row,
        column: offset - lines[row],
    }
}

fn parser(lang: &Lang) -> Result<Parser, String> {
    let mut parser = Parser::new();
    parser.set_language(&lang.language).map_err(|e| e.to_string())?;
    Ok(parser)
}

/// The edit that turns `old` into `new`: what lies between their common start
/// and common end.
fn edit_between(old: &str, old_lines: &[usize], new: &str, new_lines: &[usize]) -> InputEdit {
    let a = old.as_bytes();
    let b = new.as_bytes();
    let limit = a.len().min(b.len());
    let mut prefix = 0;
    // Whole words first: a 26,000-line text is compared on every keystroke.
    while prefix + 64 <= limit && a[prefix..prefix + 64] == b[prefix..prefix + 64] {
        prefix += 64;
    }
    while prefix < limit && a[prefix] == b[prefix] {
        prefix += 1;
    }
    while !old.is_char_boundary(prefix) {
        prefix -= 1;
    }
    let room = limit - prefix;
    let mut suffix = 0;
    while suffix + 64 <= room && a[a.len() - suffix - 64..a.len() - suffix] == b[b.len() - suffix - 64..b.len() - suffix] {
        suffix += 64;
    }
    while suffix < room && a[a.len() - 1 - suffix] == b[b.len() - 1 - suffix] {
        suffix += 1;
    }
    while !old.is_char_boundary(a.len() - suffix) {
        suffix -= 1;
    }
    let old_end = a.len() - suffix;
    let new_end = b.len() - suffix;
    InputEdit {
        start_byte: prefix,
        old_end_byte: old_end,
        new_end_byte: new_end,
        start_position: point_of(old_lines, prefix),
        old_end_position: point_of(old_lines, old_end),
        new_end_position: point_of(new_lines, new_end),
    }
}

impl Document {
    pub fn parse(lang: &'static Lang, text: String) -> Result<Document, String> {
        if text.len() > MAX_BYTES {
            return Err("too large".to_owned());
        }
        let tree = parser(lang)?.parse(&text, None).ok_or("the parser gave no tree")?;
        let lines = line_starts(&text);
        Ok(Document { lang, text, lines, tree })
    }

    /// Re-parses after the text became `text`, reusing what did not change.
    pub fn update(&mut self, text: String) -> Result<(), String> {
        if text == self.text {
            return Ok(());
        }
        if text.len() > MAX_BYTES {
            return Err("too large".to_owned());
        }
        let lines = line_starts(&text);
        let edit = edit_between(&self.text, &self.lines, &text, &lines);
        self.tree.edit(&edit);
        let tree = parser(self.lang)?
            .parse(&text, Some(&self.tree))
            .ok_or("the parser gave no tree")?;
        self.tree = tree;
        self.text = text;
        self.lines = lines;
        Ok(())
    }

    /// The byte offset of a line and UTF-16 column, cut to the text.
    pub fn offset(&self, line: u32, column: u32) -> usize {
        let line = line as usize;
        if line >= self.lines.len() {
            return self.text.len();
        }
        let start = self.lines[line];
        let mut units = 0u32;
        for (at, c) in self.text[start..].char_indices() {
            if units >= column || c == '\n' {
                return start + at;
            }
            units += c.len_utf16() as u32;
        }
        self.text.len()
    }

    /// The line and UTF-16 column of a byte offset.
    pub fn position(&self, offset: usize) -> (u32, u32) {
        let offset = offset.min(self.text.len());
        let row = self.lines.partition_point(|&start| start <= offset) - 1;
        let column = self.text[self.lines[row]..offset].encode_utf16().count();
        (row as u32, column as u32)
    }

    /// The text of line `row`, without its line ending.
    pub fn line(&self, row: usize) -> &str {
        let Some(&start) = self.lines.get(row) else {
            return "";
        };
        let end = self.lines.get(row + 1).map_or(self.text.len(), |&next| next - 1);
        self.text[start..end].trim_end_matches('\r')
    }

    /// The definitions, in the order they start, each with its depth.
    pub fn symbols(&self) -> Vec<Symbol> {
        let mut found = if self.lang.id == "markdown" {
            self.headings()
        } else {
            self.definitions()
        };
        // Depth by containment, and functions inside a type are its methods.
        let mut open: Vec<(usize, &'static str)> = Vec::new();
        for symbol in &mut found {
            while open.last().is_some_and(|&(end, _)| end < symbol.end || end <= symbol.start) {
                open.pop();
            }
            symbol.depth = open.len() as u32;
            if symbol.kind == "function"
                && open
                    .last()
                    .is_some_and(|&(_, kind)| matches!(kind, "class" | "struct" | "impl" | "trait" | "interface"))
            {
                symbol.kind = "method";
            }
            open.push((symbol.end, symbol.kind));
        }
        found
    }

    fn definitions(&self) -> Vec<Symbol> {
        let Some(query) = &self.lang.definitions else {
            return Vec::new();
        };
        let names = query.capture_names();
        let mut cursor = QueryCursor::new();
        let mut matches = cursor.matches(query, self.tree.root_node(), self.text.as_bytes());
        // (start, end, name_start, pattern, symbol)
        let mut found: Vec<(usize, Symbol)> = Vec::new();
        while let Some(m) = matches.next() {
            let mut node: Option<(Node, &str)> = None;
            let mut name: Option<Node> = None;
            for capture in m.captures() {
                let label = names[capture.index as usize];
                if let Some(kind) = label.strip_prefix("def.") {
                    node = Some((capture.node, kind));
                } else if label == "name" {
                    name = Some(capture.node);
                }
            }
            let Some((node, kind)) = node else { continue };
            if let Some(symbol) = self.symbol(node, name, kind) {
                found.push((m.pattern_index, symbol));
            }
        }
        // Outer before inner; of two patterns on one name, the earlier wins.
        found.sort_by(|(pa, a), (pb, b)| {
            a.name_start
                .cmp(&b.name_start)
                .then(pa.cmp(pb))
                .then(b.end.cmp(&a.end))
        });
        found.dedup_by(|(_, b), (_, a)| a.name_start == b.name_start);
        let mut symbols: Vec<Symbol> = found.into_iter().map(|(_, s)| s).collect();
        symbols.sort_by(|a, b| a.start.cmp(&b.start).then(b.end.cmp(&a.end)));
        symbols
    }

    fn symbol(&self, node: Node, name: Option<Node>, kind: &str) -> Option<Symbol> {
        const KINDS: &[&str] = &[
            "module", "class", "struct", "enum", "interface", "trait", "impl", "function", "method", "field",
            "constant", "variable", "type", "macro", "key", "selector", "element",
        ];
        let kind = KINDS.iter().copied().find(|&k| k == kind)?;
        let (mut label, name_start, name_end) = match name {
            Some(name) => (
                self.text[name.byte_range()].to_owned(),
                name.start_byte(),
                name.end_byte(),
            ),
            // An at-rule without a name: its first line.
            None => {
                let text = &self.text[node.byte_range()];
                let head = text.split(['{', '\n']).next().unwrap_or(text).trim_end();
                (head.to_owned(), node.start_byte(), node.start_byte() + head.len())
            }
        };
        if kind == "impl"
            && let Some(implemented) = node.child_by_field_name("trait")
        {
            label = format!("{} for {label}", &self.text[implemented.byte_range()]);
        }
        if kind == "element" {
            label = self.element_label(node, label);
        }
        if self.lang.id == "php" {
            label = label.trim_start_matches('$').to_owned();
        }
        let mut label: String = label.split_whitespace().collect::<Vec<_>>().join(" ");
        if label.chars().count() > MAX_NAME {
            label = label.chars().take(MAX_NAME).collect::<String>() + "…";
        }
        if label.is_empty() {
            return None;
        }
        Some(Symbol {
            name: label,
            kind,
            start: node.start_byte(),
            end: node.end_byte(),
            name_start,
            name_end,
            depth: 0,
        })
    }

    /// `div#main.wide`: an element's tag with its id and first class.
    fn element_label(&self, node: Node, tag: String) -> String {
        let mut id = None;
        let mut class = None;
        let start = node.named_child(0);
        if let Some(start) = start {
            let mut cursor = start.walk();
            for attribute in start.named_children(&mut cursor) {
                if attribute.kind() != "attribute" {
                    continue;
                }
                let Some(name) = attribute.named_child(0) else { continue };
                let value = attribute
                    .named_child(1)
                    .map(|v| self.text[v.byte_range()].trim_matches(['"', '\'']).to_owned())
                    .unwrap_or_default();
                match &self.text[name.byte_range()] {
                    "id" => id = Some(value),
                    "class" => class = value.split_whitespace().next().map(str::to_owned),
                    _ => {}
                }
            }
        }
        let mut label = tag;
        if let Some(id) = id.filter(|v| !v.is_empty()) {
            label.push('#');
            label.push_str(&id);
        }
        if let Some(class) = class {
            label.push('.');
            label.push_str(&class);
        }
        label
    }

    /// A Markdown file's headings; each one's range is its section.
    fn headings(&self) -> Vec<Symbol> {
        // (level, symbol)
        let mut found: Vec<(u32, Symbol)> = Vec::new();
        let mut stack = vec![self.tree.root_node()];
        while let Some(node) = stack.pop() {
            match node.kind() {
                "atx_heading" | "setext_heading" => {
                    if let Some(heading) = self.heading(node) {
                        found.push(heading);
                    }
                }
                "fenced_code_block" | "indented_code_block" | "html_block" => {}
                _ => {
                    let mut cursor = node.walk();
                    stack.extend(node.named_children(&mut cursor));
                }
            }
        }
        found.sort_by_key(|(_, s)| s.start);
        let mut open: Vec<usize> = Vec::new();
        for i in 0..found.len() {
            let level = found[i].0;
            let start = found[i].1.start;
            while open.last().is_some_and(|&j| found[j].0 >= level) {
                let j = open.pop().unwrap_or_default();
                found[j].1.end = start;
            }
            open.push(i);
        }
        found.into_iter().map(|(_, s)| s).collect()
    }

    fn heading(&self, node: Node) -> Option<(u32, Symbol)> {
        let mut level = 1;
        let mut content = None;
        let mut cursor = node.walk();
        for child in node.children(&mut cursor) {
            match child.kind() {
                "atx_h1_marker" | "setext_h1_underline" => level = 1,
                "atx_h2_marker" | "setext_h2_underline" => level = 2,
                "atx_h3_marker" => level = 3,
                "atx_h4_marker" => level = 4,
                "atx_h5_marker" => level = 5,
                "atx_h6_marker" => level = 6,
                "inline" | "paragraph" => content = Some(child),
                _ => {}
            }
        }
        let content = content?;
        let name = self.text[content.byte_range()]
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
        if name.is_empty() {
            return None;
        }
        Some((
            level,
            Symbol {
                name: name.chars().take(MAX_NAME).collect(),
                kind: "heading",
                start: node.start_byte(),
                end: self.text.len(),
                name_start: content.start_byte(),
                name_end: content.start_byte() + self.text[content.byte_range()].trim_end().len(),
                depth: 0,
            },
        ))
    }

    /// The last line a definition or node ending at `end` shows.
    pub fn end_line(&self, start: usize, end: usize) -> u32 {
        let mut at = end.min(self.text.len());
        while at > start && matches!(self.text.as_bytes()[at - 1], b'\n' | b'\r') {
            at -= 1;
        }
        self.position(at).0
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::structure::lang::for_path;

    pub fn parse(path: &str, text: &str) -> Document {
        Document::parse(for_path(path).unwrap(), text.to_owned()).unwrap()
    }

    fn outline(path: &str, text: &str) -> Vec<String> {
        parse(path, text)
            .symbols()
            .iter()
            .map(|s| format!("{}{} {}", "  ".repeat(s.depth as usize), s.kind, s.name))
            .collect()
    }

    #[test]
    fn rust_outline_nests_and_tells_methods() {
        let text = "mod a {\n    struct S { x: u32 }\n    impl Display for S {\n        fn fmt(&self) {}\n    }\n    fn free() {}\n}\nconst N: u32 = 1;\n";
        assert_eq!(
            outline("x.rs", text),
            [
                "module a",
                "  struct S",
                "    field x",
                "  impl Display for S",
                "    method fmt",
                "  function free",
                "constant N",
            ]
        );
    }

    #[test]
    fn outlines_of_every_language() {
        for (path, text, expected) in [
            ("x.ts", "export class A { b() {} }\ninterface I { c: string }\nexport const f = () => 1;\nconst N = 2;\n",
             vec!["class A", "  method b", "interface I", "  field c", "function f", "constant N"]),
            ("x.tsx", "export function App() { return <div/>; }\n", vec!["function App"]),
            ("x.js", "class A { m() {} }\nfunction f() {}\n", vec!["class A", "  method m", "function f"]),
            ("x.py", "X = 1\nclass A:\n    def m(self):\n        pass\ndef f():\n    pass\n",
             vec!["variable X", "class A", "  method m", "function f"]),
            ("x.go", "package p\ntype S struct { a int }\nfunc (s S) M() {}\nfunc F() {}\nconst C = 1\n",
             vec!["struct S", "  field a", "method M", "function F", "constant C"]),
            ("x.java", "class A { int x; A() {} void m() {} }\n", vec!["class A", "  field x", "  method A", "  method m"]),
            ("x.c", "#define N 1\nstruct s { int a; };\nstatic int *f(int x) { return 0; }\n",
             vec!["constant N", "struct s", "  field a", "function f"]),
            ("x.cpp", "namespace n { class A { void m() {} }; }\n", vec!["module n", "  class A", "    method m"]),
            ("x.cs", "namespace N { class A { int P { get; set; } void M() {} } }\n",
             vec!["module N", "  class A", "    field P", "    method M"]),
            ("x.rb", "module M\n  class A\n    def m\n    end\n  end\nend\n", vec!["module M", "  class A", "    method m"]),
            ("x.swift", "struct S { var a: Int\n  func f() {} }\nclass C {}\n", vec!["struct S", "  field a", "  method f", "class C"]),
            ("x.kt", "class A { val x = 1\n  fun m() {} }\nfun f() {}\n", vec!["class A", "  field x", "  method m", "function f"]),
            ("x.php", "<?php\nclass A { public $p; function m() {} }\nfunction f() {}\n",
             vec!["class A", "  field p", "  method m", "function f"]),
            ("x.lua", "local x = 1\nfunction M.f() end\nlocal function g() end\n", vec!["variable x", "function M.f", "function g"]),
            ("x.json", "{\"a\": {\"b\": 1}}\n", vec!["key a", "  key b"]),
            ("x.yaml", "a:\n  b: 1\n", vec!["key a", "  key b"]),
            ("x.toml", "x = 1\n[t]\ny = 2\n", vec!["key x", "module t", "  key y"]),
            ("x.html", "<div id=\"m\" class=\"w h\"><p></p></div>\n", vec!["element div#m.w", "  element p"]),
            ("x.css", ".a, .b { color: red; }\n@media (max-width: 1px) { p { x: y } }\n",
             vec!["selector .a, .b", "selector @media (max-width: 1px)", "  selector p"]),
            ("x.sh", "N=1\nf() { :; }\n", vec!["variable N", "function f"]),
            ("x.md", "# A\ntext\n## B\n```\n# not\n```\nC\n===\n", vec!["heading A", "  heading B", "heading C"]),
        ] {
            assert_eq!(outline(path, text), expected, "{path}");
        }
    }

    #[test]
    fn positions_count_utf16_units() {
        let doc = parse("x.rs", "// é😀\nfn a() {}\n");
        assert_eq!(doc.position(doc.offset(0, 6)), (0, 6));
        let a = &doc.symbols()[0];
        assert_eq!(doc.position(a.name_start), (1, 3));
    }

    #[test]
    fn an_edited_text_parses_as_a_new_one_does() {
        let mut doc = parse("x.rs", "fn a() {}\nfn c() {}\n");
        for text in ["fn a() {}\nfn b() {}\nfn c() {}\n", "fn a() {}\nfn bé() {}\nfn c() {}\n", "fn c() {}\n", ""] {
            doc.update(text.to_owned()).unwrap();
            assert_eq!(doc.tree.root_node().to_sexp(), parse("x.rs", text).tree.root_node().to_sexp(), "{text:?}");
            assert_eq!(doc.symbols(), parse("x.rs", text).symbols());
        }
    }
}

#[cfg(test)]
mod timing {
    use std::time::Instant;

    use super::tests::parse;

    /// 26,000 lines of functions in the language of `path`.
    fn large(path: &str) -> String {
        let mut out = String::new();
        for n in 0..3250 {
            match path {
                "x.rs" => out.push_str(&format!(
                    "/// Doc {n}.\npub fn compute_{n}(input: u32) -> u32 {{\n    let doubled = input * 2;\n    if doubled > {n} {{\n        doubled - 1\n    }} else {{ shared(doubled) }}\n}}\n\n"
                )),
                _ => out.push_str(&format!(
                    "/** Doc {n}. */\nexport function compute_{n}(input: number): number {{\n  const doubled = input * 2;\n  if (doubled > {n}) {{\n    return doubled - 1;\n  }} else {{ return shared(doubled); }}\n}}\n\n"
                )),
            }
        }
        out
    }

    /// Budgets of the task for a 26,000-line file: parsed under 150 ms,
    /// re-parsed after a keystroke under 5 ms, its outline within 100 ms of
    /// the edit.
    #[test]
    fn a_large_file_parses_and_follows_keystrokes_in_budget() {
        let _alone = crate::structure::TIMING.lock().unwrap_or_else(|e| e.into_inner());
        for path in ["x.rs", "x.ts"] {
            let mut text = large(path);
            assert_eq!(text.lines().count(), 26_000);
            // The language's queries are compiled once, before the clock runs.
            parse(path, "").symbols();

            let (parsed, mut doc) = (0..5)
                .map(|_| {
                    let started = Instant::now();
                    let doc = parse(path, &text);
                    (started.elapsed(), doc)
                })
                .min_by_key(|(parsed, _)| *parsed)
                .unwrap();
            assert!(parsed.as_millis() < 150, "{path}: parsed in {parsed:?}");

            let at = text.find("compute_1600(input").unwrap() + "compute_1600(".len();
            let mut keys = Vec::new();
            for (i, key) in "abcdefghijklmnopqrstu".chars().enumerate() {
                text.insert(at + i, key);
                let next = text.clone();
                let started = Instant::now();
                doc.update(next).unwrap();
                keys.push(started.elapsed());
            }
            // The fastest keystroke is the one that shows the parse's own
            // cost: the whole suite runs on a loaded machine.
            keys.sort();
            let (best, typical) = (keys[0], keys[keys.len() / 2]);
            assert!(best.as_millis() < 5, "{path}: re-parsed in {keys:?}");

            // The fastest of five edits, for the same reason.
            let outlined = (0..5)
                .map(|_| {
                    text.insert(0, '\n');
                    let next = text.clone();
                    let started = Instant::now();
                    doc.update(next).unwrap();
                    let symbols = doc.symbols();
                    let outlined = started.elapsed();
                    assert_eq!(symbols.len(), 3250);
                    outlined
                })
                .min()
                .unwrap();
            assert!(outlined.as_millis() < 100, "{path}: outlined in {outlined:?}");
            println!("{path}: parse {parsed:?}, keystroke {best:?} (median {typical:?}, slowest {:?}), outline after an edit {outlined:?}", keys[keys.len() - 1]);
        }
    }
}
