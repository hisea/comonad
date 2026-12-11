//! The lines a file changed between two reads of it, for the code view's
//! changed-line marks after a reload. imara-diff runs here, off the engine
//! thread; a very large edit gives up on the whole changed middle, as the
//! code view only needs to mark it.

use imara_diff::{Algorithm, Diff, InternedInput};
use nsh_core::prelude::*;

/// A range of changed lines in the new text: `from` to `to`, not included.
/// An empty range marks lines deleted before line `from`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, JsObject)]
pub struct LineChange {
    pub from: u32,
    pub to: u32,
}

/// Past this many inserted and deleted lines (the caller's `max`), the diff
/// gives up and marks the whole changed middle.
#[module]
pub struct ChangedLines;

#[module]
impl ChangedLines {
    /// The lines of `new_text` that differ from `old_text`, as ranges in
    /// order, at most `max_edits` inserted and deleted lines.
    pub fn between(old_text: String, new_text: String, max_edits: u32) -> Later<Vec<LineChange>> {
        Later::new(async move {
            blocking(move || changed(&old_text, &new_text, max_edits as usize))
                .await
                .map_err(|e| e.to_string())
        })
    }
}

fn changed(old: &str, new: &str, max: usize) -> Vec<LineChange> {
    if old == new {
        return Vec::new();
    }
    // The common first and last lines are set aside: the diff gives up by
    // marking the part between them whole.
    let a: Vec<&str> = old.split('\n').collect();
    let b: Vec<&str> = new.split('\n').collect();
    let mut start = 0;
    while start < a.len() && start < b.len() && a[start] == b[start] {
        start += 1;
    }
    let mut end_b = b.len();
    let mut end_a = a.len();
    while end_a > start && end_b > start && a[end_a - 1] == b[end_b - 1] {
        end_a -= 1;
        end_b -= 1;
    }

    let input = InternedInput::new(old, new);
    let diff = Diff::compute(Algorithm::Myers, &input);
    let edits = diff.count_additions() as usize + diff.count_removals() as usize;
    if edits > max {
        return vec![LineChange {
            from: start as u32,
            to: end_b as u32,
        }];
    }
    let mut ranges = Vec::new();
    for hunk in diff.hunks() {
        if hunk.after.is_empty() {
            ranges.push(LineChange {
                from: hunk.after.start,
                to: hunk.after.start,
            });
        } else {
            ranges.push(LineChange {
                from: hunk.after.start,
                to: hunk.after.end,
            });
        }
    }
    ranges
}

#[cfg(test)]
mod tests {
    use super::changed;

    fn text(lines: &[&str]) -> String {
        lines.join("\n") + "\n"
    }

    #[test]
    fn marks_a_changed_line_and_an_insertion() {
        assert_eq!(
            changed(&text(&["a", "b", "c"]), &text(&["a", "B", "c"]), 2000),
            vec![super::LineChange { from: 1, to: 2 }]
        );
        assert_eq!(
            changed(&text(&["a", "b"]), &text(&["x", "y", "a", "b", "z"]), 2000),
            vec![
                super::LineChange { from: 0, to: 2 },
                super::LineChange { from: 4, to: 5 },
            ]
        );
    }

    #[test]
    fn marks_a_deletion_with_an_empty_range() {
        assert_eq!(
            changed(&text(&["a", "b", "c", "d"]), &text(&["a", "d"]), 2000),
            vec![super::LineChange { from: 1, to: 1 }]
        );
    }
}
