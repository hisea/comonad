//! The aliases of the notes of a commit, so that links resolve on a branch
//! being browsed: the vault's index knows the working tree's notes only. Every
//! note's blob is read in batches and its front matter parsed here, off the
//! engine thread; a lookup is then one map read.

use std::collections::HashMap;
use std::path::Path;
use std::process::Command;
use std::sync::{Arc, Mutex, OnceLock};

/// Alias, in lower case, to the notes that have it.
type Aliases = HashMap<String, Vec<String>>;

/// How many commits' aliases are kept.
const KEPT: usize = 8;

/// How many blobs one `git cat-file` is asked for.
const BATCH: usize = 2000;

/// The most recently read last.
fn cache() -> &'static Mutex<Vec<(String, String, Arc<Aliases>)>> {
    static CACHE: OnceLock<Mutex<Vec<(String, String, Arc<Aliases>)>>> = OnceLock::new();
    CACHE.get_or_init(Default::default)
}

fn cached(folder: &str, sha: &str) -> Option<Arc<Aliases>> {
    let cache = cache().lock().unwrap_or_else(|e| e.into_inner());
    cache
        .iter()
        .find(|(f, s, _)| f == folder && s == sha)
        .map(|(_, _, aliases)| Arc::clone(aliases))
}

/// The blob ids and paths of the Markdown notes of `sha`, outside hidden folders.
fn notes(folder: &str, sha: &str) -> Result<Vec<(String, String)>, String> {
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
                && !path.split('/').any(|part| part.starts_with('.'));
            note.then(|| (id.to_owned(), path.to_owned()))
        })
        .collect())
}

/// Reads and keeps the aliases of `sha`; how many distinct ones there are.
pub(crate) fn read(folder: &str, sha: &str) -> Result<u32, String> {
    if let Some(known) = cached(folder, sha) {
        return Ok(known.len() as u32);
    }
    let notes = notes(folder, sha)?;
    let mut aliases = Aliases::new();
    for batch in notes.chunks(BATCH) {
        let ids: Vec<&str> = batch.iter().map(|(id, _)| id.as_str()).collect();
        let texts = crate::structure::index::blobs(Path::new(folder), &ids)?;
        for ((_, path), text) in batch.iter().zip(texts) {
            for alias in crate::vault::parse_aliases(&String::from_utf8_lossy(&text)) {
                let paths = aliases.entry(alias.to_lowercase()).or_default();
                if paths.last() != Some(path) {
                    paths.push(path.clone());
                }
            }
        }
    }
    let count = aliases.len() as u32;
    let mut cache = cache().lock().unwrap_or_else(|e| e.into_inner());
    if cache.len() >= KEPT {
        cache.remove(0);
    }
    cache.push((folder.to_owned(), sha.to_owned(), Arc::new(aliases)));
    Ok(count)
}

/// The note with the alias `name`: in the folder `from` first, then the
/// shortest path.
pub(crate) fn find(folder: &str, sha: &str, name: &str, from: &str) -> Option<String> {
    let aliases = cached(folder, sha)?;
    aliases
        .get(&name.to_lowercase())?
        .iter()
        .min_by_key(|path| {
            let parent = path.rsplit_once('/').map_or("", |(parent, _)| parent);
            (parent != from, path.len(), path.as_str())
        })
        .cloned()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::process::Stdio;
    use std::time::{Duration, Instant};

    /// How long reading the aliases of 10,000 notes may take, off the UI thread.
    const READ_BUDGET: Duration = Duration::from_secs(5);
    /// How long one lookup, on the UI thread, may take.
    const FIND_BUDGET: Duration = Duration::from_millis(5);

    fn git(folder: &Path, args: &[&str]) {
        let status = Command::new("git").arg("-C").arg(folder).args(args).status().unwrap();
        assert!(status.success(), "git {args:?}");
    }

    /// A repository whose commit holds `notes`, made without a working tree.
    fn repository(name: &str, notes: &[(String, String)]) -> std::path::PathBuf {
        let folder = std::env::temp_dir().join(format!("comonad-aliases-{name}-{}", std::process::id()));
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
        let mut stream = String::from("commit refs/heads/notes\ncommitter t <t@t> 0 +0000\ndata 0\n");
        for (path, text) in notes {
            stream.push_str(&format!("M 100644 inline {path}\ndata {}\n{text}\n", text.len()));
        }
        import.stdin.take().unwrap().write_all(stream.as_bytes()).unwrap();
        assert!(import.wait().unwrap().success());
        folder
    }

    #[test]
    fn aliases_come_from_the_commits_notes() {
        let note = |alias: &str| format!("---\naliases: [{alias}]\n---\n");
        let folder = repository(
            "read",
            &[
                ("far/deeper/A.md".to_owned(), note("Shared, Only A")),
                ("n/B.markdown".to_owned(), note("shared")),
                (".trash/C.md".to_owned(), note("hidden")),
                ("plain.txt".to_owned(), note("text")),
            ],
        );
        let at = folder.to_string_lossy().into_owned();
        assert_eq!(find(&at, "notes", "shared", ""), None, "not read yet");
        assert_eq!(read(&at, "notes"), Ok(2));
        assert_eq!(find(&at, "notes", "SHARED", ""), Some("n/B.markdown".to_owned()));
        assert_eq!(find(&at, "notes", "shared", "far/deeper"), Some("far/deeper/A.md".to_owned()));
        assert_eq!(find(&at, "notes", "only a", ""), Some("far/deeper/A.md".to_owned()));
        assert_eq!(find(&at, "notes", "hidden", ""), None);
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn ten_thousand_notes_are_read_within_budget() {
        let notes: Vec<(String, String)> = (0..10_000)
            .map(|i| {
                let text = format!("---\naliases:\n  - alias {i}\n---\n{}", "Some prose.\n".repeat(20));
                (format!("notes/{}/note {i}.md", i % 100), text)
            })
            .collect();
        let folder = repository("scale", &notes);
        let at = folder.to_string_lossy().into_owned();
        let started = Instant::now();
        assert_eq!(read(&at, "notes"), Ok(10_000));
        let reading = started.elapsed();
        let started = Instant::now();
        assert_eq!(find(&at, "notes", "alias 9999", ""), Some("notes/99/note 9999.md".to_owned()));
        let finding = started.elapsed();
        eprintln!("10,000 notes: aliases read in {reading:?}, one found in {finding:?}");
        assert!(reading < READ_BUDGET, "{reading:?}");
        assert!(finding < FIND_BUDGET, "{finding:?}");
        std::fs::remove_dir_all(&folder).unwrap();
    }
}
