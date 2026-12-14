//! Re-anchoring annotations in a file as it is now, for the code, diff and
//! Markdown views. This follows the MCP server's algorithm (`mcp/anchor.rs`)
//! but searches the UTF-8 text, where the standard library's string search is
//! fast even in an unoptimized build. A large file with many annotations is
//! otherwise a long loop of string searches on TSX.

use nsh_core::prelude::*;

/// How many characters of context an annotation keeps on each side of its quote.
const CONTEXT_LENGTH: usize = 32;
/// The fewest characters of context that place an insertion at a position.
const MIN_POINT_CONTEXT: usize = 8;

/// An annotation whose place is looked for. Only the fields anchoring reads
/// are taken: the view keeps the rest of its annotation.
#[derive(Clone, Debug, JsObject)]
pub struct AnchorInput {
    /// Where it was last found: line, from 0.
    pub start_line: u32,
    /// Where it was last found: column in UTF-16 units, from 0.
    pub start_column: u32,
    /// The text it quotes (empty for an insertion).
    pub quote: String,
    /// Up to 32 characters before the quote.
    pub before: String,
    /// Up to 32 characters after the quote.
    pub after: String,
    /// A comment on code a change removed: its quote is not in the file.
    pub removed: bool,
}

/// Where an annotation is now, or that its quote is gone.
#[derive(Clone, Debug, JsObject)]
pub struct AnchorResult {
    /// Its quote no longer occurs (then the other fields are its old place).
    pub stale: bool,
    pub start_line: u32,
    pub start_column: u32,
    pub end_line: u32,
    pub end_column: u32,
    /// The context in the text at its new place.
    pub before: String,
    pub after: String,
}

/// Annotation anchoring, for the views.
#[module]
pub struct Anchors;

#[module]
impl Anchors {
    /// Finds each annotation of `inputs` in `text`, in order.
    pub fn anchor_all(inputs: Vec<AnchorInput>, text: String) -> Later<Vec<AnchorResult>> {
        Later::new(async move {
            blocking(move || {
                if inputs.len() < 16 {
                    let mut finder = Finder::new(&text);
                    return inputs.iter().map(|input| finder.anchor(input)).collect();
                }
                // Each annotation is searched independently: a large file with
                // many annotations uses the machine's cores.
                let threads = std::thread::available_parallelism()
                    .map(|n| n.get())
                    .unwrap_or(1)
                    .min(8)
                    .min(inputs.len());
                let chunk = inputs.len().div_ceil(threads.max(1));
                let mut results = Vec::with_capacity(inputs.len());
                std::thread::scope(|scope| {
                    let handles: Vec<_> = inputs
                        .chunks(chunk)
                        .map(|slice| {
                            let text = &text;
                            scope.spawn(move || {
                                let mut finder = Finder::new(text);
                                slice
                                    .iter()
                                    .map(|input| finder.anchor(input))
                                    .collect::<Vec<_>>()
                            })
                        })
                        .collect();
                    for handle in handles {
                        if let Ok(mut found) = handle.join() {
                            results.append(&mut found);
                        }
                    }
                });
                results
            })
            .await
            .map_err(|e| e.to_string())
        })
    }
}

struct Finder<'a> {
    text: &'a str,
    line_starts: Vec<usize>,
}

impl<'a> Finder<'a> {
    fn new(text: &'a str) -> Self {
        let mut line_starts = vec![0];
        line_starts.extend(text.match_indices('\n').map(|(at, _)| at + 1));
        Finder { text, line_starts }
    }

    fn anchor(&mut self, input: &AnchorInput) -> AnchorResult {
        let span = if input.removed { 0 } else { input.quote.len() };
        let from = if span == 0 {
            self.best_point(input)
        } else {
            self.best_occurrence(input)
        };
        match from {
            Some(from) => {
                let to = from + span;
                let (start_line, start_column) = self.position(from);
                let (end_line, end_column) = self.position(to);
                AnchorResult {
                    stale: false,
                    start_line: start_line as u32,
                    start_column: start_column as u32,
                    end_line: end_line as u32,
                    end_column: end_column as u32,
                    before: context_before(self.text, from, CONTEXT_LENGTH).to_owned(),
                    after: context_after(self.text, to, CONTEXT_LENGTH).to_owned(),
                }
            }
            None => AnchorResult {
                stale: true,
                start_line: input.start_line,
                start_column: input.start_column,
                end_line: input.start_line,
                end_column: input.start_column,
                before: String::new(),
                after: String::new(),
            },
        }
    }

    fn position(&self, offset: usize) -> (usize, usize) {
        let line = self
            .line_starts
            .partition_point(|&start| start <= offset)
            .saturating_sub(1);
        let start = self.line_starts[line];
        let column = self.text[start..offset].encode_utf16().count();
        (line, column)
    }

    /// The offset of `line` and `column` (UTF-16 units), clamped to the text.
    fn offset(&self, line: u32, column: u32) -> usize {
        let Some(&start) = self.line_starts.get(line as usize) else {
            return self.text.len();
        };
        let end = self
            .line_starts
            .get(line as usize + 1)
            .map_or(self.text.len(), |&next| next - 1);
        let mut units = 0;
        for (at, c) in self.text[start..end].char_indices() {
            units += c.len_utf16() as u32;
            if units > column {
                return start + at;
            }
        }
        end
    }

    fn best_occurrence(&mut self, input: &AnchorInput) -> Option<usize> {
        let offsets: Vec<usize> = self
            .text
            .match_indices(input.quote.as_str())
            .map(|(at, _)| at)
            .collect();
        self.pick(input, &offsets)
    }

    fn best_point(&mut self, input: &AnchorInput) -> Option<usize> {
        // No context at all: its old place, without listing every offset of the text.
        if input.before.is_empty() && input.after.is_empty() {
            return Some(self.offset(input.start_line, input.start_column));
        }
        // Context is counted in characters, not UTF-8 bytes: shortening it must
        // stay on character boundaries for non-ASCII text.
        let before: Vec<char> = input.before.chars().collect();
        let after: Vec<char> = input.after.chars().collect();
        let mut b = before.len();
        let mut f = after.len();
        let min = MIN_POINT_CONTEXT.min(b + f);
        while b + f >= min {
            let left: String = before[before.len() - b..].iter().collect();
            let right: String = after[..f].iter().collect();
            let left_len = left.len();
            let needle = format!("{left}{right}");
            let offsets: Vec<usize> = self
                .text
                .match_indices(&needle)
                .map(|(at, _)| at + left_len)
                .collect();
            if !offsets.is_empty() {
                return self.pick(input, &offsets);
            }
            if b >= f {
                b -= 1;
            } else {
                f -= 1;
            }
        }
        None
    }

    fn pick(&self, input: &AnchorInput, offsets: &[usize]) -> Option<usize> {
        let span = if input.removed { 0 } else { input.quote.len() };
        let mut best = None;
        let mut best_score = -1isize;
        let mut best_distance = (0usize, 0usize);
        for &offset in offsets {
            let end = offset + span;
            let left =
                &self.text[context_start(self.text, offset, input.before.chars().count())..offset];
            let right = &self.text[end..context_end(self.text, end, input.after.chars().count())];
            let score =
                (common_suffix(left, &input.before) + common_prefix(right, &input.after)) as isize;
            let (line, column) = self.position(offset);
            let distance = (
                line.abs_diff(input.start_line as usize),
                column.abs_diff(input.start_column as usize),
            );
            if score > best_score || (score == best_score && distance < best_distance) {
                best = Some(offset);
                best_score = score;
                best_distance = distance;
            }
        }
        best
    }
}

fn context_start(text: &str, offset: usize, chars: usize) -> usize {
    if chars == 0 {
        return offset;
    }
    text[..offset]
        .char_indices()
        .rev()
        .nth(chars - 1)
        .map(|(at, _)| at)
        .unwrap_or(0)
}

fn context_end(text: &str, offset: usize, chars: usize) -> usize {
    text[offset..]
        .char_indices()
        .nth(chars)
        .map(|(at, _)| offset + at)
        .unwrap_or(text.len())
}

fn context_before(text: &str, offset: usize, chars: usize) -> &str {
    let start = context_start(text, offset, chars);
    &text[start..offset]
}

fn context_after(text: &str, offset: usize, chars: usize) -> &str {
    &text[offset..context_end(text, offset, chars)]
}

fn common_suffix(a: &str, b: &str) -> usize {
    a.chars()
        .rev()
        .zip(b.chars().rev())
        .take_while(|(x, y)| x == y)
        .count()
}

fn common_prefix(a: &str, b: &str) -> usize {
    a.chars().zip(b.chars()).take_while(|(x, y)| x == y).count()
}
