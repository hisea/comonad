//! The line diff behind the diff view and the change marks: splitting,
//! interning and imara-diff's Myers, compiled optimized in every build (see
//! `Cargo.toml`). Keep the public functions free of generics.

use std::ops::Range;

use imara_diff::{Algorithm, Diff, InternedInput, TokenSource};

/// The line changes between two texts.
pub struct LineDiff {
    /// The changes in order: the old lines replaced and the new lines put
    /// there, both from 0.
    pub hunks: Vec<(Range<u32>, Range<u32>)>,
    /// Lines added.
    pub added: u32,
    /// Lines deleted.
    pub deleted: u32,
    /// How many lines the old text has.
    pub old_lines: u32,
    /// How many lines the new text has.
    pub new_lines: u32,
}

/// How many lines `text` has, split at each `\n`: the last may be empty.
pub fn line_count(text: &str) -> usize {
    text.bytes().filter(|&b| b == b'\n').count() + 1
}

/// The line changes between `old` and `new`, their lines split at each `\n`.
pub fn diff_lines(old: &str, new: &str) -> LineDiff {
    let input = InternedInput::new(LineTokens(old), LineTokens(new));
    let diff = Diff::compute(Algorithm::Myers, &input);
    LineDiff {
        hunks: diff.hunks().map(|h| (h.before, h.after)).collect(),
        added: diff.count_additions(),
        deleted: diff.count_removals(),
        old_lines: input.before.len() as u32,
        new_lines: input.after.len() as u32,
    }
}

struct LineTokens<'a>(&'a str);

impl<'a> TokenSource for LineTokens<'a> {
    type Token = &'a str;
    type Tokenizer = std::str::Split<'a, char>;

    fn tokenize(&self) -> Self::Tokenizer {
        self.0.split('\n')
    }

    fn estimate_tokens(&self) -> u32 {
        line_count(self.0) as u32
    }
}
