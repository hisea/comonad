//! Parsing git's NUL-separated output for the file tree, Quick Open, the
//! Changes panel and the annotations' diff view. A large repository has tens
//! of thousands of paths and thousands of changes, so the loops run here, off
//! the engine thread.

use std::collections::HashMap;
use std::io::Read;
use std::path::Path;
use std::sync::{LazyLock, Mutex};
use std::time::SystemTime;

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

/// The lines a changed file gained and lost. Both are -1 for a binary file.
#[derive(Clone, Debug, JsObject)]
pub struct LineStat {
    pub path: String,
    pub added: i32,
    pub removed: i32,
}

/// A file holding a NUL in this many first bytes is binary, as git judges it.
const BINARY_PROBE_BYTES: usize = 8_000;

/// An untracked file's count, good while its size and modification time are.
#[derive(Clone, Copy)]
struct Counted {
    len: u64,
    modified: SystemTime,
    /// -1 for a binary file.
    added: i32,
}

/// The last counts of each folder, so that a poll only reads what changed.
static COUNTS: LazyLock<Mutex<HashMap<String, HashMap<String, Counted>>>> = LazyLock::new(Default::default);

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

    /// Parses `git diff --numstat -z` (with `-M`) output; a renamed file is
    /// listed under its new path.
    pub fn numstat(out: String, prefix: String) -> Later<Vec<LineStat>> {
        Later::new(async move { Ok::<_, String>(parse_numstat(&out, &prefix)) })
    }

    /// Counts the lines of untracked files under `folder`, which git's numstat
    /// leaves out: each is all added lines. Every file is counted, whatever its
    /// size or their number, so that the totals are whole.
    pub fn count_lines(folder: String, paths: Vec<String>) -> Later<Vec<LineStat>> {
        Later::new(async move {
            let stats = blocking(move || count_lines(&folder, paths))
                .await
                .map_err(|e| e.to_string())?;
            Ok::<_, String>(stats)
        })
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

fn parse_numstat(out: &str, prefix: &str) -> Vec<LineStat> {
    let mut parts = out.split('\0');
    let mut stats = Vec::new();
    while let Some(record) = parts.next() {
        let mut fields = record.splitn(3, '\t');
        let (Some(added), Some(removed), Some(path)) = (fields.next(), fields.next(), fields.next())
        else {
            continue;
        };
        // A rename writes no path here: the old and the new one follow.
        let path = if path.is_empty() {
            let _old = parts.next();
            match parts.next() {
                Some(new) => new,
                None => break,
            }
        } else {
            path
        };
        stats.push(LineStat {
            path: in_folder(prefix, path),
            added: added.parse().unwrap_or(-1),
            removed: removed.parse().unwrap_or(-1),
        });
    }
    stats
}

fn count_lines(folder: &str, paths: Vec<String>) -> Vec<LineStat> {
    let root = Path::new(folder);
    // Not held while reading: another window's count need not wait.
    let known = COUNTS.lock().unwrap().get(folder).cloned().unwrap_or_default();
    let mut counts = HashMap::with_capacity(paths.len());
    let mut buffer = vec![0; 64 * 1024];
    let stats = paths
        .into_iter()
        .filter_map(|path| {
            let file = root.join(&path);
            let meta = std::fs::symlink_metadata(&file).ok()?;
            if !meta.is_file() {
                return None;
            }
            let (len, modified) = (meta.len(), meta.modified().ok()?);
            let added = match known.get(&path) {
                Some(c) if c.len == len && c.modified == modified => c.added,
                _ => count_file(&file, &mut buffer).ok()?,
            };
            counts.insert(path.clone(), Counted { len, modified, added });
            Some(LineStat {
                path,
                added,
                removed: if added < 0 { -1 } else { 0 },
            })
        })
        .collect();
    COUNTS.lock().unwrap().insert(folder.to_owned(), counts);
    stats
}

/// A file's lines, or -1 when it is binary; read a buffer at a time, so that a
/// large file is not held in memory.
fn count_file(file: &Path, buffer: &mut [u8]) -> std::io::Result<i32> {
    let mut file = std::fs::File::open(file)?;
    let mut lines = 0usize;
    let mut read = 0usize;
    let mut last = b'\n';
    loop {
        let n = match file.read(buffer) {
            Ok(0) => break,
            Ok(n) => n,
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(e),
        };
        let chunk = &buffer[..n];
        let probe = BINARY_PROBE_BYTES.saturating_sub(read).min(n);
        if chunk[..probe].contains(&0) {
            return Ok(-1);
        }
        lines += chunk.iter().filter(|b| **b == b'\n').count();
        read += n;
        last = chunk[n - 1];
    }
    lines += usize::from(last != b'\n');
    Ok(i32::try_from(lines).unwrap_or(i32::MAX))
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
        .filter(|path| !in_vault_config(path))
        .collect()
}

/// Whether `path`, relative to the opened folder, is in the vault's own
/// `.obsidian` folder, which is never listed or searched. A folder of that name
/// deeper down is an ordinary folder.
pub(crate) fn in_vault_config(path: &str) -> bool {
    path.starts_with(".obsidian/")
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
    #[test]
    fn only_the_vault_configuration_at_the_top_is_hidden() {
        assert!(super::in_vault_config(".obsidian/app.json"));
        assert!(!super::in_vault_config("examples/vault/.obsidian/app.json"));
        assert!(!super::in_vault_config(".obsidian-notes/a.md"));
    }

    use super::{count_lines, parse_ls_files, parse_numstat, parse_status};
    use crate::testing::{alone, expect_within_budget};
    use std::time::{Duration, Instant};

    #[test]
    fn parses_numstat_with_renames_and_binaries() {
        let out = "3\t1\tapp/a.rs\0-\t-\tapp/p.png\x000\t0\t\0app/old.rs\0app/new.rs\0";
        let stats = parse_numstat(out, "app/");
        let seen: Vec<_> = stats.iter().map(|s| (s.path.as_str(), s.added, s.removed)).collect();
        assert_eq!(seen, [("a.rs", 3, 1), ("p.png", -1, -1), ("new.rs", 0, 0)]);
    }

    #[test]
    fn counts_the_lines_of_untracked_files() {
        let dir = std::env::temp_dir().join(format!("comonad-count-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("a.txt"), "one\ntwo\nthree").unwrap();
        std::fs::write(dir.join("b.bin"), [1u8, 0, 2]).unwrap();
        let stats = count_lines(dir.to_str().unwrap(), vec!["a.txt".into(), "b.bin".into(), "gone".into()]);
        let seen: Vec<_> = stats.iter().map(|s| (s.path.as_str(), s.added)).collect();
        assert_eq!(seen, [("a.txt", 3), ("b.bin", -1)]);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn counts_large_and_numerous_files_and_recounts_a_changed_one() {
        let dir = std::env::temp_dir().join(format!("comonad-count-all-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut paths: Vec<String> = (0..2_500).map(|i| format!("{i}.txt")).collect();
        for path in &paths {
            std::fs::write(dir.join(path), "one\n").unwrap();
        }
        // 5 MiB, so that it takes many reads.
        std::fs::write(dir.join("large.txt"), "1234567\n".repeat(655_360)).unwrap();
        paths.push("large.txt".into());
        let folder = dir.to_str().unwrap();
        let total = |stats: Vec<super::LineStat>| stats.iter().map(|s| i64::from(s.added)).sum::<i64>();
        assert_eq!(total(count_lines(folder, paths.clone())), 2_500 + 655_360);
        std::fs::write(dir.join("0.txt"), "one\ntwo\n").unwrap();
        assert_eq!(total(count_lines(folder, paths)), 2_501 + 655_360);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn counts_many_untracked_files_in_time() {
        let dir = std::env::temp_dir().join(format!("comonad-count-time-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let paths: Vec<String> = (0..20_000).map(|i| format!("{i}.rs")).collect();
        let text = "let x = 1;\n".repeat(100);
        for path in &paths {
            std::fs::write(dir.join(path), &text).unwrap();
        }
        let folder = dir.to_str().unwrap();
        let _alone = alone();
        // Budgets, off the UI thread: 20,000 files of 100 lines read in 2 s,
        // and counted again, unchanged, in 500 ms (more for a debug build).
        for (label, millis) in [("first count of 20,000 files", 2_000), ("unchanged count of 20,000 files", 500)] {
            let start = Instant::now();
            assert_eq!(count_lines(folder, paths.clone()).len(), 20_000);
            let budget = if cfg!(debug_assertions) { millis * 3 } else { millis };
            expect_within_budget(label, start.elapsed(), Duration::from_millis(budget));
        }
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn parses_a_large_numstat_in_time() {
        let out: String = (0..100_000).map(|i| format!("12\t3\tsrc/dir{}/file{i}.rs\0", i % 100)).collect();
        let _alone = alone();
        let start = Instant::now();
        assert_eq!(parse_numstat(&out, "").len(), 100_000);
        // Budget: 100,000 changed files in 100 ms (a debug build takes longer).
        let budget = if cfg!(debug_assertions) { 500 } else { 100 };
        expect_within_budget("numstat of 100,000 files", start.elapsed(), Duration::from_millis(budget));
    }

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
