//! What the tree answers about one file: folding ranges, the node to select
//! from a selection, the name at a place, and which of a file's own local
//! definitions a name refers to.

use std::collections::HashSet;

use tree_sitter::{Node, QueryCursor, StreamingIterator};

use super::document::Document;

/// A movement over the syntax tree, from a selection.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Move {
    Expand,
    Parent,
    Next,
    Previous,
    Child,
    Function,
    Class,
}

impl Move {
    pub fn parse(name: &str) -> Option<Move> {
        Some(match name {
            "expand" => Move::Expand,
            "parent" => Move::Parent,
            "next" => Move::Next,
            "previous" => Move::Previous,
            "child" => Move::Child,
            "function" => Move::Function,
            "class" => Move::Class,
            _ => return None,
        })
    }
}

/// Whether `text` could be a name: a word, not punctuation, a number or prose.
pub fn is_name(text: &str) -> bool {
    !text.is_empty()
        && text.len() <= 200
        && !text.starts_with(|c: char| c.is_ascii_digit())
        && text.chars().all(|c| c.is_alphanumeric() || matches!(c, '_' | '$' | '-' | '?' | '!' | '#'))
        && text.chars().any(|c| c.is_alphabetic() || c == '_')
}

/// Whether a leaf node is a name in code: not a word of a comment or a string.
pub fn is_identifier(node: Node, text: &str) -> bool {
    if node.child_count() != 0 || !node.is_named() {
        return false;
    }
    let kind = node.kind();
    if kind.contains("comment") || kind.contains("escape") {
        return false;
    }
    if (kind.contains("string") || kind.contains("content")) && kind != "string_content" {
        return false;
    }
    // A string's content is a name only as a JSON key, which has no references.
    kind != "string_content" && is_name(&text[node.byte_range()])
}

/// Calls `visit` with every node of the tree under `root`.
pub fn walk<'a>(root: Node<'a>, visit: &mut dyn FnMut(Node<'a>)) {
    let mut cursor = root.walk();
    loop {
        visit(cursor.node());
        if cursor.goto_first_child() {
            continue;
        }
        loop {
            if cursor.goto_next_sibling() {
                break;
            }
            if !cursor.goto_parent() {
                return;
            }
        }
    }
}

/// The folding ranges, as (first line, last line hidden): the largest node
/// that starts on each line.
pub fn folds(doc: &Document) -> Vec<(u32, u32)> {
    let mut ends: Vec<u32> = vec![0; doc.lines.len()];
    let mut note = |start: usize, end: u32| {
        if let Some(slot) = ends.get_mut(start) {
            *slot = (*slot).max(end);
        }
    };
    if doc.lang.id == "markdown" {
        for symbol in doc.symbols() {
            let start = doc.position(symbol.start).0;
            note(start as usize, doc.end_line(symbol.start, symbol.end));
        }
    }
    let root = doc.tree.root_node();
    walk(root, &mut |node| {
        if !node.is_named() || node == root {
            return;
        }
        let start = node.start_position().row;
        let mut end = node.end_position().row;
        if node.end_position().column == 0 {
            end = end.saturating_sub(1);
        }
        if end <= start || is_body(doc, node) {
            return;
        }
        // A closing bracket or `end` stays visible under the folded line.
        let last = doc.line(end).trim_start();
        let closes = last.starts_with(['}', ']', ')'])
            || last.starts_with("</")
            || matches!(last.split(|c: char| !c.is_alphanumeric()).next(), Some("end" | "fi" | "done" | "esac"));
        if closes {
            end -= 1;
        }
        if end > start {
            note(start, end as u32);
        }
    });
    ends.iter()
        .enumerate()
        .filter(|&(start, &end)| end as usize > start)
        .map(|(start, &end)| (start as u32, end))
        .collect()
}

/// An indented body that starts on its own line under an earlier header (a
/// Python or Ruby block): the header's own fold covers it, and a fold starting
/// on the body's first statement would surprise.
fn is_body(doc: &Document, node: Node) -> bool {
    let kind = node.kind();
    if !["block", "body", "statements", "mapping", "sequence"].iter().any(|part| kind.contains(part)) {
        return false;
    }
    let at = node.start_position();
    let indented = doc.line(at.row).len() - doc.line(at.row).trim_start().len() == at.column;
    let opens = doc.text[node.start_byte()..].starts_with(['{', '[', '(']);
    indented && !opens && node.parent().is_some_and(|parent| parent.start_position().row < at.row)
}

/// The smallest named node covering `start..end` (for a caret, the node of the
/// character after it, or the word before it).
fn covering(doc: &Document, start: usize, end: usize) -> Option<Node<'_>> {
    let root = doc.tree.root_node();
    if start != end {
        return root.named_descendant_for_byte_range(start, end);
    }
    let after = root.named_descendant_for_byte_range(start, (start + 1).min(doc.text.len()));
    let before = (start > 0)
        .then(|| root.named_descendant_for_byte_range(start - 1, start))
        .flatten();
    match (after, before) {
        (Some(a), Some(b)) if b.child_count() == 0 && a.child_count() > 0 => Some(b),
        (a, b) => a.or(b),
    }
}

/// A definition's or an argument's text, as vim's `if af ic ac ia aa` take it:
/// `(start, end, whole lines)`. Around the cursor, else the next one.
pub fn text_object(doc: &Document, kind: &str, around: bool, at: usize) -> Option<(usize, usize, bool)> {
    let (start, end) = match kind {
        "argument" => return argument(doc, around, at).map(|(start, end)| (start, end, false)),
        "function" => definition(doc, at, &["function", "method", "macro"], &["function", "method", "closure", "lambda", "arrow", "func_literal"])?,
        "class" => definition(doc, at, &["class", "struct", "enum", "trait", "interface", "impl", "module"], &[])?,
        _ => return None,
    };
    let (start, end) = if around { (start, end) } else { body(doc, start, end)? };
    let line_start = doc.text[..start].rfind('\n').map_or(0, |i| i + 1);
    let line_end = doc.text[end..].find('\n').map_or(doc.text.len(), |i| end + i);
    let whole = doc.text[line_start..start].trim().is_empty() && doc.text[end..line_end].trim().is_empty();
    Some((start, end, whole))
}

/// The smallest definition around `at`: one of the outline's kinds, or a node
/// of one of the `anonymous` kinds (a closure); else the next definition.
fn definition(doc: &Document, at: usize, kinds: &[&str], anonymous: &[&str]) -> Option<(usize, usize)> {
    let symbols: Vec<_> = doc.symbols().into_iter().filter(|s| kinds.contains(&s.kind)).collect();
    let named = symbols.iter().filter(|s| s.start <= at && at < s.end).map(|s| (s.start, s.end));
    let mut closure = None;
    let mut node = covering(doc, at, at);
    while let Some(current) = node {
        let kind = current.kind();
        if current.is_named()
            && anonymous.iter().any(|part| kind.contains(part))
            && !kind.contains("type")
            && current.child_by_field_name("body").is_some()
        {
            closure = Some((current.start_byte(), current.end_byte()));
            break;
        }
        node = current.parent();
    }
    named
        .chain(closure)
        .min_by_key(|&(start, end)| end - start)
        .or_else(|| symbols.iter().filter(|s| s.start > at).min_by_key(|s| s.start).map(|s| (s.start, s.end)))
}

/// What is inside the definition at `start..end`: its body without the braces
/// and the blank space around.
fn body(doc: &Document, start: usize, end: usize) -> Option<(usize, usize)> {
    let mut queue = std::collections::VecDeque::from([doc.tree.root_node().descendant_for_byte_range(start, end)?]);
    let mut found = None;
    while let Some(node) = queue.pop_front() {
        let inside = node.child_by_field_name("body").or_else(|| {
            let mut cursor = node.walk();
            let child = node.named_children(&mut cursor).find(|c| {
                let kind = c.kind();
                ["body", "block", "declaration_list", "compound_statement"].iter().any(|part| kind.contains(part))
            });
            child
        });
        if let Some(inside) = inside {
            found = Some(inside);
            break;
        }
        let mut cursor = node.walk();
        queue.extend(node.named_children(&mut cursor));
    }
    let node = found?;
    let (mut from, mut to) = (node.start_byte(), node.end_byte());
    let text = &doc.text[from..to];
    if text.starts_with('{') && text.ends_with('}') && text.len() >= 2 {
        from += 1;
        to -= 1;
    }
    let inner = &doc.text[from..to];
    let from = from + (inner.len() - inner.trim_start().len());
    let to = from + doc.text[from..to].trim_end().len();
    Some((from, to))
}

/// The argument or parameter around `at` (else the next in its list): the
/// items between a pair of brackets, split at its commas.
fn argument(doc: &Document, around: bool, at: usize) -> Option<(usize, usize)> {
    let mut node = covering(doc, at, at);
    while let Some(current) = node {
        node = current.parent();
        let mut cursor = current.walk();
        let children: Vec<Node> = current.children(&mut cursor).collect();
        let open = children.iter().position(|c| !c.is_named() && matches!(c.kind(), "(" | "[" | "<" | "|" | "{"));
        let Some(open) = open else { continue };
        let closing = match children[open].kind() {
            "(" => ")",
            "[" => "]",
            "<" => ">",
            "{" => "}",
            _ => "|",
        };
        let Some(close) = children.iter().rposition(|c| !c.is_named() && c.kind() == closing) else { continue };
        if close <= open || at < children[open].start_byte() || at >= children[close].end_byte() {
            continue;
        }
        let kind = current.kind();
        let commas = children[open..close].iter().any(|c| c.kind() == ",");
        let lists = ["argument", "parameter", "array", "tuple", "list", "call", "function", "method", "declaration", "signature", "token_tree"];
        // A brace holds arguments only in an object or a list, never a body.
        if closing == "}" && !(commas && ["object", "dictionary", "set", "literal", "pattern", "use_list"].iter().any(|part| kind.contains(part))) {
            continue;
        }
        if !commas && !lists.iter().any(|part| kind.contains(part)) {
            continue;
        }
        // The items: what lies between two commas, comments aside.
        let mut items: Vec<(usize, usize)> = Vec::new();
        let mut item: Option<(usize, usize)> = None;
        for child in &children[open + 1..close] {
            if child.kind() == "," {
                items.extend(item.take());
            } else if !child.kind().contains("comment") {
                let start = item.map_or(child.start_byte(), |(start, _)| start);
                item = Some((start, child.end_byte()));
            }
        }
        items.extend(item);
        if items.is_empty() {
            continue;
        }
        let index = items.iter().position(|&(_, end)| at < end).unwrap_or(items.len() - 1);
        let (start, end) = items[index];
        return Some(match (around, items.get(index + 1), index.checked_sub(1)) {
            (false, _, _) => (start, end),
            (true, Some(&(next, _)), _) => (start, next),
            (true, None, Some(previous)) => (items[previous].1, end),
            (true, None, None) => (start, end),
        });
    }
    None
}

/// The outermost node with the same range as `node`, below the root.
fn outermost(mut node: Node) -> Node {
    while let Some(parent) = node.parent() {
        if parent.parent().is_none() || parent.byte_range() != node.byte_range() {
            break;
        }
        node = parent;
    }
    node
}

/// Where `movement` goes from the selection `start..end`; `None` when there is
/// nowhere to go.
pub fn select(doc: &Document, start: usize, end: usize, movement: Move) -> Option<(usize, usize)> {
    let range = |node: Node| (node.start_byte(), node.end_byte());
    if matches!(movement, Move::Function | Move::Class) {
        let wanted: &[&str] = match movement {
            Move::Function => &["function", "method", "macro"],
            _ => &["class", "struct", "enum", "trait", "interface", "impl", "module"],
        };
        return doc
            .symbols()
            .into_iter()
            .filter(|s| wanted.contains(&s.kind))
            .filter(|s| s.start <= start && end <= s.end && (s.start, s.end) != (start, end))
            .min_by_key(|s| s.end - s.start)
            .map(|s| (s.start, s.end));
    }
    let mut node = covering(doc, start, end)?;
    if movement == Move::Expand {
        loop {
            let (from, to) = range(node);
            if from <= start && end <= to && (to - from) > (end - start) {
                return Some((from, to));
            }
            node = node.parent()?;
        }
    }
    let node = outermost(node);
    match movement {
        Move::Parent => {
            let mut parent = node.parent()?;
            while parent.byte_range() == node.byte_range() || (!parent.is_named() && parent.parent().is_some()) {
                parent = parent.parent()?;
            }
            Some(range(parent))
        }
        Move::Next => node.next_named_sibling().map(range),
        Move::Previous => node.prev_named_sibling().map(range),
        Move::Child => {
            let mut at = node;
            loop {
                let child = at.named_child(0)?;
                if child.byte_range() != node.byte_range() {
                    return Some(range(child));
                }
                at = child;
            }
        }
        Move::Expand | Move::Function | Move::Class => None,
    }
}

/// The name at byte `offset` (inside it or just after it).
pub fn name_at(doc: &Document, offset: usize) -> Option<Node<'_>> {
    let root = doc.tree.root_node();
    [Some(offset), offset.checked_sub(1)]
        .into_iter()
        .flatten()
        .filter_map(|at| root.descendant_for_byte_range(at, (at + 1).min(doc.text.len())))
        .find(|&node| is_identifier(node, &doc.text))
}

/// A file's scopes and the names each defines locally.
pub struct Locals<'a> {
    /// Byte ranges, outermost first.
    scopes: Vec<(usize, usize)>,
    /// (index of its innermost scope, the defining name node)
    definitions: Vec<(usize, Node<'a>)>,
}

/// Whether a leaf of a captured pattern is a name it binds, and not a type, a
/// member or a key.
fn binds(node: Node, text: &str) -> bool {
    let kind = node.kind();
    is_identifier(node, text)
        && !matches!(kind, "type_identifier" | "field_identifier" | "property_identifier")
}

/// The identifiers `pattern` binds: itself, or those inside it, leaving out
/// member and index targets (`self.x = 1` binds nothing).
fn bound<'a>(pattern: Node<'a>, text: &str, out: &mut Vec<Node<'a>>) {
    let kind = pattern.kind();
    if ["attribute", "member", "subscript", "field_expression", "index", "selector", "call", "type"]
        .iter()
        .any(|part| kind.contains(part) && pattern.child_count() > 0)
    {
        return;
    }
    if pattern.child_count() == 0 {
        if binds(pattern, text) {
            out.push(pattern);
        }
        return;
    }
    // A typed parameter's own name is its pattern; a type after it is skipped above.
    let mut cursor = pattern.walk();
    for child in pattern.named_children(&mut cursor) {
        bound(child, text, out);
    }
}

impl<'a> Locals<'a> {
    pub fn of(doc: &'a Document) -> Locals<'a> {
        let mut scopes = Vec::new();
        let mut names = Vec::new();
        if let Some(query) = &doc.lang.locals {
            let captures = query.capture_names();
            let mut cursor = QueryCursor::new();
            let mut matches = cursor.matches(query, doc.tree.root_node(), doc.text.as_bytes());
            while let Some(m) = matches.next() {
                for capture in m.captures() {
                    if captures[capture.index as usize] == "scope" {
                        scopes.push((capture.node.start_byte(), capture.node.end_byte()));
                    } else {
                        bound(capture.node, &doc.text, &mut names);
                    }
                }
            }
        }
        scopes.sort_by(|a, b| a.0.cmp(&b.0).then(b.1.cmp(&a.1)));
        scopes.dedup();
        names.sort_by_key(|n| n.start_byte());
        names.dedup_by_key(|n| n.start_byte());
        let definitions = names
            .into_iter()
            .filter_map(|node| {
                let at = node.start_byte();
                // The innermost scope: the last to start that still holds it.
                let scope = scopes.iter().rposition(|&(from, to)| from <= at && at < to)?;
                Some((scope, node))
            })
            .collect();
        Locals { scopes, definitions }
    }

    /// The local definition the name at `node` refers to, and the scope it is
    /// visible in; `None` for a name the file does not define locally (a
    /// member, or something from elsewhere). Top-level names are not local.
    pub fn resolve(&self, doc: &Document, node: Node) -> Option<(Node<'a>, (usize, usize))> {
        let kind = node.kind();
        if matches!(kind, "field_identifier" | "property_identifier" | "type_identifier") {
            return None;
        }
        // A member after a dot is not the local of the same name.
        let before = doc.text[..node.start_byte()].trim_end();
        if before.ends_with("->") || (before.ends_with('.') && !before.ends_with("..")) {
            return None;
        }
        let name = &doc.text[node.byte_range()];
        let at = node.start_byte();
        let holding: Vec<usize> = (0..self.scopes.len())
            .rev()
            .filter(|&i| self.scopes[i].0 <= at && at < self.scopes[i].1)
            .collect();
        let defined = |index: usize| {
            self.definitions
                .iter()
                .filter(move |(scope, def)| *scope == index && &doc.text[def.byte_range()] == name)
                .map(|&(_, def)| def)
        };
        // The nearest definition before the name, in the innermost scope that
        // has one; else a later one (a hoisted name).
        for &index in &holding {
            if let Some(def) = defined(index).rfind(|def| def.start_byte() <= at) {
                return Some((def, self.scopes[index]));
            }
        }
        holding
            .iter()
            .find_map(|&index| defined(index).next().map(|def| (def, self.scopes[index])))
    }
}

/// Every name in the file, once each.
pub fn names(doc: &Document) -> HashSet<&str> {
    let mut out = HashSet::new();
    walk(doc.tree.root_node(), &mut |node| {
        if is_identifier(node, &doc.text) {
            out.insert(&doc.text[node.byte_range()]);
        }
    });
    out
}

/// The name nodes that read `name`, in order.
pub fn occurrences<'a>(doc: &'a Document, name: &str) -> Vec<Node<'a>> {
    let mut out = Vec::new();
    walk(doc.tree.root_node(), &mut |node| {
        if is_identifier(node, &doc.text) && &doc.text[node.byte_range()] == name {
            out.push(node);
        }
    });
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::structure::document::tests::parse;

    fn selected<'a>(doc: &'a Document, caret: &str, movement: Move) -> Option<&'a str> {
        let at = doc.text.find(caret).unwrap();
        select(doc, at, at, movement).map(|(a, b)| &doc.text[a..b])
    }

    #[test]
    fn expanding_grows_node_by_node() {
        let doc = parse("x.rs", "fn a() { let x = foo(bar); }\n");
        let at = doc.text.find("bar").unwrap();
        let (mut start, mut end) = (at, at);
        let mut steps = Vec::new();
        while let Some(next) = select(&doc, start, end, Move::Expand) {
            (start, end) = next;
            steps.push(&doc.text[start..end]);
        }
        assert_eq!(
            steps,
            ["bar", "(bar)", "foo(bar)", "let x = foo(bar);", "{ let x = foo(bar); }", "fn a() { let x = foo(bar); }", "fn a() { let x = foo(bar); }\n"]
        );
    }

    #[test]
    fn moves_go_to_relatives_and_enclosing_definitions() {
        let doc = parse("x.rs", "struct S;\nimpl S {\n    fn a(&self) { one(); two(); }\n}\n");
        assert_eq!(selected(&doc, "one", Move::Parent), Some("one()"));
        let call = doc.text.find("one();").unwrap();
        let (a, b) = select(&doc, call, call + 6, Move::Next).unwrap();
        assert_eq!(&doc.text[a..b], "two();");
        let (c, d) = select(&doc, a, b, Move::Previous).unwrap();
        assert_eq!(&doc.text[c..d], "one();");
        let (e, f) = select(&doc, c, d, Move::Child).unwrap();
        assert_eq!(&doc.text[e..f], "one()");
        assert!(selected(&doc, "two", Move::Function).unwrap().starts_with("fn a"));
        assert!(selected(&doc, "two", Move::Class).unwrap().starts_with("impl S"));
    }

    #[test]
    fn folds_keep_the_closing_line_and_one_range_a_line() {
        let doc = parse("x.rs", "fn a() {\n    if x {\n        y();\n    }\n}\n");
        assert_eq!(folds(&doc), [(0, 3), (1, 2)]);
        let python = parse("x.py", "def f():\n    a = 1\n    return a\n");
        assert_eq!(folds(&python), [(0, 2)]);
        let markdown = parse("x.md", "# A\na\n## B\nb\n# C\nc\n");
        assert_eq!(folds(&markdown), [(0, 3), (2, 3), (4, 5)]);
    }

    /// The definition's (line, column) for the name at the nth occurrence.
    fn local(path: &str, text: &str, name: &str, nth: usize) -> Option<(u32, u32)> {
        let doc = parse(path, text);
        let at = text.match_indices(name).nth(nth).unwrap().0;
        let node = name_at(&doc, at).unwrap();
        Locals::of(&doc).resolve(&doc, node).map(|(def, _)| doc.position(def.start_byte()))
    }

    #[test]
    fn locals_resolve_by_scope() {
        let rust = "fn f(value: u32) {\n    let other = value;\n    let value = 2;\n    value + other;\n    s.value;\n}\nfn g() { value() }\n";
        assert_eq!(local("x.rs", rust, "value", 1), Some((0, 5)));
        assert_eq!(local("x.rs", rust, "value", 3), Some((2, 8)));
        assert_eq!(local("x.rs", rust, "value", 4), None);
        assert_eq!(local("x.rs", rust, "value", 5), None);
    }

    #[test]
    fn locals_of_other_languages() {
        for (path, text, name, nth, expected) in [
            ("x.ts", "function f(alpha: number) { return alpha; }\n", "alpha", 1, (0, 11)),
            ("x.js", "const f = (alpha) => alpha;\n", "alpha", 1, (0, 11)),
            ("x.py", "def f(alpha):\n    beta = alpha\n    return beta\n", "beta", 1, (1, 4)),
            ("x.go", "package p\nfunc f(alpha int) { beta := alpha; _ = beta }\n", "beta", 1, (1, 20)),
            ("x.java", "class A { void f(int alpha) { int b = alpha; } }\n", "alpha", 1, (0, 21)),
            ("x.c", "int f(int *alpha) { return *alpha; }\n", "alpha", 1, (0, 11)),
            ("x.cs", "class A { void F(int alpha) { var b = alpha; } }\n", "alpha", 1, (0, 21)),
            ("x.rb", "def f(alpha)\n  alpha\nend\n", "alpha", 1, (0, 6)),
            ("x.swift", "func f(alpha: Int) -> Int { return alpha }\n", "alpha", 1, (0, 7)),
            ("x.kt", "fun f(alpha: Int) = alpha\n", "alpha", 1, (0, 6)),
            ("x.php", "<?php\nfunction f($alpha) { return $alpha; }\n", "alpha", 1, (1, 12)),
            ("x.lua", "function f(alpha) return alpha end\n", "alpha", 1, (0, 11)),
            ("x.sh", "f() { local alpha=1; echo $alpha; }\n", "alpha", 1, (0, 12)),
        ] {
            assert_eq!(local(path, text, name, nth), Some(expected), "{path}");
        }
    }
}
