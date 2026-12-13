//! The changes between two texts, for the app's own diff view. imara-diff
//! runs here, off the UI thread: a 26,000-line file is over the size TSX
//! should loop over. The line hunks match `DiffHunk` in `nsh/base`; the word
//! runs are the changed words within paired changed lines, with UTF-16
//! columns so they map directly to `EditorDecoration.range`.

use imara_diff::{Algorithm, Diff, InternedInput, TokenSource};
use nsh_core::prelude::*;

/// A change between two texts: a range of old lines replaced by a range of
/// new lines, both from 0, the counts 0 for an insertion or a deletion.
#[derive(Clone, Copy, Debug, PartialEq, Eq, JsObject)]
pub struct DiffHunk {
    /// Its index among the changes.
    pub index: u32,
    /// The first old line it replaces.
    pub old_start: u32,
    /// How many old lines it replaces.
    pub old_lines: u32,
    /// The first new line it puts there.
    pub new_start: u32,
    /// How many new lines it puts there.
    pub new_lines: u32,
}

/// A changed word: its line on one side and UTF-16 columns, `end` exclusive.
#[derive(Clone, Copy, Debug, PartialEq, Eq, JsObject)]
pub struct WordChange {
    /// 0 for the old text, 1 for the new.
    pub side: u32,
    /// The line, from 0.
    pub line: u32,
    /// Its first UTF-16 code unit.
    pub start: u32,
    /// Its end, not included.
    pub end: u32,
}

/// What the diff gives: the line changes, counts and the words changed within
/// the changed lines that were paired.
#[derive(Clone, Debug, JsObject)]
pub struct DiffResult {
    /// The changes, in order.
    pub hunks: Vec<DiffHunk>,
    /// Lines added.
    pub added: u32,
    /// Lines deleted.
    pub deleted: u32,
    /// The words changed within changed lines (may be empty for a huge hunk).
    pub words: Vec<WordChange>,
    /// How many lines the old text has.
    pub old_lines: u32,
    /// How many lines the new text has.
    pub new_lines: u32,
    /// How long the diff took, in milliseconds.
    pub diff_ms: f64,
}

/// The native side of the diff view.
#[module]
pub struct Diffs;

#[module]
impl Diffs {
    /// The line changes between `old_text` and `new_text`, with the words
    /// changed within paired changed lines. Word runs are left out when more
    /// than `word_lines` lines were paired: a whole file rewritten has no
    /// useful word marks, and the output would be huge.
    pub fn compute(old_text: String, new_text: String, word_lines: u32) -> Later<DiffResult> {
        Later::new(async move {
            blocking(move || compute(&old_text, &new_text, word_lines as usize))
                .await
                .map_err(|e| e.to_string())
        })
    }

    /// The line changes alone, for the code view's change marks; `None`,
    /// with nothing diffed, when `new_text` is over `max_bytes` of UTF-8 or
    /// `max_lines` lines.
    pub fn within(
        old_text: String,
        new_text: String,
        max_bytes: u32,
        max_lines: u32,
    ) -> Later<Option<DiffResult>> {
        Later::new(async move {
            blocking(move || within(&old_text, &new_text, max_bytes as usize, max_lines as usize))
                .await
                .map_err(|e| e.to_string())
        })
    }
}

fn within(old: &str, new: &str, max_bytes: usize, max_lines: usize) -> Option<DiffResult> {
    if new.len() > max_bytes || new.split('\n').count() > max_lines {
        return None;
    }
    Some(compute(old, new, 0))
}

fn compute(old: &str, new: &str, word_lines: usize) -> DiffResult {
    let started = std::time::Instant::now();
    if old == new {
        return DiffResult {
            hunks: Vec::new(),
            added: 0,
            deleted: 0,
            words: Vec::new(),
            old_lines: old.split('\n').count() as u32,
            new_lines: new.split('\n').count() as u32,
            diff_ms: started.elapsed().as_secs_f64() * 1000.0,
        };
    }
    let input = InternedInput::new(LineTokens(old), LineTokens(new));
    let diff = Diff::compute(Algorithm::Myers, &input);
    let old_lines: Vec<&str> = old.split('\n').collect();
    let new_lines: Vec<&str> = new.split('\n').collect();
    let mut hunks = Vec::new();
    let mut paired = 0usize;
    for (index, h) in diff.hunks().enumerate() {
        let hunk = DiffHunk {
            index: index as u32,
            old_start: h.before.start,
            old_lines: h.before.len() as u32,
            new_start: h.after.start,
            new_lines: h.after.len() as u32,
        };
        paired += h.before.len().min(h.after.len());
        hunks.push(hunk);
    }
    let added = diff.count_additions();
    let deleted = diff.count_removals();
    let mut words = Vec::new();
    if paired <= word_lines {
        for h in &hunks {
            let count = h.old_lines.min(h.new_lines) as usize;
            for i in 0..count {
                let old_line = old_lines[h.old_start as usize + i];
                let new_line = new_lines[h.new_start as usize + i];
                word_changes(
                    old_line,
                    new_line,
                    h.old_start + i as u32,
                    h.new_start + i as u32,
                    &mut words,
                );
            }
        }
    }
    DiffResult {
        hunks,
        added,
        deleted,
        words,
        old_lines: old_lines.len() as u32,
        new_lines: new_lines.len() as u32,
        diff_ms: started.elapsed().as_secs_f64() * 1000.0,
    }
}

/// A token of a line before interning.
struct Word<'a> {
    text: &'a str,
    start: u32,
    end: u32,
}

/// Splits `line` into words, whitespace and single other characters, with
/// UTF-16 columns. A run of letters, digits or `_` is one word.
fn words(line: &str) -> Vec<Word<'_>> {
    #[derive(Clone, Copy, PartialEq)]
    enum Kind {
        Word,
        Space,
        Other,
    }
    fn kind(c: char) -> Kind {
        if c.is_alphanumeric() || c == '_' {
            Kind::Word
        } else if c.is_whitespace() {
            Kind::Space
        } else {
            Kind::Other
        }
    }
    let mut out = Vec::new();
    let mut column = 0u32;
    let mut start_byte = 0usize;
    let mut start_column = 0u32;
    let mut run: Option<Kind> = None;
    for (at, c) in line.char_indices() {
        let k = kind(c);
        if let Some(current) = run {
            if k != current || k == Kind::Other {
                out.push(Word {
                    text: &line[start_byte..at],
                    start: start_column,
                    end: column,
                });
                start_byte = at;
                start_column = column;
            }
        }
        if run != Some(k) {
            start_byte = at;
            start_column = column;
            run = Some(k);
        }
        column += c.len_utf16() as u32;
        if k == Kind::Other {
            out.push(Word {
                text: &line[start_byte..at + c.len_utf8()],
                start: start_column,
                end: column,
            });
            start_byte = at + c.len_utf8();
            start_column = column;
            run = None;
        }
    }
    if let Some(k) = run {
        out.push(Word {
            text: &line[start_byte..],
            start: start_column,
            end: column,
        });
        let _ = k;
    }
    out
}

fn word_changes(
    old_line: &str,
    new_line: &str,
    old_index: u32,
    new_index: u32,
    out: &mut Vec<WordChange>,
) {
    if old_line == new_line {
        return;
    }
    let before = words(old_line);
    let after = words(new_line);
    let before_text: Vec<&str> = before.iter().map(|w| w.text).collect();
    let after_text: Vec<&str> = after.iter().map(|w| w.text).collect();
    let input = InternedInput::new(SliceTokens(&before_text), SliceTokens(&after_text));
    let diff = Diff::compute(Algorithm::Myers, &input);
    for h in diff.hunks() {
        if let Some(range) = token_range(&before, h.before.start, h.before.end) {
            out.push(WordChange {
                side: 0,
                line: old_index,
                start: range.0,
                end: range.1,
            });
        }
        if let Some(range) = token_range(&after, h.after.start, h.after.end) {
            out.push(WordChange {
                side: 1,
                line: new_index,
                start: range.0,
                end: range.1,
            });
        }
    }
}

/// The UTF-16 columns of tokens `from..to` in `list`, or `None` when empty.
fn token_range(list: &[Word<'_>], from: u32, to: u32) -> Option<(u32, u32)> {
    if from >= to {
        return None;
    }
    let first = &list[from as usize];
    let last = &list[to as usize - 1];
    Some((first.start, last.end))
}

struct LineTokens<'a>(&'a str);

impl<'a> TokenSource for LineTokens<'a> {
    type Token = &'a str;
    type Tokenizer = std::str::Split<'a, char>;

    fn tokenize(&self) -> Self::Tokenizer {
        self.0.split('\n')
    }

    fn estimate_tokens(&self) -> u32 {
        self.0.bytes().filter(|&b| b == b'\n').count() as u32 + 1
    }
}

struct SliceTokens<'a>(&'a [&'a str]);

impl<'a> TokenSource for SliceTokens<'a> {
    type Token = &'a str;
    type Tokenizer = std::iter::Copied<std::slice::Iter<'a, &'a str>>;

    fn tokenize(&self) -> Self::Tokenizer {
        self.0.iter().copied()
    }

    fn estimate_tokens(&self) -> u32 {
        self.0.len() as u32
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text(lines: &[&str]) -> String {
        lines.join("\n") + "\n"
    }

    #[test]
    fn hunks_are_the_line_changes() {
        let result = compute(&text(&["a", "b", "c"]), &text(&["a", "B", "c"]), 1000);
        assert_eq!(result.hunks.len(), 1);
        assert_eq!(result.hunks[0].old_start, 1);
        assert_eq!(result.hunks[0].old_lines, 1);
        assert_eq!(result.hunks[0].new_start, 1);
        assert_eq!(result.hunks[0].new_lines, 1);
        assert_eq!((result.added, result.deleted), (1, 1));
    }

    #[test]
    fn insertions_and_deletions_have_an_empty_side() {
        let added = compute(&text(&["a"]), &text(&["x", "a", "z"]), 1000);
        assert_eq!((added.added, added.deleted), (2, 0));
        assert_eq!(added.hunks.len(), 2);
        let deleted = compute(&text(&["a", "b", "c"]), &text(&["a", "c"]), 1000);
        assert_eq!((deleted.added, deleted.deleted), (0, 1));
    }

    #[test]
    fn words_are_runs_with_utf16_columns() {
        let result = compute(
            &text(&["let name = \"world\";"]),
            &text(&["let name = \"reader\";"]),
            1000,
        );
        let old: Vec<_> = result.words.iter().filter(|w| w.side == 0).collect();
        let new: Vec<_> = result.words.iter().filter(|w| w.side == 1).collect();
        assert!(!old.is_empty());
        assert!(!new.is_empty());
        assert!(old.iter().all(|w| w.line == 0 && w.start < w.end));
        // A non-ASCII line still counts UTF-16 code units, not bytes.
        let unicode = compute("let x = \"é\";\n", "let x = \"à\";\n", 1000);
        assert!(unicode.words.iter().all(|w| w.start < w.end));
    }

    #[test]
    fn a_huge_hunk_leaves_words_out() {
        let result = compute(&text(&["old"]), &text(&["new"]), 0);
        assert_eq!(result.hunks.len(), 1);
        assert!(result.words.is_empty());
    }

    #[test]
    fn a_text_over_a_limit_is_not_diffed() {
        // Two characters, seven bytes, two lines.
        let text = "漢漢\n";
        assert!(within("a\n", text, 6, 10).is_none());
        assert!(within("a\n", text, 7, 1).is_none());
        assert_eq!(within("a\n", text, 7, 2).map(|r| r.hunks.len()), Some(1));
    }

    #[test]
    fn equal_texts_have_no_changes() {
        let result = compute("a\nb\n", "a\nb\n", 1000);
        assert!(result.hunks.is_empty());
        assert_eq!((result.added, result.deleted), (0, 0));
    }

    #[test]
    #[ignore]
    fn bench_26k() {
        let sample = "fn main() {\n    let value = 42; // a line\n}\n\n";
        let old = sample.repeat(5_200);
        // Scattered changes, one every 400 lines, the line breaks kept whole.
        let new: String = old
            .split_inclusive('\n')
            .enumerate()
            .map(|(i, line)| {
                if i % 400 == 1 {
                    line.replace("42", "43")
                } else {
                    line.to_owned()
                }
            })
            .collect();
        let _alone = crate::testing::alone();
        let (took, result) = crate::testing::median_of(5, || compute(&old, &new, 10_000));
        println!(
            "diff 26k lines: {} hunks, {} words",
            result.hunks.len(),
            result.words.len()
        );
        assert!(!result.hunks.is_empty());
        crate::testing::expect_within_budget("diff of 26,000 lines", took, std::time::Duration::from_secs(2));
    }
}
