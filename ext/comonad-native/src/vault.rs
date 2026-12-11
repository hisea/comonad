//! A folder read as an Obsidian vault: its notes' names and aliases, and the
//! files an embed can show. A vault is a folder with `.obsidian/` in it or in
//! an ancestor; outside one, the folder itself is indexed, so Obsidian syntax
//! still resolves names there.
//!
//! The index is built here, off the engine thread: a vault of 20,000 notes
//! reads and names in well under a second, and a link resolves from it in
//! microseconds. `refresh` looks again and hands back only what changed, so
//! the app can keep the index current without walking the vault in TSX.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::UNIX_EPOCH;

use nsh_core::prelude::*;

/// A file a link can name: a note (`.md`, with its aliases) or an attachment.
#[derive(Clone, Debug, JsObject)]
pub struct VaultEntry {
    /// Its absolute path.
    pub path: String,
    /// Its path from the vault root, with `/` separators.
    pub rel: String,
    /// Its file name (`Note.md`, `image.png`).
    pub name: String,
    /// Its name without `.md`, for a note.
    pub base: String,
    /// It is a note.
    pub note: bool,
    /// The aliases its front matter gives it.
    pub aliases: Vec<String>,
}

/// The index of a folder or vault.
#[derive(Clone, Debug, JsObject)]
pub struct VaultIndex {
    /// The session its refreshes name.
    pub id: String,
    /// The folder the index starts from, as the caller gave it.
    pub start: String,
    /// The vault root: the folder with `.obsidian/`, or `start` outside a vault.
    pub root: String,
    /// A vault was found.
    pub vault: bool,
    /// The attachment folder `.obsidian/app.json` names, from the root; empty when none.
    pub attachment_folder: String,
    pub entries: Vec<VaultEntry>,
}

/// What a refresh found: the files added or whose aliases changed, and the files gone.
#[derive(Clone, Debug, JsObject)]
pub struct VaultRefresh {
    pub entries: Vec<VaultEntry>,
    pub removed: Vec<String>,
    /// The root is gone.
    pub missing: bool,
}

/// The folder a note's vault is rooted at, found before its index is read.
#[derive(Clone, Debug, JsObject)]
pub struct VaultLocation {
    /// The vault root: the nearest folder with `.obsidian/`, else `fallback`.
    pub root: String,
    /// A vault was found.
    pub vault: bool,
}

#[derive(Clone)]
struct StoredEntry {
    entry: VaultEntry,
    mtime_ms: f64,
    size: f64,
}

struct Index {
    root: String,
    entries: HashMap<String, StoredEntry>,
}

/// The vault index.
#[module]
pub struct Vault;

#[module]
impl Vault {
    /// Finds the vault that `start` (the open note, or a folder) is in: the
    /// nearest folder at or above its own with `.obsidian/`, else `fallback`
    /// (the open folder, or empty). A few directory lookups, so the app can
    /// key its session by the root before the index is built.
    pub fn locate(start: String, fallback: String) -> VaultLocation {
        locate(&start, &fallback)
    }

    /// Finds the vault that `start` (the open note, or a folder) is in,
    /// climbing from its folder, and indexes it. Outside a vault, `fallback`
    /// (the open folder, or empty) is indexed instead, so names still resolve
    /// within the folder the window shows.
    ///
    /// Remembers the index under an id for `refresh` and `close`.
    pub fn index(start: String, fallback: String) -> Later<VaultIndex> {
        Later::new(async move {
            blocking(move || index(&start, &fallback))
                .await
                .map_err(|e| e.to_string())?
        })
    }

    /// Looks at the indexed folder again: the notes added or changed, the
    /// files removed. The index stays current for later calls.
    pub fn refresh(id: String) -> Later<VaultRefresh> {
        Later::new(async move {
            blocking(move || refresh(&id))
                .await
                .map_err(|e| e.to_string())?
        })
    }

    /// Forgets an index.
    pub fn close(id: String) {
        indexes()
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&id);
    }
}

fn indexes() -> &'static Mutex<HashMap<String, Index>> {
    static INDEXES: OnceLock<Mutex<HashMap<String, Index>>> = OnceLock::new();
    INDEXES.get_or_init(|| Mutex::new(HashMap::new()))
}

fn next_id() -> String {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    format!("vault-{}", NEXT.fetch_add(1, Ordering::Relaxed))
}

/// The folder a starting path names: the path itself when it is a folder, else
/// its parent.
fn folder_of(start: &Path) -> PathBuf {
    if start.is_dir() {
        return start.to_path_buf();
    }
    start.parent().map(Path::to_path_buf).unwrap_or_else(|| start.to_path_buf())
}

/// The vault root for `start`: the nearest folder with `.obsidian/`, or `start`'s
/// folder outside a vault.
fn find_root(start: &Path) -> (PathBuf, bool) {
    let folder = folder_of(start);
    let mut at: Option<&Path> = Some(&folder);
    while let Some(dir) = at {
        if dir.join(".obsidian").is_dir() {
            return (dir.to_path_buf(), true);
        }
        at = dir.parent();
    }
    (folder, false)
}

fn is_skipped(name: &str) -> bool {
    name == ".git" || name == ".obsidian" || name == ".trash" || name == "node_modules"
}

fn walk(dir: &Path, root: &Path, out: &mut Vec<PathBuf>) {
    let Ok(read) = std::fs::read_dir(dir) else {
        return;
    };
    for item in read.flatten() {
        let name = item.file_name().to_string_lossy().into_owned();
        if is_skipped(&name) {
            continue;
        }
        let path = item.path();
        let Ok(meta) = std::fs::symlink_metadata(&path) else {
            continue;
        };
        if meta.is_dir() {
            walk(&path, root, out);
        } else if meta.is_file() {
            out.push(path);
        }
    }
}

/// The attachment folder `app.json` names, relative to the root.
fn attachment_folder(root: &Path) -> String {
    let path = root.join(".obsidian").join("app.json");
    let Ok(text) = std::fs::read_to_string(path) else {
        return String::new();
    };
    let Ok(json) = serde_json::from_str::<serde_json::Value>(&text) else {
        return String::new();
    };
    json.get("attachmentFolderPath")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim_matches('/')
        .to_owned()
}

/// The aliases a note's front matter gives: `aliases:` or `alias:`, inline
/// (`[a, b]`, `a, b`) or as a list of `- a` lines. `+++` front matter is read
/// the same way, for the names it may hold.
fn parse_aliases(text: &str) -> Vec<String> {
    let mut lines = text.lines();
    let Some(open) = lines.next() else {
        return Vec::new();
    };
    let open = open.trim_end();
    if open != "---" && open != "+++" {
        return Vec::new();
    }
    let close = open;
    let mut out = Vec::new();
    while let Some(line) = lines.next() {
        let trimmed = line.trim_end();
        if trimmed == close || (close == "---" && trimmed == "...") {
            break;
        }
        let body = line.trim_start();
        if body.starts_with('#') || body.is_empty() {
            continue;
        }
        let Some((key, rest)) = body.split_once(':') else {
            continue;
        };
        let key = key.trim();
        if key != "aliases" && key != "alias" {
            continue;
        }
        let rest = rest.trim();
        if rest.is_empty() {
            // A block list on the lines below.
            for item in lines.by_ref() {
                let item = item.trim();
                if let Some(value) = item.strip_prefix("- ") {
                    push_alias(&mut out, value);
                } else if item.is_empty() {
                    continue;
                } else {
                    break;
                }
            }
        } else if rest.starts_with('[') {
            let inner = rest.trim_start_matches('[').trim_end_matches(']');
            for value in inner.split(',') {
                push_alias(&mut out, value);
            }
        } else {
            for value in rest.split(',') {
                push_alias(&mut out, value);
            }
        }
    }
    out
}

fn push_alias(out: &mut Vec<String>, value: &str) {
    let value = value.trim().trim_matches(|c| c == '"' || c == '\'');
    if !value.is_empty() {
        out.push(value.to_owned());
    }
}

fn note_name(path: &Path) -> (String, String, bool) {
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let lower = name.to_lowercase();
    let note = lower.ends_with(".md") || lower.ends_with(".markdown");
    let base = if note {
        name.rsplit_once('.').map(|(b, _)| b.to_owned()).unwrap_or_else(|| name.clone())
    } else {
        String::new()
    };
    (name, base, note)
}

fn read_head(path: &Path, limit: usize) -> String {
    use std::io::Read;
    let Ok(mut file) = std::fs::File::open(path) else {
        return String::new();
    };
    let mut buf = vec![0u8; limit];
    let n = file.read(&mut buf).unwrap_or(0);
    buf.truncate(n);
    String::from_utf8_lossy(&buf).into_owned()
}

fn entry_of(root: &Path, path: &Path) -> (VaultEntry, f64, f64) {
    let rel = path
        .strip_prefix(root)
        .unwrap_or(path)
        .to_string_lossy()
        .replace('\\', "/");
    let (name, base, note) = note_name(path);
    let meta = std::fs::metadata(path);
    let mtime_ms = meta
        .as_ref()
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs_f64() * 1000.0)
        .unwrap_or(0.0);
    let size = meta.map(|m| m.len() as f64).unwrap_or(0.0);
    let aliases = if note {
        parse_aliases(&read_head(path, 8192))
    } else {
        Vec::new()
    };
    (
        VaultEntry {
            path: path.to_string_lossy().into_owned(),
            rel,
            name,
            base,
            note,
            aliases,
        },
        mtime_ms,
        size,
    )
}

fn scan(root: &Path) -> HashMap<String, StoredEntry> {
    scan_with(root, None)
}

/// Walks `root`; an entry whose mtime and size match `previous` is kept without
/// reading the note again, so a refresh after a small change reads little.
fn scan_with(root: &Path, previous: Option<&HashMap<String, StoredEntry>>) -> HashMap<String, StoredEntry> {
    let mut files = Vec::new();
    walk(root, root, &mut files);
    // Reading each note's front matter is the cost: split it across threads, so
    // a vault of 20,000 notes stays under a second.
    let threads = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4)
        .clamp(1, 8);
    let chunk = files.len().div_ceil(threads).max(1);
    let mut out = HashMap::with_capacity(files.len());
    std::thread::scope(|scope| {
        let handles: Vec<_> = files
            .chunks(chunk)
            .map(|part| {
                scope.spawn(move || {
                    part.iter()
                        .map(|path| {
                            let rel = path
                                .strip_prefix(root)
                                .unwrap_or(path)
                                .to_string_lossy()
                                .replace('\\', "/");
                            if let Some(old) = previous.and_then(|p| p.get(&rel)) {
                                if let Ok(meta) = std::fs::metadata(path) {
                                    let mtime_ms = meta
                                        .modified()
                                        .ok()
                                        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                                        .map(|d| d.as_secs_f64() * 1000.0)
                                        .unwrap_or(0.0);
                                    if old.mtime_ms == mtime_ms && old.size == meta.len() as f64 {
                                        return (rel, old.clone());
                                    }
                                }
                            }
                            let (entry, mtime_ms, size) = entry_of(root, path);
                            (rel, StoredEntry { entry, mtime_ms, size })
                        })
                        .collect::<Vec<_>>()
                })
            })
            .collect();
        for handle in handles {
            for (rel, stored) in handle.join().expect("vault scan thread") {
                out.insert(rel, stored);
            }
        }
    });
    out
}

fn locate(start: &str, fallback: &str) -> VaultLocation {
    let path = PathBuf::from(start);
    let (mut root, vault) = find_root(&path);
    if !vault && !fallback.is_empty() {
        let folder = PathBuf::from(fallback);
        if folder.is_dir() {
            root = folder;
        }
    }
    VaultLocation {
        root: root.to_string_lossy().into_owned(),
        vault,
    }
}

fn index(start: &str, fallback: &str) -> Result<VaultIndex, String> {
    let path = PathBuf::from(start);
    if !path.exists() {
        return Err(format!("no file or folder at {start}"));
    }
    let location = locate(start, fallback);
    let root = PathBuf::from(&location.root);
    let vault = location.vault;
    let entries = scan(&root);
    let id = next_id();
    let attachment = if vault { attachment_folder(&root) } else { String::new() };
    let snapshot = snapshot(&id, start, &root, vault, &attachment, entries.values());
    indexes().lock().unwrap_or_else(|e| e.into_inner()).insert(
        id,
        Index {
            root: root.to_string_lossy().into_owned(),
            entries,
        },
    );
    Ok(snapshot)
}

fn snapshot<'a>(
    id: &str,
    start: &str,
    root: &Path,
    vault: bool,
    attachment: &str,
    entries: impl Iterator<Item = &'a StoredEntry>,
) -> VaultIndex {
    let mut list: Vec<VaultEntry> = entries.map(|e| e.entry.clone()).collect();
    list.sort_by(|a, b| a.rel.cmp(&b.rel));
    VaultIndex {
        id: id.to_owned(),
        start: start.to_owned(),
        root: root.to_string_lossy().into_owned(),
        vault,
        attachment_folder: attachment.to_owned(),
        entries: list,
    }
}

fn refresh(id: &str) -> Result<VaultRefresh, String> {
    let mut all = indexes().lock().unwrap_or_else(|e| e.into_inner());
    let Some(state) = all.get_mut(id) else {
        return Err(format!("no vault index {id}"));
    };
    let root = PathBuf::from(&state.root);
    if !root.is_dir() {
        return Ok(VaultRefresh { entries: Vec::new(), removed: Vec::new(), missing: true });
    }
    let fresh = scan_with(&root, Some(&state.entries));
    let mut changed = Vec::new();
    for (rel, next) in &fresh {
        match state.entries.get(rel) {
            Some(old) if old.mtime_ms == next.mtime_ms && old.size == next.size => {}
            _ => changed.push(next.entry.clone()),
        }
    }
    let removed: Vec<String> = state
        .entries
        .keys()
        .filter(|rel| !fresh.contains_key(*rel))
        .cloned()
        .collect();
    state.entries = fresh;
    changed.sort_by(|a, b| a.rel.cmp(&b.rel));
    Ok(VaultRefresh { entries: changed, removed, missing: false })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn aliases_from_front_matter() {
        assert_eq!(parse_aliases("---\naliases: [One, Two]\n---\n"), vec!["One", "Two"]);
        assert_eq!(parse_aliases("---\nalias: Solo\n---\n"), vec!["Solo"]);
        assert_eq!(parse_aliases("---\naliases:\n  - A\n  - \"B\"\n---\n"), vec!["A", "B"]);
        assert_eq!(parse_aliases("pre\n---\naliases: [X]\n---\n"), Vec::<String>::new());
        assert_eq!(parse_aliases("+++\naliases = [X]\n+++\n"), Vec::<String>::new());
    }
}
