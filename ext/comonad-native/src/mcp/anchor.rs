//! The annotation model as the server reads it, and anchoring: finding an
//! annotation's place again in the file as it is now. A port of
//! `src/annotations/model.ts` and `src/annotations/anchor.ts`; offsets and columns
//! count UTF-16 code units, as the app counts them.

use super::json::Json;

/// How many characters of context an annotation keeps on each side of its quote.
pub const CONTEXT_LENGTH: usize = 32;
/// The fewest characters of context that place an insertion at a position.
const MIN_POINT_CONTEXT: usize = 8;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct Position {
    pub line: usize,
    pub column: usize,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Range {
    pub start: Position,
    pub end: Position,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Comment,
    Deletion,
    Insertion,
}

/// An annotation of the store (see `src/annotations/model.ts`).
#[derive(Clone, Debug)]
pub struct Annotation {
    pub id: String,
    pub path: String,
    pub kind: Kind,
    pub range: Range,
    pub quote: Vec<u16>,
    pub before: Vec<u16>,
    pub after: Vec<u16>,
    pub created_at: String,
    /// "pending", "sent" or "resolved".
    pub status: String,
    /// A comment's text, or an insertion's.
    pub text: Vec<u16>,
    pub note: Option<Vec<u16>>,
    /// The agent's reply, set when it marked the annotation handled.
    pub reply: Option<String>,
    /// A comment on code a change removed: `quote` is the removed text, not in
    /// the file, and `range` the empty place where it was.
    pub removed: bool,
    /// What a comment asks for: "question" or "change"; none for a plain one.
    pub intent: Option<String>,
    /// Made in the app's diff view: what the changes were measured against.
    pub base: Option<String>,
    /// Made while browsing a branch read-only: the branch and commit it showed.
    pub branch: Option<String>,
    pub commit: Option<String>,
}

pub const STATUSES: [&str; 3] = ["pending", "sent", "resolved"];

impl Annotation {
    /// Reads an annotation of the store; says what is wrong when it is not one,
    /// as `annotationProblem` in `src/annotations/store.ts` does.
    pub fn from_json(a: &Json) -> Result<Annotation, String> {
        if !a.is_object() {
            return Err("not an object".into());
        }
        let units = |key: &str| a.get(key).and_then(Json::as_units).map(<[u16]>::to_vec).ok_or(format!("no {key}"));
        let id = String::from_utf16_lossy(&units("id")?);
        let path = String::from_utf16_lossy(&units("path")?);
        let quote = units("quote")?;
        let before = units("before")?;
        let after = units("after")?;
        let created_at = String::from_utf16_lossy(&units("createdAt")?);
        let range = a.get("range").and_then(range_from_json).ok_or("no range")?;
        let status = a.get("status").and_then(Json::as_string).unwrap_or_default();
        if !STATUSES.contains(&status.as_str()) {
            return Err(format!("unknown status {}", a.get("status").map(Json::compact).unwrap_or("undefined".into())));
        }
        let note = match a.get("note") {
            None => None,
            Some(Json::Str(s)) => Some(s.clone()),
            Some(_) => return Err("a note that is not text".into()),
        };
        let reply = match a.get("reply") {
            None => None,
            Some(Json::Str(s)) => Some(String::from_utf16_lossy(s)),
            Some(_) => return Err("a reply that is not text".into()),
        };
        let text_field = |key: &str| match a.get(key) {
            None => Ok(None),
            Some(Json::Str(s)) => Ok(Some(String::from_utf16_lossy(s))),
            Some(_) => Err(format!("a {key} that is not text")),
        };
        let base = text_field("base")?;
        let intent = text_field("intent")?;
        if !matches!(intent.as_deref(), None | Some("question") | Some("change")) {
            return Err("an unknown intent".into());
        }
        let branch = text_field("branch")?;
        let commit = text_field("commit")?;
        let text = a.get("text").and_then(Json::as_units).map(<[u16]>::to_vec);
        let (kind, text) = match a.get("kind").and_then(Json::as_string).as_deref() {
            Some("comment") => {
                if !matches!(a.get("removed"), None | Some(Json::Bool(true))) {
                    return Err("a removed mark that is not true".into());
                }
                (Kind::Comment, text.ok_or("a comment without text")?)
            }
            Some("deletion") => (Kind::Deletion, Vec::new()),
            Some("insertion") => (Kind::Insertion, text.ok_or("an insertion without text")?),
            _ => {
                return Err(format!("unknown kind {}", a.get("kind").map(Json::compact).unwrap_or("undefined".into())));
            }
        };
        let removed = kind == Kind::Comment && a.get("removed").is_some();
        Ok(Annotation {
            id,
            path,
            kind,
            range,
            quote,
            before,
            after,
            created_at,
            status,
            text,
            note,
            reply,
            removed,
            intent,
            base,
            branch,
            commit,
        })
    }
}

fn range_from_json(v: &Json) -> Option<Range> {
    let pos = |p: &Json| -> Option<Position> {
        let line = p.get("line")?.as_i64()?;
        let column = p.get("column")?.as_i64()?;
        Some(Position { line: line.max(0) as usize, column: column.max(0) as usize })
    };
    Some(Range { start: pos(v.get("start")?)?, end: pos(v.get("end")?)? })
}

/// The offset of the start of each line of `text`.
pub fn line_starts(text: &[u16]) -> Vec<usize> {
    let mut starts = vec![0];
    starts.extend(text.iter().enumerate().filter(|&(_, &c)| c == b'\n' as u16).map(|(i, _)| i + 1));
    starts
}

/// The position of `offset` in a text whose line starts are `starts`.
pub fn position_at(starts: &[usize], offset: usize) -> Position {
    let line = starts.partition_point(|&s| s <= offset).saturating_sub(1);
    Position { line, column: offset - starts[line] }
}

/// The offsets in `text` where `needle` occurs, from `0` on, as repeated `indexOf` calls give them.
fn occurrences(text: &[u16], needle: &[u16]) -> Vec<usize> {
    if needle.is_empty() {
        return (0..=text.len()).collect();
    }
    if needle.len() > text.len() {
        return Vec::new();
    }
    let first = needle[0];
    (0..=text.len() - needle.len())
        .filter(|&i| text[i] == first && &text[i..i + needle.len()] == needle)
        .collect()
}

/// Where `a` is in `text` now: its range, or `None` when it is stale (its quote is gone).
pub fn anchor(a: &Annotation, text: &[u16], starts: &[usize]) -> Option<Range> {
    anchored(a, text, starts).map(|found| found.range)
}

/// `a` with its range and context taken from `text`, or `None` when it is stale.
pub fn anchored(a: &Annotation, text: &[u16], starts: &[usize]) -> Option<Annotation> {
    let span = quote_span(a);
    let from = if span == 0 { best_point(a, text, starts) } else { best_occurrence(a, text, starts) }?;
    let to = from + span;
    Some(Annotation {
        range: Range { start: position_at(starts, from), end: position_at(starts, to) },
        before: text[from.saturating_sub(CONTEXT_LENGTH)..from].to_vec(),
        after: text[to..(to + CONTEXT_LENGTH).min(text.len())].to_vec(),
        ..a.clone()
    })
}

/// How much of the file an annotation covers: its quote, or nothing for a comment on removed code.
fn quote_span(a: &Annotation) -> usize {
    if a.removed { 0 } else { a.quote.len() }
}

fn best_occurrence(a: &Annotation, text: &[u16], starts: &[usize]) -> Option<usize> {
    pick(a, text, starts, &occurrences(text, &a.quote))
}

fn best_point(a: &Annotation, text: &[u16], starts: &[usize]) -> Option<usize> {
    // No context at all: it was made in an empty text, and only an empty text is still that one.
    if a.before.is_empty() && a.after.is_empty() {
        return text.is_empty().then_some(0);
    }
    let mut b = a.before.len();
    let mut f = a.after.len();
    let min = MIN_POINT_CONTEXT.min(b + f);
    while b + f >= min {
        let mut needle = a.before[a.before.len() - b..].to_vec();
        needle.extend_from_slice(&a.after[..f]);
        let offsets: Vec<usize> = occurrences(text, &needle).into_iter().map(|i| i + b).collect();
        if !offsets.is_empty() {
            return pick(a, text, starts, &offsets);
        }
        if b + f == 0 {
            break;
        }
        if b >= f {
            b -= 1;
        } else {
            f -= 1;
        }
    }
    None
}

fn pick(a: &Annotation, text: &[u16], starts: &[usize], offsets: &[usize]) -> Option<usize> {
    let mut best = None;
    let mut best_score: isize = -1;
    let mut best_distance = Position { line: 0, column: 0 };
    for &offset in offsets {
        let end = offset + quote_span(a);
        let left = &text[offset.saturating_sub(a.before.len())..offset];
        let right = &text[end.min(text.len())..(end + a.after.len()).min(text.len())];
        let score = (common_suffix(left, &a.before) + common_prefix(right, &a.after)) as isize;
        let pos = position_at(starts, offset);
        let distance = Position {
            line: pos.line.abs_diff(a.range.start.line),
            column: pos.column.abs_diff(a.range.start.column),
        };
        if score > best_score || (score == best_score && distance < best_distance) {
            best = Some(offset);
            best_score = score;
            best_distance = distance;
        }
    }
    best
}

fn common_suffix(a: &[u16], b: &[u16]) -> usize {
    a.iter().rev().zip(b.iter().rev()).take_while(|(x, y)| x == y).count()
}

fn common_prefix(a: &[u16], b: &[u16]) -> usize {
    a.iter().zip(b.iter()).take_while(|(x, y)| x == y).count()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mcp::json::parse;

    fn u(s: &str) -> Vec<u16> {
        s.encode_utf16().collect()
    }

    fn comment(quote: &str, before: &str, after: &str, line: usize) -> Annotation {
        let json = Json::obj(vec![
            ("kind", Json::str("comment")),
            ("text", Json::str("note")),
            ("id", Json::str("x")),
            ("path", Json::str("a.rs")),
            ("range", parse(&format!(r#"{{"start":{{"line":{line},"column":0}},"end":{{"line":{line},"column":1}}}}"#)).unwrap()),
            ("quote", Json::str(quote)),
            ("before", Json::str(before)),
            ("after", Json::str(after)),
            ("createdAt", Json::str("2026-01-01T00:00:00.000Z")),
            ("status", Json::str("pending")),
        ]);
        Annotation::from_json(&json).unwrap()
    }

    #[test]
    fn one_made_in_an_empty_text_is_stale_once_there_is_text() {
        let a = comment("", "", "", 0);
        let empty = u("");
        let r = anchor(&a, &empty, &line_starts(&empty)).unwrap();
        assert_eq!(r.start, Position { line: 0, column: 0 });
        let written = u("something else\n");
        assert!(anchor(&a, &written, &line_starts(&written)).is_none());
    }

    #[test]
    fn follows_its_text_and_is_stale_when_it_is_gone() {
        let a = comment("b", "a\n", "\nc\n", 1);
        let text = u("new\na\nb\nc\n");
        let r = anchor(&a, &text, &line_starts(&text)).unwrap();
        assert_eq!(r.start, Position { line: 2, column: 0 });
        let gone = u("a\nc\n");
        assert!(anchor(&a, &gone, &line_starts(&gone)).is_none());
    }

    #[test]
    fn picks_the_occurrence_whose_context_fits() {
        let a = comment("x", "two\n", "\n", 3);
        let text = u("x\none\nx\ntwo\nx\n");
        assert_eq!(anchor(&a, &text, &line_starts(&text)).unwrap().start.line, 4);
    }

    #[test]
    fn counts_columns_in_utf16_units() {
        let a = comment("b", "😀", "", 0);
        let text = u("😀b");
        assert_eq!(anchor(&a, &text, &line_starts(&text)).unwrap().start, Position { line: 0, column: 2 });
    }

    #[test]
    fn places_an_insertion_by_its_context() {
        let mut a = comment("", "fn main() {\n", "    body\n", 1);
        a.kind = Kind::Insertion;
        let text = u("// head\nfn main() {\n    body\n}\n");
        assert_eq!(anchor(&a, &text, &line_starts(&text)).unwrap().start, Position { line: 2, column: 0 });
    }

    #[test]
    fn places_a_comment_on_removed_code_by_its_context() {
        let mut a = comment("    old();\n", "fn main() {\n", "    body\n", 1);
        a.removed = true;
        // The removed text is not in the file: the comment is found at the place where it was.
        let text = u("// head\nfn main() {\n    body\n}\n");
        let found = anchored(&a, &text, &line_starts(&text)).unwrap();
        assert_eq!(found.range.start, Position { line: 2, column: 0 });
        assert_eq!(found.range.end, found.range.start);
        assert_eq!(found.quote, u("    old();\n"));
        // It is stale when the place is gone.
        let gone = u("other\n");
        assert!(anchor(&a, &gone, &line_starts(&gone)).is_none());
    }

    #[test]
    fn reads_the_removed_mark_and_the_base() {
        let mut json = parse(r#"{"kind":"comment","text":"t","removed":true,"base":"main","id":"x","path":"a","range":{"start":{"line":0,"column":0},"end":{"line":0,"column":0}},"quote":"q","before":"","after":"","createdAt":"","status":"pending"}"#).unwrap();
        let a = Annotation::from_json(&json).unwrap();
        assert!(a.removed);
        assert_eq!(a.base.as_deref(), Some("main"));
        json.set("removed", Json::Bool(false));
        assert!(Annotation::from_json(&json).is_err());
    }
}
