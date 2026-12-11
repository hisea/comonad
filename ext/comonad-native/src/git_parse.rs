//! Parsing git's NUL-separated output for the file tree, Quick Open, the
//! Changes panel and the annotations' diff view. A large repository has tens
//! of thousands of paths and thousands of changes, so the loops run here, off
//! the engine thread.

use nsh_core::prelude::*;

/// A changed file, as `src/diff/changes.ts` describes it.
#[derive(Clone, Debug, JsObject)]
pub struct Change {
    /// Its path in the open folder, "/" separated.
    pub path: String,
    /// `added`, `untracked`, `modified`, `deleted` or `renamed`.
    pub kind: String,
    /// A renamed file's old path; empty when it has none.
    pub from: String,
}

/// Git's output, parsed.
#[module]
pub struct GitParse;

#[module]
impl GitParse {
    /// Parses `git status --porcelain=v2 -z` output into changes against
    /// HEAD, relative to `prefix` (the open folder in the repository).
    pub fn status(out: String, prefix: String) -> Later<Vec<Change>> {
        Later::new(async move { Ok::<_, String>(parse_status(&out, &prefix)) })
    }

    /// Parses `git diff --name-status -z` (with `-M`) output.
    pub fn name_status(out: String, prefix: String) -> Later<Vec<Change>> {
        Later::new(async move { Ok::<_, String>(parse_name_status(&out, &prefix)) })
    }

    /// Parses `git ls-files -z` output, as untracked files.
    pub fn untracked(out: String, prefix: String) -> Later<Vec<Change>> {
        Later::new(async move { Ok::<_, String>(parse_untracked(&out, &prefix)) })
    }

    /// The paths in `git ls-files -z` output, with "/" separators, in order.
    pub fn ls_files(out: String) -> Later<Vec<String>> {
        Later::new(async move { Ok::<_, String>(parse_ls_files(&out)) })
    }
}

fn in_folder(prefix: &str, repo_path: &str) -> String {
    if let Some(rest) = repo_path.strip_prefix(prefix) {
        return rest.to_owned();
    }
    let from: Vec<&str> = prefix.split('/').filter(|s| !s.is_empty()).collect();
    let to: Vec<&str> = repo_path.split('/').collect();
    let mut common = 0;
    while common < from.len() && common < to.len().saturating_sub(1) && from[common] == to[common] {
        common += 1;
    }
    let mut out: Vec<&str> = from[common..].iter().map(|_| "..").collect();
    out.extend_from_slice(&to[common..]);
    out.join("/")
}

/// The first `n` space-separated fields, then the rest (the path, which may hold spaces).
fn fields(record: &str, n: usize) -> Option<Vec<&str>> {
    let mut out = Vec::with_capacity(n + 1);
    let mut at = 0;
    for _ in 0..n {
        let space = record[at..].find(' ')? + at;
        out.push(&record[at..space]);
        at = space + 1;
    }
    out.push(&record[at..]);
    Some(out)
}

fn change(path: String, kind: &str, from: Option<String>) -> Change {
    Change {
        path,
        kind: kind.to_owned(),
        from: from.unwrap_or_default(),
    }
}

fn parse_status(out: &str, prefix: &str) -> Vec<Change> {
    let records: Vec<&str> = out.split('\0').collect();
    let mut changes = Vec::new();
    let mut i = 0;
    while i < records.len() {
        let r = records[i];
        i += 1;
        if r.is_empty() {
            continue;
        }
        let kind = r.as_bytes()[0];
        match kind {
            b'?' => changes.push(change(in_folder(prefix, &r[2..]), "untracked", None)),
            b'1' => {
                let Some(f) = fields(r, 8) else { continue };
                let bytes = f[1].as_bytes();
                let (x, y) = (bytes[0] as char, bytes[1] as char);
                let p = in_folder(prefix, f[8]);
                if x == 'A' {
                    if y != 'D' {
                        changes.push(change(p, "added", None));
                    }
                } else if y == 'D' || (x == 'D' && y == '.') {
                    changes.push(change(p, "deleted", None));
                } else {
                    changes.push(change(p, "modified", None));
                }
            }
            b'2' => {
                let Some(f) = fields(r, 9) else { continue };
                let orig = records.get(i).copied();
                i += 1;
                let Some(orig) = orig else { continue };
                let bytes = f[1].as_bytes();
                let (x, y) = (bytes[0] as char, bytes[1] as char);
                let p = in_folder(prefix, f[9]);
                let from = in_folder(prefix, orig);
                if y == 'D' {
                    if x == 'R' {
                        changes.push(change(from, "deleted", None));
                    }
                } else if x == 'C' {
                    changes.push(change(p, "added", None));
                } else {
                    changes.push(change(p, "renamed", Some(from)));
                }
            }
            b'u' => {
                if let Some(f) = fields(r, 10) {
                    changes.push(change(in_folder(prefix, f[10]), "modified", None));
                }
            }
            _ => {}
        }
    }
    sort_changes(recreated(changes))
}

pub(crate) fn parse_name_status(out: &str, prefix: &str) -> Vec<Change> {
    let parts: Vec<&str> = out.split('\0').collect();
    let mut changes = Vec::new();
    let mut i = 0;
    while i < parts.len() {
        let status = parts[i];
        i += 1;
        if status.is_empty() {
            continue;
        }
        let letter = status.as_bytes()[0];
        if letter == b'R' || letter == b'C' {
            let Some(from) = parts.get(i).copied() else {
                break;
            };
            let Some(to) = parts.get(i + 1).copied() else {
                break;
            };
            i += 2;
            if letter == b'R' {
                changes.push(change(
                    in_folder(prefix, to),
                    "renamed",
                    Some(in_folder(prefix, from)),
                ));
            } else {
                changes.push(change(in_folder(prefix, to), "added", None));
            }
            continue;
        }
        let Some(p) = parts.get(i).copied() else {
            break;
        };
        i += 1;
        let kind = match letter {
            b'A' => "added",
            b'D' => "deleted",
            _ => "modified",
        };
        changes.push(change(in_folder(prefix, p), kind, None));
    }
    sort_changes(changes)
}

fn parse_untracked(out: &str, prefix: &str) -> Vec<Change> {
    out.split('\0')
        .filter(|p| !p.is_empty())
        .map(|p| change(in_folder(prefix, p), "untracked", None))
        .collect()
}

fn parse_ls_files(out: &str) -> Vec<String> {
    let parts: Vec<&str> = if out.contains('\0') {
        out.split('\0').collect()
    } else {
        out.split('\n').collect()
    };
    parts
        .into_iter()
        .map(|part| part.strip_suffix('\r').unwrap_or(part))
        .filter(|part| !part.is_empty())
        .map(|part| part.replace('\\', "/"))
        .collect()
}

fn recreated(changes: Vec<Change>) -> Vec<Change> {
    use std::collections::HashSet;
    let deleted: HashSet<String> = changes
        .iter()
        .filter(|c| c.kind == "deleted")
        .map(|c| c.path.clone())
        .collect();
    let back: HashSet<String> = changes
        .iter()
        .filter(|c| (c.kind == "added" || c.kind == "untracked") && deleted.contains(&c.path))
        .map(|c| c.path.clone())
        .collect();
    if back.is_empty() {
        return changes;
    }
    changes
        .into_iter()
        .filter(|c| !((c.kind == "added" || c.kind == "untracked") && back.contains(&c.path)))
        .map(|c| {
            if c.kind == "deleted" && back.contains(&c.path) {
                Change {
                    kind: "modified".to_owned(),
                    ..c
                }
            } else {
                c
            }
        })
        .collect()
}

fn sort_changes(mut changes: Vec<Change>) -> Vec<Change> {
    changes.sort_by(|a, b| a.path.cmp(&b.path));
    changes
}

#[cfg(test)]
mod tests {
    use super::{parse_ls_files, parse_status};

    #[test]
    fn parses_status_relative_to_the_folder() {
        let out = "1 .M N... 100644 100644 100644 a b app/src/main.rs\0? app/new file.rs\0";
        let changes = parse_status(out, "app/");
        assert_eq!(changes.len(), 2);
        assert_eq!(changes[0].path, "new file.rs");
        assert_eq!(changes[0].kind, "untracked");
        assert_eq!(changes[1].path, "src/main.rs");
        assert_eq!(changes[1].kind, "modified");
    }

    #[test]
    fn a_staged_deletion_back_as_an_untracked_file_is_modified() {
        let out = "1 D. N... 100644 000000 000000 a 0 f.txt\0? f.txt\0";
        let changes = parse_status(out, "");
        assert_eq!(changes.len(), 1);
        assert_eq!(changes[0].path, "f.txt");
        assert_eq!(changes[0].kind, "modified");
    }

    #[test]
    fn parses_ls_files() {
        assert_eq!(parse_ls_files("a.ts\0src/b.ts\0"), vec!["a.ts", "src/b.ts"]);
        assert_eq!(
            parse_ls_files("a.ts\r\nsrc/b.ts\n"),
            vec!["a.ts", "src/b.ts"]
        );
    }
}
