//! The names and aliases of the notes of a commit, so that links resolve on a
//! branch being browsed: the vault's index knows the working tree's notes only.
//! The tree is listed and the front matter of each note's blob read and parsed
//! here, off the engine thread; a lookup is then a map read. Each branch view
//! holds its own index until it releases it.

use std::collections::HashMap;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};

/// A larger note is not read: it has a name but gives no aliases.
const SIZE_LIMIT: u64 = 1 << 20;

/// How much of a note is read, from its start, for its front matter.
const FRONT_CAP: u64 = 64 << 10;

#[derive(Default)]
struct Notes {
    /// Name without suffix, in lower case, to the first note of that name.
    names: HashMap<String, String>,
    /// Alias, in lower case, to the notes chosen for it.
    aliases: HashMap<String, Aliased>,
}

/// The notes a lookup of one alias can answer with.
struct Aliased {
    /// The one with the shortest path.
    best: String,
    /// The one with the shortest path in each folder that has any.
    by_folder: HashMap<String, String>,
}

fn parent(path: &str) -> &str {
    path.rsplit_once('/').map_or("", |(parent, _)| parent)
}

fn shorter(a: &str, b: &str) -> bool {
    (a.len(), a) < (b.len(), b)
}

impl Aliased {
    fn add(&mut self, path: &str) {
        if shorter(path, &self.best) {
            path.clone_into(&mut self.best);
        }
        let kept = self
            .by_folder
            .entry(parent(path).to_owned())
            .or_insert_with(|| path.to_owned());
        if shorter(path, kept) {
            path.clone_into(kept);
        }
    }
}

/// The indexes held, by the id `read` answered.
fn held() -> MutexGuard<'static, HashMap<u32, Arc<Notes>>> {
    static HELD: OnceLock<Mutex<HashMap<u32, Arc<Notes>>>> = OnceLock::new();
    HELD.get_or_init(Default::default)
        .lock()
        .unwrap_or_else(|e| e.into_inner())
}

fn get(id: u32) -> Option<Arc<Notes>> {
    held().get(&id).cloned()
}

/// A Markdown file of a commit.
struct File {
    id: String,
    size: u64,
    path: String,
}

/// The Markdown files of `sha`, in tree order.
fn markdown(folder: &str, sha: &str) -> Result<Vec<File>, String> {
    let out = Command::new("git")
        .arg("--no-optional-locks")
        .arg("-C")
        .arg(folder)
        .args(["ls-tree", "-r", "-l", "-z", sha])
        .output()
        .map_err(|e| format!("Cannot run git: {e}"))?;
    if !out.status.success() {
        return Err(format!("Cannot read {sha}"));
    }
    Ok(out
        .stdout
        .split(|b| *b == 0)
        .filter_map(|record| {
            // `<mode> <type> <id> <size>\t<path>`
            let record = String::from_utf8_lossy(record);
            let (meta, path) = record.split_once('\t')?;
            let lower = path.to_ascii_lowercase();
            if !(lower.ends_with(".md") || lower.ends_with(".markdown"))
                || crate::git_parse::in_vault_config(path)
            {
                return None;
            }
            let mut meta = meta.split_ascii_whitespace().skip(1);
            let (kind, id, size) = (meta.next()?, meta.next()?, meta.next()?);
            (kind == "blob").then_some(())?;
            Some(File {
                id: id.to_owned(),
                size: size.parse().ok()?,
                path: path.to_owned(),
            })
        })
        .collect())
}

/// Calls `each` with the first `FRONT_CAP` bytes of every one of `files`,
/// through one `git cat-file`; the rest of a blob is passed over, so only one
/// head is held at a time.
fn heads(folder: &str, files: &[&File], mut each: impl FnMut(&File, &[u8])) -> Result<(), String> {
    let mut child = Command::new("git")
        .arg("--no-optional-locks")
        .arg("-C")
        .arg(folder)
        .args(["cat-file", "--batch"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Cannot run git: {e}"))?;
    let mut stdin = child.stdin.take().ok_or("no pipe to git")?;
    let input: String = files.iter().map(|file| format!("{}\n", file.id)).collect();
    // Written from another thread: git answers while it is still being asked.
    let writer = std::thread::spawn(move || stdin.write_all(input.as_bytes()));
    let reader = BufReader::new(child.stdout.take().ok_or("no pipe from git")?);
    let read = blob_heads(reader, files, &mut each);
    // Its pipe is closed by now, so a failed read leaves neither waiting.
    let _ = writer.join();
    let status = child.wait().map_err(|e| e.to_string())?;
    read?;
    status
        .success()
        .then_some(())
        .ok_or_else(|| format!("git cat-file failed: {status}"))
}

/// Calls `each` with the head of every one of `files`, from the answers of
/// `git cat-file --batch`. An answer cut short is an error, never a note.
fn blob_heads(
    mut reader: impl BufRead,
    files: &[&File],
    each: &mut impl FnMut(&File, &[u8]),
) -> Result<(), String> {
    let mut head = Vec::new();
    for file in files {
        let cut = || format!("Cannot read {}", file.path);
        let mut header = String::new();
        reader.read_line(&mut header).map_err(|e| e.to_string())?;
        let size = header
            .split_ascii_whitespace()
            .nth(2)
            .and_then(|s| s.parse::<u64>().ok())
            .ok_or_else(cut)?;
        head.clear();
        let taken = size.min(FRONT_CAP);
        (&mut reader)
            .take(taken)
            .read_to_end(&mut head)
            .map_err(|e| e.to_string())?;
        // What is left of the blob, and the line break after it.
        let rest = size - taken + 1;
        let passed = io::copy(&mut (&mut reader).take(rest), &mut io::sink())
            .map_err(|e| e.to_string())?;
        if head.len() as u64 != taken || passed != rest {
            return Err(cut());
        }
        // A line the cap cut in two says something its note does not.
        if size > taken {
            let lines = head.iter().rposition(|&b| b == b'\n').map_or(0, |at| at + 1);
            head.truncate(lines);
        }
        each(file, &head);
    }
    Ok(())
}

/// Indexes the notes of `sha`; the id to ask and release it by.
pub(crate) fn read(folder: &str, sha: &str) -> Result<u32, String> {
    static NEXT: AtomicU32 = AtomicU32::new(1);
    let files = markdown(folder, sha)?;
    let mut notes = Notes::default();
    for File { path, .. } in &files {
        let file = path.rsplit('/').next().unwrap_or(path);
        if let Some((name, _)) = file.rsplit_once('.') {
            notes
                .names
                .entry(name.to_lowercase())
                .or_insert_with(|| path.clone());
        }
    }
    // A hidden folder's notes give no aliases, as in the vault's index.
    let read: Vec<&File> = files
        .iter()
        .filter(|file| file.size <= SIZE_LIMIT)
        .filter(|file| !file.path.split('/').any(|part| part.starts_with('.')))
        .collect();
    heads(folder, &read, |file, head| {
        for alias in crate::vault::parse_aliases(&String::from_utf8_lossy(head)) {
            notes
                .aliases
                .entry(alias.to_lowercase())
                .or_insert_with(|| Aliased {
                    best: file.path.clone(),
                    by_folder: HashMap::new(),
                })
                .add(&file.path);
        }
    })?;
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    held().insert(id, Arc::new(notes));
    Ok(id)
}

/// The first note named `name` (any case, no suffix).
pub(crate) fn named(id: u32, name: &str) -> Option<String> {
    get(id)?.names.get(&name.to_lowercase()).cloned()
}

/// The note with the alias `name`: in the folder `from` first, then the
/// shortest path.
pub(crate) fn aliased(id: u32, name: &str, from: &str) -> Option<String> {
    let notes = get(id)?;
    let found = notes.aliases.get(&name.to_lowercase())?;
    Some(found.by_folder.get(from).unwrap_or(&found.best).clone())
}

pub(crate) fn release(id: u32) {
    held().remove(&id);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;
    use std::time::{Duration, Instant};

    /// How long indexing 100,000 notes may take, off the UI thread.
    const READ_BUDGET: Duration = Duration::from_secs(20);
    /// How long one lookup, on the UI thread, may take.
    const FIND_BUDGET: Duration = Duration::from_millis(5);

    fn git(folder: &Path, args: &[&str]) {
        let status = Command::new("git")
            .arg("-C")
            .arg(folder)
            .args(args)
            .status()
            .unwrap();
        assert!(status.success(), "git {args:?}");
    }

    /// A repository whose commit holds `notes`, made without a working tree.
    fn repository(name: &str, notes: &[(String, String)]) -> std::path::PathBuf {
        let folder =
            std::env::temp_dir().join(format!("comonad-notes-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&folder);
        std::fs::create_dir_all(&folder).unwrap();
        git(&folder, &["init", "-q"]);
        let mut import = Command::new("git")
            .arg("-C")
            .arg(&folder)
            .args(["fast-import", "--quiet"])
            .stdin(Stdio::piped())
            .spawn()
            .unwrap();
        let mut stream =
            String::from("commit refs/heads/notes\ncommitter t <t@t> 0 +0000\ndata 0\n");
        for (path, text) in notes {
            stream.push_str(&format!(
                "M 100644 inline {path}\ndata {}\n{text}\n",
                text.len()
            ));
        }
        import
            .stdin
            .take()
            .unwrap()
            .write_all(stream.as_bytes())
            .unwrap();
        assert!(import.wait().unwrap().success());
        folder
    }

    fn note(alias: &str) -> String {
        format!("---\naliases: [{alias}]\n---\n")
    }

    #[test]
    fn names_and_aliases_come_from_the_commits_notes() {
        let folder = repository(
            "read",
            &[
                ("far/deeper/A.md".to_owned(), note("Shared, Only A")),
                ("n/B.markdown".to_owned(), note("shared")),
                (".trash/C.md".to_owned(), note("hidden")),
                (".obsidian/Config.md".to_owned(), note("config")),
                ("plain.txt".to_owned(), note("text")),
            ],
        );
        let at = folder.to_string_lossy().into_owned();
        let id = read(&at, "notes").unwrap();
        assert_eq!(named(id, "b"), Some("n/B.markdown".to_owned()));
        assert_eq!(named(id, "Config"), None);
        assert_eq!(named(id, "plain"), None);
        assert_eq!(aliased(id, "SHARED", ""), Some("n/B.markdown".to_owned()));
        assert_eq!(
            aliased(id, "shared", "far/deeper"),
            Some("far/deeper/A.md".to_owned())
        );
        assert_eq!(
            aliased(id, "only a", ""),
            Some("far/deeper/A.md".to_owned())
        );
        assert_eq!(aliased(id, "hidden", ""), None);
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn an_index_stays_until_it_is_released_however_many_are_read_after_it() {
        let folder = repository("held", &[("A.md".to_owned(), note("first"))]);
        let at = folder.to_string_lossy().into_owned();
        let id = read(&at, "notes").unwrap();
        let others: Vec<u32> = (0..20).map(|_| read(&at, "notes").unwrap()).collect();
        assert_eq!(aliased(id, "first", ""), Some("A.md".to_owned()));
        release(id);
        assert_eq!(aliased(id, "first", ""), None);
        assert_eq!(named(others[0], "a"), Some("A.md".to_owned()));
        others.into_iter().for_each(release);
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn large_notes_are_read_to_their_front_matter_or_not_at_all() {
        let filler = |bytes: u64| "x".repeat(bytes as usize);
        let folder = repository(
            "large",
            &[
                ("After.md".to_owned(), note("after")),
                ("Big.md".to_owned(), note("big") + &filler(SIZE_LIMIT)),
                (
                    "Late.md".to_owned(),
                    format!("---\nx: {}\naliases: [late]\n---\n", filler(FRONT_CAP)),
                ),
                ("Long.md".to_owned(), note("long") + &filler(FRONT_CAP * 3)),
                ("Next.md".to_owned(), note("next")),
            ],
        );
        let at = folder.to_string_lossy().into_owned();
        let id = read(&at, "notes").unwrap();
        assert_eq!(aliased(id, "big", ""), None);
        assert_eq!(named(id, "big"), Some("Big.md".to_owned()));
        assert_eq!(aliased(id, "late", ""), None);
        // The notes read around them keep their place in the stream.
        assert_eq!(aliased(id, "after", ""), Some("After.md".to_owned()));
        assert_eq!(aliased(id, "long", ""), Some("Long.md".to_owned()));
        assert_eq!(aliased(id, "next", ""), Some("Next.md".to_owned()));
        release(id);
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn a_line_the_cap_cuts_gives_no_alias() {
        let lead = "---\naliases:\n  - whole\nx: ";
        let item = "\n  - ";
        // The cap falls after the first five letters of the second alias.
        let filler = "x".repeat(FRONT_CAP as usize - lead.len() - "\nalias: ".len() - 5);
        let inline = format!("---\naliases: [whole]\nx: {filler}\nalias: Truncated\n---\n");
        let listed = format!(
            "{lead}{}\naliases:{item}Truncated\n---\n",
            "x".repeat(FRONT_CAP as usize - lead.len() - "\naliases:".len() - item.len() - 5)
        );
        let folder = repository(
            "cut",
            &[
                ("Inline.md".to_owned(), inline),
                ("Listed.md".to_owned(), listed),
            ],
        );
        let at = folder.to_string_lossy().into_owned();
        let id = read(&at, "notes").unwrap();
        assert_eq!(aliased(id, "trunc", ""), None);
        assert_eq!(aliased(id, "whole", ""), Some("Inline.md".to_owned()));
        release(id);
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn an_answer_cut_short_is_an_error_not_a_note() {
        let file = File {
            id: "1".to_owned(),
            size: 0,
            path: "A.md".to_owned(),
        };
        let long = FRONT_CAP + 10;
        let answers = [
            String::new(),
            "1 blob 20\nshort".to_owned(),
            // All of it but the line break that ends the answer.
            "1 blob 5\nwhole".to_owned(),
            format!("1 blob {long}\n{}", "x".repeat(FRONT_CAP as usize + 2)),
        ];
        for answer in answers {
            let mut read = 0;
            let result = blob_heads(answer.as_bytes(), &[&file], &mut |_, _| read += 1);
            assert_eq!((result.is_err(), read), (true, 0), "{}", answer.len());
        }
        assert!(blob_heads(&b"1 blob 5\nwhole\n"[..], &[&file], &mut |_, _| {}).is_ok());
    }

    #[test]
    fn an_alias_that_very_many_notes_share_is_looked_up_at_once() {
        let notes: Vec<(String, String)> = (0..50_000)
            .map(|i| (format!("notes/{}/note {i}.md", i % 10), note("shared")))
            .collect();
        let folder = repository("shared", &notes);
        let at = folder.to_string_lossy().into_owned();
        let id = read(&at, "notes").unwrap();
        let started = Instant::now();
        for _ in 0..100 {
            assert_eq!(
                aliased(id, "shared", "notes/7"),
                Some("notes/7/note 7.md".to_owned())
            );
            assert_eq!(
                aliased(id, "shared", ""),
                Some("notes/0/note 0.md".to_owned())
            );
        }
        let finding = started.elapsed();
        // All 200 lookups within one lookup's budget.
        assert!(finding < FIND_BUDGET, "{finding:?}");
        release(id);
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn a_hundred_thousand_notes_are_indexed_within_budget() {
        let notes: Vec<(String, String)> = (0..100_000)
            .map(|i| {
                let text = format!(
                    "---\naliases:\n  - alias {i}\n---\n{}",
                    "Some prose.\n".repeat(5)
                );
                (format!("notes/{}/note {i}.md", i % 1000), text)
            })
            .collect();
        let folder = repository("scale", &notes);
        let at = folder.to_string_lossy().into_owned();
        let started = Instant::now();
        let id = read(&at, "notes").unwrap();
        let reading = started.elapsed();
        let started = Instant::now();
        let last = Some("notes/999/note 99999.md".to_owned());
        assert_eq!(named(id, "note 99999"), last);
        assert_eq!(aliased(id, "alias 99999", ""), last);
        let finding = started.elapsed();
        eprintln!("100,000 notes: indexed in {reading:?}, two lookups in {finding:?}");
        assert!(reading < READ_BUDGET, "{reading:?}");
        assert!(finding < FIND_BUDGET, "{finding:?}");
        release(id);
        std::fs::remove_dir_all(&folder).unwrap();
    }
}
