//! The names and aliases of the notes of a commit, so that links resolve on a
//! branch being browsed: the vault's index knows the working tree's notes only.
//! The tree is listed, every note's blob read in batches and its front matter
//! parsed here, off the engine thread; a lookup is then one map read. Each
//! branch view holds its own index until it releases it.

use std::collections::HashMap;
use std::path::Path;
use std::process::Command;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};

/// How many blobs one `git cat-file` is asked for.
const BATCH: usize = 2000;

#[derive(Default)]
struct Notes {
    /// Name without suffix, in lower case, to the first note of that name.
    names: HashMap<String, String>,
    /// Alias, in lower case, to the notes that have it.
    aliases: HashMap<String, Vec<String>>,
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

/// The blob ids and paths of the Markdown files of `sha`, in tree order.
fn markdown(folder: &str, sha: &str) -> Result<Vec<(String, String)>, String> {
    let out = Command::new("git")
        .arg("--no-optional-locks")
        .arg("-C")
        .arg(folder)
        .args(["ls-tree", "-r", "-z", sha])
        .output()
        .map_err(|e| format!("Cannot run git: {e}"))?;
    if !out.status.success() {
        return Err(format!("Cannot read {sha}"));
    }
    Ok(out
        .stdout
        .split(|b| *b == 0)
        .filter_map(|record| {
            // `<mode> <type> <id>\t<path>`
            let record = String::from_utf8_lossy(record);
            let (meta, path) = record.split_once('\t')?;
            let mut meta = meta.split(' ').skip(1);
            let (kind, id) = (meta.next()?, meta.next()?);
            let lower = path.to_ascii_lowercase();
            let note = kind == "blob"
                && (lower.ends_with(".md") || lower.ends_with(".markdown"))
                && !crate::git_parse::in_vault_config(path);
            note.then(|| (id.to_owned(), path.to_owned()))
        })
        .collect())
}

/// Indexes the notes of `sha`; the id to ask and release it by.
pub(crate) fn read(folder: &str, sha: &str) -> Result<u32, String> {
    static NEXT: AtomicU32 = AtomicU32::new(1);
    let files = markdown(folder, sha)?;
    let mut notes = Notes::default();
    for (_, path) in &files {
        let file = path.rsplit('/').next().unwrap_or(path);
        if let Some((name, _)) = file.rsplit_once('.') {
            notes
                .names
                .entry(name.to_lowercase())
                .or_insert_with(|| path.clone());
        }
    }
    // A hidden folder's notes give no aliases, as in the vault's index.
    let shown: Vec<&(String, String)> = files
        .iter()
        .filter(|(_, path)| !path.split('/').any(|part| part.starts_with('.')))
        .collect();
    for batch in shown.chunks(BATCH) {
        let ids: Vec<&str> = batch.iter().map(|(id, _)| id.as_str()).collect();
        let texts = crate::structure::index::blobs(Path::new(folder), &ids)?;
        for ((_, path), text) in batch.iter().copied().zip(texts) {
            for alias in crate::vault::parse_aliases(&String::from_utf8_lossy(&text)) {
                let paths = notes.aliases.entry(alias.to_lowercase()).or_default();
                if paths.last() != Some(path) {
                    paths.push(path.clone());
                }
            }
        }
    }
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
    get(id)?
        .aliases
        .get(&name.to_lowercase())?
        .iter()
        .min_by_key(|path| {
            let parent = path.rsplit_once('/').map_or("", |(parent, _)| parent);
            (parent != from, path.len(), path.as_str())
        })
        .cloned()
}

pub(crate) fn release(id: u32) {
    held().remove(&id);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::process::Stdio;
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
        assert_eq!(aliased(id, "only a", ""), Some("far/deeper/A.md".to_owned()));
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
